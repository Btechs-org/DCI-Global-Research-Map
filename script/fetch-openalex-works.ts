/**
 * Fetch each resolved researcher's in-scope works from OpenAlex, classify them,
 * and decide eligibility.
 *
 *   npx tsx script/fetch-openalex-works.ts --limit 10   smoke test
 *   npx tsx script/fetch-openalex-works.ts              run to the budget ceiling
 *   npx tsx script/fetch-openalex-works.ts --dry-run    plan only
 *
 * One request per researcher: the works endpoint takes a
 * title_and_abstract.search filter beside author.id. The search is wider than
 * the in-scope set and pulls the deferred kinds too, at no extra cost.
 */
import { config } from "dotenv";
import { resolve as resolvePath } from "path";
config({ path: resolvePath(process.cwd(), ".env.local") });
config({ path: resolvePath(process.cwd(), ".env") });
import { newClient } from "./lib/db";
import { OpenAlexClient, openAlexMailto, BudgetExhausted, CostAnomaly, normName } from "./lib/openalex";
import { classify, reconstructAbstract } from "./lib/scope-rules";
import { assess, POLICY_VERSION } from "./lib/relevance-policy";
import { loadDispositions, type Dispositions } from "./lib/dispositions";
import { verdict, ELIGIBLE_MIN_WORKS } from "./lib/eligibility";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
/* Clears the works verdict so a fixed query can be re-tested on the same
   people. Leaves identity resolution alone. */
const RESET = args.includes("--reset-works");
const DEBUG = args.includes("--debug");
const LIMIT = (() => { const i = args.indexOf("--limit"); return i >= 0 ? Number(args[i + 1]) : Infinity; })();

// Single words only, and few of them. OpenAlex's title_and_abstract.search
// splits a multi-word value on spaces and ORs the words, so "lightning network"
// matches every networking paper, and past about ten terms the filter matches
// nothing. Both failures return HTTP 200. Precision is scope-rules.ts's job,
// which can match phrases.
const SEARCH = ["bitcoin", "stablecoin", "cryptocurrency", "cbdc", "blockchain", "ethereum"].join(" OR ");

/* A researcher whose matched works are most of their entire output is the
 * "network" failure happening again. Flag rather than trust it. */
const IMPLAUSIBLE_SHARE = 0.6;

interface Row { scholar_id: string; name: string; openalex_author_id: string }
interface OAWork {
  id: string; title: string | null; display_name: string | null;
  publication_year: number | null; doi: string | null;
  cited_by_count: number | null;
  primary_location?: { source?: { display_name?: string } | null } | null;
  abstract_inverted_index?: Record<string, number[]> | null;
  topics?: { display_name: string }[];
  authorships?: { author: { id: string | null } | null; author_position?: string }[];
  type?: string | null;
  is_retracted?: boolean | null;
  is_paratext?: boolean | null;
}

/**
 * Stored ids are full URLs; the filter wants the bare key. Null-safe: OpenAlex
 * returns authorships whose author.id is null.
 */
