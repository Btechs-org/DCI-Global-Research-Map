/**
 * Does anything on the public map lack a relevance verdict?
 *
 *   npm run verify:relevance
 *
 * Exits non-zero when it does, so it can run in CI beside the policy tests. The
 * tests ask whether the policy decides correctly; this asks whether the policy
 * was consulted at all.
 */
import { config } from "dotenv";
import { resolve as resolvePath } from "path";
config({ path: resolvePath(process.cwd(), ".env.local") });
config({ path: resolvePath(process.cwd(), ".env") });
import { newClient } from "./lib/db";
import { POLICY_VERSION } from "./lib/relevance-policy";

const VERIFIED = ["verified_bitcoin", "verified_stablecoin", "qualified_adjacent"];

let failures = 0;
const ok   = (m: string) => console.log(`  PASS  ${m}`);
const bad  = (m: string) => { failures++; console.log(`  FAIL  ${m}`); };
const note = (m: string) => console.log(`  note  ${m}`);

async function main() {
  const db = newClient();
  await db.connect();
  const one = async (sql: string, p: any[] = []) =>
    Number((await db.query<{ n: string }>(sql, p)).rows[0].n);

  console.log(`relevance gate, policy ${POLICY_VERSION}\n`);

  // 1. nothing public without a verdict
  const violations = await one(
    `SELECT count(*)::text AS n FROM research_staging.ingestion_gate_violations`);
  if (violations === 0) ok("no public work bypassed relevance validation");
  else {
    bad(`${violations} public work(s) have no verified relevance verdict`);
    for (const r of (await db.query<{ title: string; violation: string }>(
      `SELECT title, violation FROM research_staging.ingestion_gate_violations LIMIT 10`)).rows) {
      console.log(`          · ${r.violation}: ${r.title.slice(0, 70)}`);
    }
  }

  // 2. the import path cannot admit an unverified work
  const badCandidates = await one(
    `SELECT count(*)::text AS n
       FROM research_staging.map_candidates c
       LEFT JOIN research_staging.relevance_audit a USING (openalex_id)
      WHERE COALESCE(a.reviewed_status, a.proposed_status) IS NULL
         OR COALESCE(a.reviewed_status, a.proposed_status) <> ALL($1::text[])`,
    [VERIFIED]);
  if (badCandidates === 0) ok("map_candidates contains only verified publications");
  else bad(`${badCandidates} unverified work(s) are still importable`);

  // 3. no verdict claims evidence it does not have
  const overclaimed = await one(
    `SELECT count(*)::text AS n FROM research_staging.relevance_audit_report
      WHERE evidence_overclaimed`);
  if (overclaimed === 0) ok("no verdict cites a source stronger than its evidence");
  else bad(`${overclaimed} verdict(s) cite evidence that does not exist`);

  // 4. quarantine is invisible to the public functions
  const leaked = await one(
    `SELECT count(*)::text AS n
       FROM public.works w
       JOIN public.work_authors wa ON wa.work_id = w.id
      WHERE w.visibility = 'quarantined'
        AND EXISTS (SELECT 1 FROM public.researcher_works(wa.researcher_id) rw
                     WHERE rw.work_id = w.id)`);
  if (leaked === 0) ok("quarantined works are absent from researcher_works");
  else bad(`${leaked} quarantined work(s) are still served to the public`);

  // 5. nothing was destroyed to achieve any of this
  const orphanedLinks = await one(
    `SELECT count(*)::text AS n FROM public.work_authors wa
      WHERE NOT EXISTS (SELECT 1 FROM public.works w WHERE w.id = wa.work_id)`);
  if (orphanedLinks === 0) ok("every authorship link still points at a work");
  else bad(`${orphanedLinks} authorship link(s) point at a deleted work`);

  const quarantinedWithLinks = await one(
    `SELECT count(*)::text AS n FROM public.works w
      WHERE w.visibility = 'quarantined'
        AND EXISTS (SELECT 1 FROM public.work_authors wa WHERE wa.work_id = w.id)`);
  ok(`${quarantinedWithLinks} quarantined work(s) retain their authorship, so restoring one restores its credits`);

  // 6. the policy version in the data matches the code
  const stale = await one(
    `SELECT count(*)::text AS n FROM research_staging.relevance_audit
      WHERE policy_version <> $1`, [POLICY_VERSION]);
  if (stale === 0) ok(`every verdict was produced by policy ${POLICY_VERSION}`);
  else note(`${stale} verdict(s) predate policy ${POLICY_VERSION}; re-run audit:relevance to refresh them`);

  // context, not assertions
  const curated = await one(
    `SELECT count(*)::text AS n FROM public.works w
      WHERE w.visibility = 'public'
        AND NOT EXISTS (SELECT 1 FROM research_staging.imported_works iw WHERE iw.work_id = w.id)`);
  note(`${curated} public work(s) predate the pipeline and are unaudited by decision`);

  const review = await one(
    `SELECT count(*)::text AS n FROM research_staging.relevance_audit
      WHERE COALESCE(reviewed_status, proposed_status) = 'needs_review'`);
  note(`${review} publication(s) await human review`);

  console.log(failures === 0
    ? "\ngate holds."
    : `\n${failures} check(s) failed.`);

  await db.end();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
