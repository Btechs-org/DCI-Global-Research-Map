/**
 * Resolve staged Google Scholar researchers to OpenAlex author records.
 *
 *   npx tsx script/enrich-openalex-authors.ts --limit 10   smoke test
 *   npx tsx script/enrich-openalex-authors.ts              run to the budget ceiling
 *   npx tsx script/enrich-openalex-authors.ts --dry-run    plan only, no calls, no writes
 *
 * Author-first: a list request costs the same for 2 records or 200, so
 * resolving authors and paging their works is cheaper than searching paper
 * titles.
 *
 * Identity is not guessed. A match is written only when it scores above the
 * threshold and clears the runner-up by a margin; the rest are marked
 * needs_identity_review with their candidates kept. Resumable through a cursor
 * in research_staging.checkpoints.
 */
import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });
import { newClient } from "./lib/db";
import { OpenAlexClient, openAlexMailto, BudgetExhausted, CostAnomaly, normName, tokenOverlap } from "./lib/openalex";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
// Clears what a previous run decided, so a scoring change can be re-tested.
// Touches only the identity columns.
const RESET = args.includes("--reset");
const LIMIT = (() => {
  const i = args.indexOf("--limit");
  return i >= 0 ? Number(args[i + 1]) : Infinity;
})();

const ACCEPT_SCORE = 0.65;    // with a plausible rival in contention
const ACCEPT_UNCONTESTED = 0.55;  // when nobody else is even a candidate
const ACCEPT_MARGIN = 0.15;   // the winner must beat a real rival by this
const RIVAL_NAME_MIN = 0.22;  // below this a candidate is not a competing identity

interface Staged {
  scholar_id: string; name: string; affiliation_raw: string | null;
  country_raw: string | null; email_domain: string | null;
  author_labels: string[]; triage_bucket: string;
}
interface OAInst { id: string; display_name: string; ror: string | null; country_code: string | null }
interface OAAuthor {
  id: string; display_name: string; display_name_alternatives?: string[];
  orcid: string | null; works_count: number; cited_by_count: number;
  last_known_institutions?: OAInst[];
  affiliations?: { institution: OAInst }[];
  topics?: { display_name: string }[];
}
interface Scored { author: OAAuthor; score: number; parts: Record<string, number>; }

/**
 * Scholar's name column is free text and can carry a whole bio. Strip
 * honorifics and parentheticals before searching.
 */
export function cleanName(raw: string): string {
  let n = raw.replace(/\([^)]*\)/g, " ");
  n = n.replace(/\b(senior member|member|fellow|ieee|acm|phd|ph\.d|prof(essor)?|dr|mr|ms|mrs)\b\.?/gi, " ");
  n = n.replace(/[,;|].*$/, "");
  return n.replace(/\s+/g, " ").trim() || raw.trim();
}

/** "No verified email" is a sentinel the workbook writes, not a domain. */
function realDomain(d: string | null): string | null {
  if (!d) return null;
  const v = d.trim().toLowerCase();
  return v.includes("@") || !v.includes(".") || v.startsWith("no ") ? null : v;
}

/**
 * Institutional domains are usually acronyms (ethz.ch, tcd.ie), so compare
 * against the squashed name and the acronym of its significant words.
 */
function domainMatches(domain: string, instName: string): boolean {
  const labels = domain.split(".").filter(p => p.length > 2);
  const stem = labels.sort((a, b) => b.length - a.length)[0];
  if (!stem) return false;
  const words = normName(instName).split(" ").filter(w =>
    !["the","of","and","for","at","de","der","und"].includes(w));
  const squashed = words.join("");
  const acronym = words.map(w => w[0]).join("");
  return squashed.startsWith(stem) || acronym === stem ||
         (stem.length >= 5 && squashed.includes(stem));
}

