/**
 * Re-evaluate every publication against the inclusion policy.
 *
 *   npx tsx script/audit-relevance.ts                live works on the map
 *   npx tsx script/audit-relevance.ts --all-staged   the whole corpus too
 *   npx tsx script/audit-relevance.ts --dry-run      report, write nothing
 *
 * Changes nothing public: it writes verdicts to
 * research_staging.relevance_audit and stops. Applying a verdict is a separate
 * migration, run after the report is approved.
 *
 * Re-running never overwrites a human decision: reviewed_status, reviewed_by,
 * reviewed_at and review_note are preserved on conflict.
 */
import { config } from "dotenv";
import { resolve as resolvePath } from "path";
config({ path: resolvePath(process.cwd(), ".env.local") });
config({ path: resolvePath(process.cwd(), ".env") });
import { newClient } from "./lib/db";
import { assess, POLICY_VERSION } from "./lib/relevance-policy";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const ALL = args.includes("--all-staged");

interface Row {
  openalex_id: string;
  work_id: string | null;
  title: string;
  abstract: string | null;
  scope_kind: string | null;
  scope_evidence: string | null;
}

const pad = (s: string, n: number) => s.padEnd(n);

async function main() {
  const db = newClient();
  await db.connect();

  const rows = (await db.query<Row>(
    `SELECT w.openalex_id, iw.work_id, w.title, w.abstract,
            w.scope_kind, w.scope_evidence
       FROM research_staging.openalex_works w
       LEFT JOIN research_staging.imported_works iw
              ON iw.openalex_id = w.openalex_id AND iw.is_primary
      ${ALL ? "" : "WHERE iw.work_id IS NOT NULL"}
      ORDER BY (iw.work_id IS NOT NULL) DESC, w.cited_by_count DESC NULLS LAST`)).rows;

  console.log(`policy ${POLICY_VERSION}`);
  console.log(`publications to assess: ${rows.length}${ALL ? " (whole corpus)" : " (live on the map)"}\n`);

  const byStatus = new Map<string, number>();
  const byPrior = new Map<string, { total: number; out: number; review: number }>();
  const bySource = new Map<string, number>();
  const falsePositives: Row[] = [];
  let wantsText = 0, written = 0;

  for (const r of rows) {
    const a = assess({ title: r.title, abstract: r.abstract });

    byStatus.set(a.status, (byStatus.get(a.status) ?? 0) + 1);
    bySource.set(a.evidenceSource, (bySource.get(a.evidenceSource) ?? 0) + 1);
    if (a.wantsFullText) wantsText++;

    const k = r.scope_kind ?? "(abstained)";
    const p = byPrior.get(k) ?? { total: 0, out: 0, review: 0 };
    p.total++;
    if (a.status === "out_of_scope") p.out++;
    if (a.status === "needs_review") p.review++;
    byPrior.set(k, p);

    // A live work the old classifier called Bitcoin research and the policy
    // calls out of scope.
    if (r.work_id && a.status === "out_of_scope" && r.scope_kind?.startsWith("bitcoin")) {
      falsePositives.push(r);
    }

    if (!DRY) {
      await db.query(
        `INSERT INTO research_staging.relevance_audit
           (openalex_id, work_id, proposed_status, category, qualifying_topic,
            evidence_source, evidence_passage, reason, confidence, wants_full_text,
            policy_version, prior_scope_kind, prior_scope_evidence, assessed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now())
         ON CONFLICT (openalex_id) DO UPDATE
           SET work_id              = EXCLUDED.work_id,
               proposed_status      = EXCLUDED.proposed_status,
               category             = EXCLUDED.category,
               qualifying_topic     = EXCLUDED.qualifying_topic,
               evidence_source      = EXCLUDED.evidence_source,
               evidence_passage     = EXCLUDED.evidence_passage,
               reason               = EXCLUDED.reason,
               confidence           = EXCLUDED.confidence,
               wants_full_text      = EXCLUDED.wants_full_text,
               policy_version       = EXCLUDED.policy_version,
               prior_scope_kind     = EXCLUDED.prior_scope_kind,
               prior_scope_evidence = EXCLUDED.prior_scope_evidence,
               assessed_at          = now()
           /* reviewed_* and applied_at are absent on purpose. A person's
              decision outranks a re-run of the classifier, and silently
              clearing it would be the worst kind of data loss: invisible. */`,
        [r.openalex_id, r.work_id, a.status, a.category, a.topic,
         a.evidenceSource, a.passage, a.reason, a.confidence, a.wantsFullText,
         POLICY_VERSION, r.scope_kind, r.scope_evidence]);
      written++;
    }
  }

  const n = rows.length;
  const pct = (x: number) => `${((x / n) * 100).toFixed(1)}%`;

  console.log("proposed status:");
  for (const [k, v] of [...byStatus].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${pad(k, 22)} ${String(v).padStart(5)}  ${pct(v)}`);
  }

  console.log("\nevidence the verdict rests on:");
  for (const [k, v] of [...bySource].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${pad(k, 22)} ${String(v).padStart(5)}  ${pct(v)}`);
  }

  console.log("\nby the classification it had before:");
  console.log(`  ${pad("prior kind", 26)} ${pad("total", 7)} ${pad("out", 7)} review`);
  for (const [k, v] of [...byPrior].sort((a, b) => b[1].total - a[1].total)) {
    console.log(`  ${pad(k, 26)} ${String(v.total).padStart(6)} ${String(v.out).padStart(7)} ${String(v.review).padStart(6)}`);
  }

  console.log(`\nwould benefit from full text: ${wantsText}`);

  if (falsePositives.length) {
    console.log(`\n${falsePositives.length} live work(s) previously called Bitcoin research, now out of scope.`);
    console.log("Shown with the evidence the old classifier recorded:\n");
    for (const r of falsePositives.slice(0, 20)) {
      console.log(`  "${r.title.slice(0, 92)}"`);
      console.log(`     was: ${r.scope_kind} on "${r.scope_evidence}"`);
    }
    if (falsePositives.length > 20) console.log(`\n  … and ${falsePositives.length - 20} more`);
  }

  console.log(DRY
    ? "\ndry run — no audit rows written."
    : `\naudit rows written: ${written}. Nothing public changed.`);
  console.log("\nreport: select * from research_staging.relevance_audit_report where live_on_map;");
  console.log("check:  select count(*) from research_staging.relevance_audit_report where evidence_overclaimed;");

  await db.end();
}

main().catch(e => { console.error(e); process.exit(1); });
