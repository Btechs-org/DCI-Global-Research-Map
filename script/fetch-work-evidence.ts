/**
 * Retrieve the evidence the relevance audit is decided on: backfill missing
 * abstracts and record each work's open-access location.
 *
 *   npx tsx script/fetch-work-evidence.ts --dry-run       report, write nothing
 *   npx tsx script/fetch-work-evidence.ts                 live works only
 *   npx tsx script/fetch-work-evidence.ts --all-staged    the whole corpus
 *   npx tsx script/fetch-work-evidence.ts --refetch       ignore the cache
 *
 * Works are fetched 50 to a request and go through the budget ledger. It does
 * not download any full text.
 */
import { config } from "dotenv";
import { resolve as resolvePath } from "path";
config({ path: resolvePath(process.cwd(), ".env.local") });
config({ path: resolvePath(process.cwd(), ".env") });
import { newClient } from "./lib/db";
import { OpenAlexClient, openAlexMailto, BudgetExhausted, CostAnomaly } from "./lib/openalex";
import { reconstructAbstract } from "./lib/scope-rules";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const ALL = args.includes("--all-staged");
const REFETCH = args.includes("--refetch");

const BATCH = 50;

// Without a select list OpenAlex returns the whole record, megabytes of fields
// nothing here reads.
const SELECT = [
  "id", "abstract_inverted_index", "best_oa_location", "primary_location",
  "open_access", "type", "language",
].join(",");

const shortId = (u: string | null | undefined): string | null =>
  !u ? null : (u.match(/\b(W\d+)\b/)?.[1] ?? null);

interface OALocation {
  pdf_url?: string | null;
  landing_page_url?: string | null;
  license?: string | null;
}
interface OAWork {
  id: string;
  abstract_inverted_index?: Record<string, number[]> | null;
  best_oa_location?: OALocation | null;
  primary_location?: OALocation | null;
  open_access?: { is_oa?: boolean; oa_status?: string } | null;
  type?: string | null;
  language?: string | null;
}