function scoreCandidate(s: Staged, a: OAAuthor, isoByCountry: Map<string, string>): Scored {
  const parts: Record<string, number> = {};

  const target = normName(cleanName(s.name));
  const names = [a.display_name, ...(a.display_name_alternatives ?? [])].map(normName);
  const surname = (n: string) => n.split(" ").slice(-1)[0];
  const initial = (n: string) => n.split(" ")[0]?.[0];
  parts.name = names.includes(target) ? 0.40
    : names.some(n => surname(n) === surname(target) && initial(n) === initial(target)) ? 0.22
    : 0;

  const insts = [
    ...(a.last_known_institutions ?? []),
    ...(a.affiliations ?? []).map(x => x.institution),
  ].filter(Boolean);

  parts.affiliation = s.affiliation_raw
    ? 0.25 * Math.max(0, ...insts.map(i => tokenOverlap(s.affiliation_raw!, i.display_name)), 0)
    : 0;

  // Country is a cheap, strong disambiguator and rescues researchers whose
  // affiliation is a sub-unit OpenAlex does not know.
  const iso = s.country_raw ? isoByCountry.get(s.country_raw.toLowerCase()) : undefined;
  parts.country = iso && insts.some(i => i.country_code === iso) ? 0.20 : 0;

  parts.topic = 0;
  if (s.author_labels?.length && a.topics?.length) {
    const labels = s.author_labels.map(normName).join(" ");
    const hit = a.topics.some(t => normName(t.display_name).split(" ")
      .some(w => w.length > 4 && labels.includes(w)));
    if (hit) parts.topic = 0.10;
  }

  const dom = realDomain(s.email_domain);
  parts.domain = dom && insts.some(i => domainMatches(dom, i.display_name)) ? 0.05 : 0;

  return { author: a, score: Object.values(parts).reduce((x, y) => x + y, 0), parts };
}

/**
 * Not named `resolve`: that would shadow the import from "path".
 *
 * OpenAlex often holds several records for one person, so tied top candidates
 * with agreeing names are a split identity: take the record with more works and
 * note the other for merging. Only disagreeing names go to a person.
 */
function chooseAuthor(scored: Scored[]): { pick: Scored | null; duplicates: string[]; ambiguous: boolean } {
  if (!scored.length) return { pick: null, duplicates: [], ambiguous: false };
  const best = scored[0];

  // A candidate whose name does not match is not a competing identity, or a
  // co-author at the same institution would rival the real person.
  const rivals = scored.filter(c =>
    c !== best &&
    (c.parts.name ?? 0) >= RIVAL_NAME_MIN &&
    !sameHuman(c.author, best.author) &&
    best.score - c.score < ACCEPT_MARGIN);

  const contested = scored.some(c => c !== best && (c.parts.name ?? 0) >= RIVAL_NAME_MIN && c.score >= 0.4);
  const bar = contested ? ACCEPT_SCORE : ACCEPT_UNCONTESTED;

  if (best.score < bar || rivals.length) return { pick: null, duplicates: [], ambiguous: true };

  /* Everything that looks like the same human collapses to the record with
     the most works; the rest are kept as merge candidates. */
  const same = scored.filter(c => sameHuman(c.author, best.author));
  const pick = same.sort((x, y) => y.author.works_count - x.author.works_count)[0];
  return { pick, duplicates: same.filter(c => c !== pick).map(c => c.author.id), ambiguous: false };
}

/**
 * Compares forename and surname tokens as a set, dropping single-letter
 * initials and ignoring order, because OpenAlex records for one person differ
 * in exactly those ways. This also merges two people who differ only by middle
 * initial. Accepted: every merged id is recorded, so a wrong merge is
 * recoverable.
 */
function sameHuman(a: OAAuthor, b: OAAuthor): boolean {
  const key = (n: string) => normName(n).split(" ").filter(t => t.length > 1).sort().join(" ");
  if (key(a.display_name) === key(b.display_name)) return true;
  const alts = (x: OAAuthor) => [x.display_name, ...(x.display_name_alternatives ?? [])].map(key);
  return alts(a).some(k => alts(b).includes(k));
}

