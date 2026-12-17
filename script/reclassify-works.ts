/**
 * Re-judge every staged work against the current relevance rules, then
 * recompute each researcher's eligibility.
 *
 *   npx tsx script/reclassify-works.ts --dry-run             report, change nothing
 *   npx tsx script/reclassify-works.ts                       apply
 *   npx tsx script/reclassify-works.ts --show-abstentions
 *
 * Makes no API calls. Reports the before and after movement of each work, not
 * just the new totals.
 */
import { config } from "dotenv";
import { resolve as resolvePath } from "path";
config({ path: resolvePath(process.cwd(), ".env.local") });
config({ path: resolvePath(process.cwd(), ".env") });
import { newClient } from "./lib/db";
import { classify } from "./lib/scope-rules";
import { loadDispositions } from "./lib/dispositions";
import { ELIGIBLE_MIN_WORKS, ELIGIBLE_RECENT_YEARS } from "./lib/eligibility";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const SHOW = args.includes("--show-abstentions");
// Print the title behind every transition.
const SHOW_MOVES = args.includes("--show-moves");
// Manual adjudications are decisions. Re-running the rules leaves them alone
// unless this flag is given.
const OVERRIDE_MANUAL = args.includes("--override-manual");
const PAGE = 500;

const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const pad = (s: string, n: number) => s.padEnd(n);