async function main() {
  const db = newClient();
  await db.connect();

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
  });

  // Live works first: they are the ones making a public claim.
  const todo = (await db.query<{ openalex_id: string }>(
    `SELECT w.openalex_id
       FROM research_staging.openalex_works w
       ${ALL ? "" : "JOIN research_staging.imported_works iw ON iw.openalex_id = w.openalex_id"}
      WHERE ${REFETCH ? "TRUE" : "NOT EXISTS (SELECT 1 FROM research_staging.work_evidence e WHERE e.openalex_id = w.openalex_id)"}
      GROUP BY w.openalex_id
      ORDER BY w.openalex_id`)).rows.map(r => r.openalex_id);

  console.log(`${ALL ? "whole corpus" : "works on the map"}: ${todo.length} to fetch`);
  console.log(`budget today: $${client.budget.spentUsd.toFixed(4)} of $${client.ceilingUsd.toFixed(2)}`);
  console.log(`requests needed: ${Math.ceil(todo.length / BATCH)}\n`);


  // The ledger is written after every batch, not once at the end: a crash on
  // the final write would record zero spend. Written on dry runs too, which
  // still make requests.
  async function saveBudget() {
    await db.query(
      `UPDATE research_staging.api_budget
          SET cost_usd=$2, requests_made=$3
        WHERE provider='openalex' AND budget_date=$1`,
      [today, client.budget.spentUsd, client.budget.requests]);
  }

  let seen = 0, abstractsAdded = 0, oaFound = 0, missing = 0, stopped: string | null = null;

  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    const ids = batch.map(x => shortId(x)).filter(Boolean) as string[];
    if (!ids.length) continue;

    let results: OAWork[];
    try {
      const res = await client.get<OAWork>("/works", {
        filter: `openalex_id:${ids.join("|")}`,
        select: SELECT,
        "per-page": BATCH,
      });
      results = res.results ?? [];
    } catch (err) {
      if (err instanceof BudgetExhausted || err instanceof CostAnomaly) {
        stopped = err.message; break;
      }
      throw err;
    }

    const got = new Set<string>();
    for (const w of results) {
      const sid = shortId(w.id);
      if (!sid) continue;
      got.add(sid);
      seen++;

      const full = todo.find(t => shortId(t) === sid) ?? w.id;
      const abstract = reconstructAbstract(w.abstract_inverted_index ?? null);
      const oa = w.best_oa_location ?? null;
      const pub = w.primary_location ?? null;
      const pdf = oa?.pdf_url ?? pub?.pdf_url ?? null;
      const landing = oa?.landing_page_url ?? pub?.landing_page_url ?? null;
      if (pdf || landing) oaFound++;

      if (!DRY) {
        await db.query(
          `INSERT INTO research_staging.work_evidence
             (openalex_id, is_oa, oa_status, pdf_url, landing_page_url, license,
              work_type, language, fetched_at, fetch_error)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now(), NULL)
           ON CONFLICT (openalex_id) DO UPDATE
             SET is_oa=EXCLUDED.is_oa, oa_status=EXCLUDED.oa_status,
                 pdf_url=EXCLUDED.pdf_url, landing_page_url=EXCLUDED.landing_page_url,
                 license=EXCLUDED.license, work_type=EXCLUDED.work_type,
                 language=EXCLUDED.language, fetched_at=now(), fetch_error=NULL`,
          [full, w.open_access?.is_oa ?? null, w.open_access?.oa_status ?? null,
           pdf, landing, oa?.license ?? pub?.license ?? null,
           w.type ?? null, w.language ?? null]);

        // Backfill only. Replacing a stored abstract would change the evidence
        // under a recorded verdict.
        if (abstract) {
          const r = await db.query(
            `UPDATE research_staging.openalex_works
                SET abstract = $2, updated_at = now()
              WHERE openalex_id = $1
                AND NULLIF(btrim(COALESCE(abstract,'')), '') IS NULL`,
            [full, abstract]);
          abstractsAdded += r.rowCount ?? 0;
        }
      } else if (abstract) {
        // Counted only when the stored row lacks one, so a dry run does not
        // overstate what it will do.
        const need = await db.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM research_staging.openalex_works
            WHERE openalex_id = $1
              AND NULLIF(btrim(COALESCE(abstract,'')), '') IS NULL`, [full]);
        abstractsAdded += Number(need.rows[0].n);
      }
    }

    // Asked for and not returned: a failed retrieval to retry, not a paper
    // without an open copy.
    for (const sid of ids) {
      if (got.has(sid)) continue;
      missing++;
      const full = todo.find(t => shortId(t) === sid);
      if (!DRY && full) {
        await db.query(
          `INSERT INTO research_staging.work_evidence (openalex_id, fetched_at, fetch_error)
           VALUES ($1, now(), 'asked for in a batch and not returned')
           ON CONFLICT (openalex_id) DO UPDATE
             SET fetched_at = now(), fetch_error = EXCLUDED.fetch_error`,
          [full]);
      }
    }

    await saveBudget();

    if ((i / BATCH) % 5 === 4) {
      console.log(`  ${Math.min(i + BATCH, todo.length)}/${todo.length}  ` +
                  `abstracts +${abstractsAdded}  readable ${oaFound}  spent $${client.budget.spentUsd.toFixed(4)}`);
    }
  }

  await saveBudget();

  console.log(`\nworks returned:      ${seen}`);
  console.log(`abstracts backfilled: ${abstractsAdded}${DRY ? " (would be)" : ""}`);
  console.log(`with a readable copy: ${oaFound}`);
  if (missing) console.log(`asked for, not returned: ${missing} — a retrieval failure, not an absence`);
  if (stopped) console.log(`\nstopped: ${stopped}`);
  console.log(`requests: ${client.budget.requests}   spent today: $${client.budget.spentUsd.toFixed(4)} of $${client.ceilingUsd.toFixed(2)}`);
  console.log(DRY ? "\ndry run — nothing written." : "");
  console.log("next: select best_evidence_source, count(*) from research_staging.work_evidence_coverage where is_live_on_map group by 1;");

  await db.end();
}

main().catch(e => { console.error(e); process.exit(1); });