async function main() {
  const key = process.env.OPENALEX_API_KEY;
  if (!key && !DRY) console.warn("! OPENALEX_API_KEY not set — proceeding unauthenticated, which may be rate limited");

  const db = newClient();
  await db.connect();

  // Country -> ISO from the project's own places table rather than a
  // hardcoded list; it already holds 197 countries with ISO codes.
  const iso = await db.query<{ name: string; iso_code: string }>(
    `SELECT name, iso_code FROM public.places WHERE kind='country' AND iso_code IS NOT NULL`);
  const isoByCountry = new Map(iso.rows.map(r => [r.name.toLowerCase(), r.iso_code]));

  if (RESET) {
    const r = await db.query(
      `UPDATE research_staging.scholar_researchers
          SET openalex_author_id=NULL, openalex_institution_id=NULL, ror_id=NULL,
              identity_confidence=NULL, identity_candidates=NULL,
              identity_decided_at=NULL, enrich_attempts=0, enrich_error=NULL,
              import_status=CASE WHEN import_status='needs_identity_review'
                                 THEN 'held' ELSE import_status END
        WHERE identity_decided_at IS NOT NULL`);
    console.log(`--reset: cleared identity data on ${r.rowCount} researcher(s)\n`);
  }

  const today = new Date().toISOString().slice(0, 10);
  await db.query(
    `INSERT INTO research_staging.api_budget (provider, budget_date, daily_limit_usd)
     VALUES ('openalex', $1, 1.00) ON CONFLICT (provider, budget_date) DO NOTHING`, [today]);
  const b = await db.query<{ cost_usd: string; requests_made: number; daily_limit_usd: string; safety_margin: string }>(
    `SELECT cost_usd, requests_made, daily_limit_usd, safety_margin
       FROM research_staging.api_budget WHERE provider='openalex' AND budget_date=$1`, [today]);
  const row = b.rows[0];

  const client = new OpenAlexClient({
    apiKey: key,
    mailto: openAlexMailto(),
    budget: {
      limitUsd: Number(row.daily_limit_usd),
      safetyMargin: Number(row.safety_margin),
      spentUsd: Number(row.cost_usd),
      requests: row.requests_made,
    },
  });

  // Highest-value first: if the day's allowance runs out, it runs out on
  // the researchers most likely to be imported.
  const todo = await db.query<Staged>(
    `SELECT scholar_id, name, affiliation_raw, country_raw, email_domain,
            author_labels, triage_bucket
       FROM research_staging.scholar_researchers
      WHERE openalex_author_id IS NULL
        AND identity_confidence IS NULL
        AND enrich_attempts < 3
      ORDER BY CASE triage_bucket
                 WHEN 'core_bitcoin' THEN 0 WHEN 'core_stablecoin' THEN 1
                 WHEN 'qualified_adjacent' THEN 2 WHEN 'policy_institutional' THEN 3
                 ELSE 4 END,
               total_citations DESC NULLS LAST`);

  const batch = todo.rows.slice(0, Number.isFinite(LIMIT) ? LIMIT : undefined);
  console.log(`unresolved: ${todo.rows.length}; this run: ${batch.length}`);
  console.log(`budget today: spent $${client.budget.spentUsd.toFixed(4)} of $${client.ceilingUsd.toFixed(2)} ceiling`);

  if (DRY) {
    console.log("\n--dry-run: no requests, no writes. First 10 queued:");
    batch.slice(0, 10).forEach((s, i) =>
      console.log(`  ${String(i + 1).padStart(2)}. [${s.triage_bucket}] ${s.name} — ${s.affiliation_raw ?? "no affiliation"} (${s.country_raw ?? "?"})`));
    await db.end(); return;
  }

  const run = await db.query<{ id: string }>(
    `INSERT INTO research_staging.source_runs (source, phase, records_in)
     VALUES ('openalex','enrich',$1) RETURNING id`, [batch.length]);
  const runId = run.rows[0].id;

  let matched = 0, review = 0, missing = 0, stopped: string | null = null;

  for (const s of batch) {
    try {
      const res = await client.get<OAAuthor>("/authors", {
        search: cleanName(s.name), per_page: 25,
        select: "id,display_name,display_name_alternatives,orcid,works_count,cited_by_count,last_known_institutions,affiliations,topics",
      });

      const scored = res.results.map(a => scoreCandidate(s, a, isoByCountry))
        .sort((x, y) => y.score - x.score);
      const { pick, duplicates } = chooseAuthor(scored);
      const best = pick ?? scored[0];
      const confident = pick !== null;

      const candidates = scored.slice(0, 5).map(c => ({
        id: c.author.id, name: c.author.display_name, orcid: c.author.orcid,
        works: c.author.works_count, score: Number(c.score.toFixed(3)), parts: c.parts,
        institutions: [...(c.author.last_known_institutions ?? []),
                       ...(c.author.affiliations ?? []).map(x => x.institution)]
                       .map(i => i.display_name).slice(0, 4),
      }));
      if (duplicates.length) candidates.push({ merged_duplicates: duplicates } as never);

      if (confident) {
        const inst = best.author.last_known_institutions?.[0];
        await db.query(
          `UPDATE research_staging.scholar_researchers
              SET openalex_author_id=$2, orcid=COALESCE($3, orcid),
                  openalex_institution_id=$4, ror_id=$5,
                  identity_confidence=$6, identity_candidates=$7,
                  identity_decided_at=now(), enrich_attempts=enrich_attempts+1,
                  enrich_error=NULL, updated_at=now()
            WHERE scholar_id=$1`,
          [s.scholar_id, best.author.id, best.author.orcid, inst?.id ?? null, inst?.ror ?? null,
           Number(best.score.toFixed(2)), JSON.stringify(candidates)]);
        matched++;
      } else {
        await db.query(
          `UPDATE research_staging.scholar_researchers
              SET identity_candidates=$2, identity_confidence=$3,
                  identity_decided_at=now(), import_status='needs_identity_review',
                  enrich_attempts=enrich_attempts+1, enrich_error=NULL, updated_at=now()
            WHERE scholar_id=$1`,
          [s.scholar_id, JSON.stringify(candidates), best ? Number(best.score.toFixed(2)) : 0]);
        if (best) review++; else missing++;
      }
    } catch (err) {
      if (err instanceof BudgetExhausted || err instanceof CostAnomaly) { stopped = err.message; break; }
      await db.query(
        `UPDATE research_staging.scholar_researchers
            SET enrich_attempts=enrich_attempts+1, enrich_error=$2, updated_at=now()
          WHERE scholar_id=$1`, [s.scholar_id, String(err instanceof Error ? err.message : err)]);
    }
  }

  await db.query(
    `UPDATE research_staging.api_budget
        SET cost_usd=$2, requests_made=$3, halted_at=CASE WHEN $4 THEN now() ELSE halted_at END
      WHERE provider='openalex' AND budget_date=$1`,
    [today, client.budget.spentUsd, client.budget.requests, stopped !== null]);
  await db.query(
    `UPDATE research_staging.source_runs
        SET finished_at=now(), status=$2, requests_made=$3, cost_usd=$4,
            records_out=$5, notes=$6
      WHERE id=$1`,
    [runId, stopped ? "halted_on_budget" : "completed",
     client.budget.requests, client.budget.spentUsd, matched + review + missing,
     `matched=${matched} review=${review} no_candidates=${missing}`]);

  console.log(`\nmatched confidently : ${matched}`);
  console.log(`needs identity review: ${review}`);
  console.log(`no candidates found  : ${missing}`);
  console.log(`requests             : ${client.budget.requests}`);
  console.log(`spent today          : $${client.budget.spentUsd.toFixed(4)} of $${client.ceilingUsd.toFixed(2)}`);
  if (stopped) console.log(`\nSTOPPED: ${stopped}`);
  await db.end();
}

main().catch(e => { console.error(e); process.exit(1); });