const shortId = (u: string | null | undefined): string | null =>
  u ? u.replace(/^https?:\/\/openalex\.org\//, "") : null;

/* Set once the connection is open; see lib/dispositions.ts for why this
   is read from the database rather than taken from scope-rules.ts. */
let DISP: Dispositions;

async function main() {
  const db = newClient();
  await db.connect();
  DISP = await loadDispositions(db);

  const today = new Date().toISOString().slice(0, 10);
  await db.query(
    `INSERT INTO research_staging.api_budget (provider, budget_date, daily_limit_usd)
     VALUES ('openalex', $1, 1.00) ON CONFLICT (provider, budget_date) DO NOTHING`, [today]);
  const b = (await db.query<{ cost_usd: string; requests_made: number; daily_limit_usd: string; safety_margin: string }>(
    `SELECT cost_usd, requests_made, daily_limit_usd, safety_margin
       FROM research_staging.api_budget WHERE provider='openalex' AND budget_date=$1`, [today])).rows[0];

  const client = new OpenAlexClient({
    apiKey: process.env.OPENALEX_API_KEY,
    mailto: openAlexMailto(),
    budget: { limitUsd: Number(b.daily_limit_usd), safetyMargin: Number(b.safety_margin),
              spentUsd: Number(b.cost_usd), requests: b.requests_made },
    debug: DEBUG,
  });

  if (RESET) {
    const r = await db.query(
      `UPDATE research_staging.scholar_researchers
          SET works_fetched_at=NULL, in_scope_works=NULL, deferred_works=NULL,
              latest_in_scope_year=NULL, eligible=NULL, eligibility_reason=NULL
        WHERE works_fetched_at IS NOT NULL`);
    console.log(`--reset-works: cleared the works verdict on ${r.rowCount} researcher(s)\n`);
  }

  const todo = await db.query<Row>(
    `SELECT scholar_id, name, openalex_author_id
       FROM research_staging.scholar_researchers
      WHERE openalex_author_id IS NOT NULL AND works_fetched_at IS NULL
      ORDER BY CASE triage_bucket
                 WHEN 'core_bitcoin' THEN 0 WHEN 'core_stablecoin' THEN 1 ELSE 2 END,
               total_citations DESC NULLS LAST`);
  const batch = todo.rows.slice(0, Number.isFinite(LIMIT) ? LIMIT : undefined);

  console.log(`researchers awaiting works: ${todo.rows.length}; this run: ${batch.length}`);
  console.log(`budget today: $${client.budget.spentUsd.toFixed(4)} of $${client.ceilingUsd.toFixed(2)} ` +
              `(~${Math.floor(client.remainingUsd / 0.001)} requests left)`);
  if (DRY) {
    batch.slice(0, 10).forEach((r, i) => console.log(`  ${i + 1}. ${r.name}`));
    console.log("\n--dry-run: no requests, no writes.");
    await db.end(); return;
  }

  const run = (await db.query<{ id: string }>(
    `INSERT INTO research_staging.source_runs (source, phase, records_in)
     VALUES ('openalex','enrich',$1) RETURNING id`, [batch.length])).rows[0];

  let people = 0, works = 0, adjudicate = 0, eligible = 0, skipped = 0, retracted = 0, stopped: string | null = null;
  // A correct query finds works for nearly all of these researchers, so a run
  // that opens with only empty responses is a broken query. Stop instead of
  // recording "no in-scope works found" for everyone.
  let emptyStreak = 0;
  const kinds = new Map<string, number>();

  for (const r of batch) {
    try {
      const res = await client.get<OAWork>("/works", {
        filter: `author.id:${shortId(r.openalex_author_id)!},title_and_abstract.search:${SEARCH}`,
        "per-page": 200,
        select: "id,title,display_name,publication_year,doi,cited_by_count,primary_location,abstract_inverted_index,topics,authorships,type,is_retracted,is_paratext",
      });

      const apiCount = res.meta?.count ?? res.results.length;
      if (DEBUG) console.log(`  ${r.name}: API matched ${apiCount} work(s)`);

      if (res.results.length === 0) {
        emptyStreak++;
        await db.query(
          `UPDATE research_staging.scholar_researchers
              SET works_fetched_at=now(), in_scope_works=0, deferred_works=0,
                  eligible=NULL,
                  eligibility_reason='API returned no works for this author - unverified, not a relevance verdict',
                  updated_at=now()
            WHERE scholar_id=$1`, [r.scholar_id]);
        people++;
        if (emptyStreak >= 5) {
          stopped = `${emptyStreak} consecutive authors returned zero works. ` +
                    `That is a broken query, not a finding — stopping before it is written 555 times.`;
          break;
        }
        continue;
      }
      emptyStreak = 0;

      let inScope = 0, deferred = 0, latest: number | null = null;

      for (const w of res.results) {
        const title = (w.title ?? w.display_name ?? "").trim();
        if (!title) continue;
        // Proceedings front matter and editorials are not research. OpenAlex's
        // type says so.
        // Type alone is not enough: an editorial can ship as type=article.
        // Retraction notices and errata are not research either.
        const notResearch =
          w.is_paratext === true ||
          ["paratext", "editorial", "retraction", "erratum"].includes(w.type ?? "") ||
          /^(editorial|guest editorial|introduction to the special issue|special issue|retraction notice|corrigendum|erratum)\b/i.test(title);
        if (notResearch) {
          skipped++;
          continue;
        }
        const abstract = reconstructAbstract(w.abstract_inverted_index);
        const call = classify(title, abstract);
        const kindKey = call.kind ?? "NEEDS ADJUDICATION";
        kinds.set(kindKey, (kinds.get(kindKey) ?? 0) + 1);
        if (call.kind === null) adjudicate++;

        await db.query(
          `INSERT INTO research_staging.openalex_works (
             openalex_id, title, title_norm, abstract, publication_year, doi, venue,
             cited_by_count, topics, scope_kind, scope_confidence, scope_evidence,
             scope_method, scope_decided_at, first_seen_run,
             work_type, is_retracted, is_paratext)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'rule',now(),$13,$14,$15,$16)
           ON CONFLICT (openalex_id) DO UPDATE SET
             abstract=COALESCE(EXCLUDED.abstract, research_staging.openalex_works.abstract),
             cited_by_count=EXCLUDED.cited_by_count, topics=EXCLUDED.topics,
             scope_kind=EXCLUDED.scope_kind, scope_confidence=EXCLUDED.scope_confidence,
             scope_evidence=EXCLUDED.scope_evidence, work_type=EXCLUDED.work_type,
             is_retracted=EXCLUDED.is_retracted, is_paratext=EXCLUDED.is_paratext,
             updated_at=now()
           WHERE COALESCE(research_staging.openalex_works.scope_method, 'rule') <> 'manual'`,
          [w.id, title, normName(title), abstract, w.publication_year, w.doi,
           w.primary_location?.source?.display_name ?? null, w.cited_by_count,
           JSON.stringify((w.topics ?? []).map(t => t.display_name)),
           call.kind, call.confidence || null, call.evidence, run.id,
           w.type ?? null, w.is_retracted ?? null, w.is_paratext ?? null]);

        // Assess relevance in the same pass that stores the work, so a staged
        // publication never exists without a verdict. scope_kind still drives
        // the corpus statistics, but this decides what reaches the map. A row a
        // person has reviewed is left alone.
        {
          const rel = assess({ title, abstract });
          await db.query(
            `INSERT INTO research_staging.relevance_audit
               (openalex_id, proposed_status, category, qualifying_topic,
                evidence_source, evidence_passage, reason, confidence,
                wants_full_text, policy_version, prior_scope_kind,
                prior_scope_evidence, assessed_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
             ON CONFLICT (openalex_id) DO UPDATE
               SET proposed_status  = EXCLUDED.proposed_status,
                   category         = EXCLUDED.category,
                   qualifying_topic = EXCLUDED.qualifying_topic,
                   evidence_source  = EXCLUDED.evidence_source,
                   evidence_passage = EXCLUDED.evidence_passage,
                   reason           = EXCLUDED.reason,
                   confidence       = EXCLUDED.confidence,
                   wants_full_text  = EXCLUDED.wants_full_text,
                   policy_version   = EXCLUDED.policy_version,
                   assessed_at      = now()
             WHERE research_staging.relevance_audit.reviewed_status IS NULL`,
            [w.id, rel.status, rel.category, rel.topic, rel.evidenceSource,
             rel.passage, rel.reason, rel.confidence, rel.wantsFullText,
             POLICY_VERSION, call.kind, call.evidence]);
        }

        await db.query(
          `INSERT INTO research_staging.openalex_authorships (openalex_id, scholar_id, author_position)
           VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
          [w.id, r.scholar_id,
           (() => {
             const mine = shortId(r.openalex_author_id);
             return w.authorships?.find(a => mine !== null && shortId(a.author?.id) === mine)
               ?.author_position ?? null;
           })()]);

        works++;
        if (w.is_retracted === true) {
          retracted++;
        } else if (call.kind && DISP.inScope.includes(call.kind)) {
          inScope++;
          if (w.publication_year && (!latest || w.publication_year > latest)) latest = w.publication_year;
        } else if (call.kind && DISP.offMap.includes(call.kind)) {
          deferred++;
        }
      }

      const { eligible: ok, reason } = verdict(inScope, latest);

      await db.query(
        `UPDATE research_staging.scholar_researchers
            SET works_fetched_at=now(), in_scope_works=$2, deferred_works=$3,
                latest_in_scope_year=$4, eligible=$5, eligibility_reason=$6, updated_at=now()
          WHERE scholar_id=$1`,
        [r.scholar_id, inScope, deferred, latest, ok, reason]);

      people++; if (ok) eligible++;
    } catch (err) {
      if (err instanceof BudgetExhausted || err instanceof CostAnomaly) { stopped = err.message; break; }
      await db.query(
        `UPDATE research_staging.scholar_researchers SET enrich_error=$2, updated_at=now() WHERE scholar_id=$1`,
        [r.scholar_id, String(err instanceof Error ? err.message : err)]);
    }
  }

  await db.query(
    `UPDATE research_staging.api_budget SET cost_usd=$2, requests_made=$3,
            halted_at=CASE WHEN $4 THEN now() ELSE halted_at END
      WHERE provider='openalex' AND budget_date=$1`,
    [today, client.budget.spentUsd, client.budget.requests, stopped !== null]);
  await db.query(
    `UPDATE research_staging.source_runs SET finished_at=now(), status=$2,
            requests_made=$3, cost_usd=$4, records_out=$5, notes=$6 WHERE id=$1`,
    [run.id, stopped ? "halted_on_budget" : "completed", client.budget.requests,
     client.budget.spentUsd, works, `people=${people} eligible=${eligible} adjudicate=${adjudicate}`]);

  console.log(`\nresearchers processed : ${people}`);
  console.log(`works stored          : ${works}`);
  if (skipped) console.log(`not research, skipped : ${skipped} (paratext/editorial)`);
  if (retracted) console.log(`retracted, not counted: ${retracted} author-work pairs`);
  console.log(`eligible (>=${ELIGIBLE_MIN_WORKS} in-scope, recent): ${eligible}`);
  console.log(`\nclassification:`);
  for (const [k, v] of [...kinds].sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(5)}  ${k}`);
  console.log(`\nrequests: ${client.budget.requests}   spent today: $${client.budget.spentUsd.toFixed(4)} of $${client.ceilingUsd.toFixed(2)}`);
  if (stopped) console.log(`\nSTOPPED: ${stopped}`);
  await db.end();
}

main().catch(e => { console.error(e); process.exit(1); });