async function main() {
  const db = newClient();
  await db.connect();

  // What counts as on the map comes from scope_kinds.disposition, and
  // eligibility has to follow it.
  const { inScope, offMap } = await loadDispositions(db);

  const before = new Map<string, number>();
  const after = new Map<string, number>();
  const moves = new Map<string, number>();
  const moved = new Map<string, { year: number | null; title: string; why: string }[]>();
  const abstentions: { id: string; year: number | null; title: string }[] = [];

  let cursor = "";
  let seen = 0;
  let changed = 0;

  for (;;) {
    const { rows } = await db.query<{
      openalex_id: string; title: string; abstract: string | null;
      publication_year: number | null; scope_kind: string | null;
    }>(
      `SELECT openalex_id, title, abstract, publication_year, scope_kind
         FROM research_staging.openalex_works
        WHERE openalex_id > $1
          AND ($3 OR COALESCE(scope_method, 'rule') <> 'manual')
        ORDER BY openalex_id
        LIMIT $2`,
      [cursor, PAGE, OVERRIDE_MANUAL],
    );
    if (rows.length === 0) break;

    for (const r of rows) {
      seen++;
      const old = r.scope_kind ?? "NEEDS ADJUDICATION";
      const call = classify(r.title, r.abstract);
      const now = call.kind ?? "NEEDS ADJUDICATION";

      bump(before, old);
      bump(after, now);
      if (old !== now) {
        changed++;
        const key = `${pad(old, 24)} -> ${now}`;
        bump(moves, key);
        if (!moved.has(key)) moved.set(key, []);
        moved.get(key)!.push({ year: r.publication_year, title: r.title, why: call.evidence });
      }
      if (call.kind === null) {
        abstentions.push({ id: r.openalex_id, year: r.publication_year, title: r.title });
      }

      if (!DRY) {
        await db.query(
          `UPDATE research_staging.openalex_works
              SET scope_kind=$2, scope_confidence=$3, scope_evidence=$4,
                  scope_method='rule', scope_decided_at=now(), updated_at=now()
            WHERE openalex_id=$1`,
          [r.openalex_id, call.kind, call.confidence || null, call.evidence],
        );
      }
    }
    cursor = rows[rows.length - 1].openalex_id;
  }

  // Recomputed in the same pass so eligibility and works agree. Driven off the
  // authorship join, so only researchers who had works fetched are touched.
  let people = 0, eligible = 0, flipped = 0;
  if (!DRY) {
    const res = await db.query<{ flipped: number }>(
      `WITH per AS (
         SELECT a.scholar_id,
                COUNT(*) FILTER (WHERE w.scope_kind = ANY($1::text[])
                                   AND COALESCE(w.is_retracted, false) = false) AS in_scope,
                COUNT(*) FILTER (WHERE w.scope_kind = ANY($2::text[])
                                   AND COALESCE(w.is_retracted, false) = false) AS deferred,
                MAX(w.publication_year) FILTER (WHERE w.scope_kind = ANY($1::text[])
                                   AND COALESCE(w.is_retracted, false) = false) AS latest
           FROM research_staging.openalex_authorships a
           JOIN research_staging.openalex_works w USING (openalex_id)
          GROUP BY a.scholar_id
       ), calc AS (
         SELECT scholar_id, in_scope, deferred, latest,
                (in_scope >= $3 AND latest IS NOT NULL
                   AND latest >= EXTRACT(YEAR FROM now())::int - $4) AS ok
           FROM per
       )
       UPDATE research_staging.scholar_researchers r
          SET in_scope_works = c.in_scope,
              deferred_works = c.deferred,
              latest_in_scope_year = c.latest,
              eligible = c.ok,
              eligibility_reason = CASE
                WHEN c.in_scope = 0 THEN 'no in-scope works found'
                WHEN c.in_scope < $3 THEN c.in_scope || ' in-scope work(s), needs ' || $3
                WHEN NOT c.ok THEN c.in_scope || ' in-scope works but most recent is ' || c.latest
                ELSE c.in_scope || ' in-scope works, most recent ' || c.latest
              END,
              updated_at = now()
         FROM calc c
        WHERE r.scholar_id = c.scholar_id
          AND (r.eligible IS DISTINCT FROM c.ok
               OR r.in_scope_works IS DISTINCT FROM c.in_scope
               OR r.deferred_works IS DISTINCT FROM c.deferred)
        RETURNING 1 AS flipped`,
      [inScope, offMap, ELIGIBLE_MIN_WORKS, ELIGIBLE_RECENT_YEARS],
    );
    flipped = res.rowCount ?? 0;
  }

  const held = await db.query<{ n: string }>(
    `SELECT COUNT(*) AS n FROM research_staging.openalex_works
      WHERE COALESCE(scope_method, 'rule') = 'manual'`);

  const tally = await db.query<{ people: string; eligible: string }>(
    `SELECT COUNT(*) AS people, COUNT(*) FILTER (WHERE eligible) AS eligible
       FROM research_staging.scholar_researchers
      WHERE works_fetched_at IS NOT NULL`,
  );
  people = Number(tally.rows[0].people);
  eligible = Number(tally.rows[0].eligible);

  const kinds = [...new Set([...before.keys(), ...after.keys()])].sort();
  console.log(`\n${DRY ? "DRY RUN — nothing written" : "applied"}`);
  const manual = Number(held.rows[0].n);
  console.log(`works re-judged: ${seen}   reclassified: ${changed}` +
    (manual ? `   manual, ${OVERRIDE_MANUAL ? "OVERRIDDEN" : "left alone"}: ${manual}` : "") + `\n`);
  console.log(`  ${pad("kind", 26)}${pad("before", 9)}after`);
  for (const k of kinds) {
    console.log(`  ${pad(k, 26)}${pad(String(before.get(k) ?? 0), 9)}${after.get(k) ?? 0}`);
  }

  if (moves.size) {
    console.log(`\nmovement:`);
    for (const [m, n] of [...moves.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${String(n).padStart(4)}  ${m}`);
      if (SHOW_MOVES) {
        for (const w of moved.get(m) ?? []) {
          console.log(`        ${w.year ?? "????"}  ${w.title}`);
          console.log(`              matched: ${w.why}`);
        }
      }
    }
  }

  console.log(`\nresearchers with works fetched: ${people}   eligible: ${eligible}` +
              (DRY ? "  (unchanged, dry run)" : `   rows updated: ${flipped}`));

  console.log(`\nstill abstaining: ${abstentions.length}` +
              (abstentions.length && !SHOW ? "   (--show-abstentions to list)" : ""));
  if (SHOW) {
    for (const a of abstentions.sort((x, y) => (y.year ?? 0) - (x.year ?? 0))) {
      console.log(`  ${a.year ?? "????"}  ${a.title}`);
    }
  }

  await db.end();
}

main().catch(e => { console.error(e); process.exit(1); });
