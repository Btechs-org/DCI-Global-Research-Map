/**
 * Load the Google Scholar workbook into research_staging.
 *
 *   npx tsx script/stage-scholar-workbook.ts            apply
 *   npx tsx script/stage-scholar-workbook.ts --dry-run  parse, classify, report, write nothing
 *
 * Makes no network calls. Reads data/scholar-workbook.json, produced by
 * script/workbook_to_json.py. Idempotent: re-running updates rows in place.
 */
import { config } from "dotenv";
import { resolve } from "path";
import { readFileSync } from "fs";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });
import { newClient } from "./lib/db";

const DRY = process.argv.includes("--dry-run");
const SRC = resolve(process.cwd(), "data/scholar-workbook.json");

interface Researcher {
  scholar_id: string; sheet: string; rank: number | null; name: string;
  position_raw: string | null; affiliation_raw: string | null; country_raw: string | null;
  needs_review_raw: boolean; email_domain: string | null;
  author_labels: string[]; found_via: string[];
  total_citations: number | null; h_index: number | null; i10_index: number | null;
  relevant_pub_count: number | null; paper_years_raw: string | null;
  scholar_profile_url: string | null; raw: Record<string, string>;
}
interface Paper {
  scholar_id: string; position: number; title: string; title_norm: string;
  published_year: number | null; cited_by: number | null;
  scholar_url: string | null; raw_line: string;
}

// Scope triage, not classification: it reads the workbook's labels and paper
// titles to decide what to enrich first. Every row is staged either way.
const CORE_BITCOIN = /\b(bitcoin|lightning network|lightning|taproot|utxo|coinjoin|payment channel|self[- ]custody|proof[- ]of[- ]work|btc)\b/i;
const CORE_STABLECOIN = /\b(stablecoin|stable coin|usdt|usdc|tether|cbdc|central bank digital|dollaris|dollariz|currency substitution|remittance)\b/i;
const ADJACENT = /\b(ethereum|tron|smart contract|defi|decentrali[sz]ed finance)\b/i;
const POLICY = /\b(regulat|monetary policy|financial inclusion|capital control|central bank|anti[- ]money|compliance|sanction)\b/i;

type Scope = "core_bitcoin" | "core_stablecoin" | "qualified_adjacent" | "policy_institutional" | "out_of_scope";

function triage(r: Researcher, papers: Paper[]): { scope: Scope; signal: string } {
  const hay = [
    r.author_labels.join(" "), r.found_via.join(" "),
    papers.map(p => p.title).join(" "),
  ].join(" ");
  const hits: string[] = [];
  const btc = CORE_BITCOIN.exec(hay); if (btc) hits.push(`bitcoin:${btc[0].toLowerCase()}`);
  const stb = CORE_STABLECOIN.exec(hay); if (stb) hits.push(`stablecoin:${stb[0].toLowerCase()}`);
  const adj = ADJACENT.exec(hay); if (adj) hits.push(`adjacent:${adj[0].toLowerCase()}`);
  const pol = POLICY.exec(hay); if (pol) hits.push(`policy:${pol[0].toLowerCase()}`);
  const signal = hits.join(" ") || "none";

  // Bitcoin wins over stablecoin only because a row must land in one
  // bucket; both signals are recorded in scope_signal either way.
  if (btc) return { scope: "core_bitcoin", signal };
  if (stb) return { scope: "core_stablecoin", signal };
  if (adj) return { scope: "qualified_adjacent", signal };
  if (pol) return { scope: "policy_institutional", signal };
  return { scope: "out_of_scope", signal };
}

async function main() {
  const file = JSON.parse(readFileSync(SRC, "utf8")) as {
    researchers: Researcher[]; papers: Paper[]; counts: Record<string, number>;
  };
  const byScholar = new Map<string, Paper[]>();
  for (const p of file.papers) {
    const list = byScholar.get(p.scholar_id) ?? [];
    list.push(p); byScholar.set(p.scholar_id, list);
  }

  const scoped = file.researchers.map(r => ({ r, ...triage(r, byScholar.get(r.scholar_id) ?? []) }));
  const tally = scoped.reduce<Record<string, number>>((acc, s) => {
    acc[s.scope] = (acc[s.scope] ?? 0) + 1; return acc;
  }, {});

  console.log(`workbook: ${file.researchers.length} researchers, ${file.papers.length} papers`);
  console.log("scope triage:");
  for (const [k, v] of Object.entries(tally).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(v).padStart(4)}  ${k}`);
  }
  const core = (tally.core_bitcoin ?? 0) + (tally.core_stablecoin ?? 0);
  console.log(`  -> ${core} carry a Bitcoin or stablecoin signal; ${file.researchers.length - core} held for review`);

  if (DRY) { console.log("\n--dry-run: nothing written."); return; }

  const client = newClient();
  await client.connect();

  try {
    await client.query("BEGIN");
    const run = await client.query<{ id: string }>(
      `INSERT INTO research_staging.source_runs (source, phase, records_in, notes)
       VALUES ('scholar_workbook', 'ingest', $1, $2) RETURNING id`,
      [file.researchers.length, `sheet=${file.researchers[0]?.sheet}; papers=${file.papers.length}`],
    );
    const runId = run.rows[0].id;

    let rn = 0;
    for (const { r, scope, signal } of scoped) {
      await client.query(
        `INSERT INTO research_staging.scholar_researchers (
           run_id, scholar_id, sheet, rank, name, position_raw, affiliation_raw,
           country_raw, needs_review_raw, email_domain, author_labels, found_via,
           total_citations, h_index, i10_index, relevant_pub_count, paper_years_raw,
           scholar_profile_url, triage_bucket, scope_signal, scope_decided_at, raw)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,now(),$21)
         ON CONFLICT (scholar_id) DO UPDATE SET
           run_id=EXCLUDED.run_id, rank=EXCLUDED.rank, name=EXCLUDED.name,
           position_raw=EXCLUDED.position_raw, affiliation_raw=EXCLUDED.affiliation_raw,
           country_raw=EXCLUDED.country_raw, needs_review_raw=EXCLUDED.needs_review_raw,
           email_domain=EXCLUDED.email_domain, author_labels=EXCLUDED.author_labels,
           found_via=EXCLUDED.found_via, total_citations=EXCLUDED.total_citations,
           h_index=EXCLUDED.h_index, i10_index=EXCLUDED.i10_index,
           relevant_pub_count=EXCLUDED.relevant_pub_count,
           paper_years_raw=EXCLUDED.paper_years_raw,
           scholar_profile_url=EXCLUDED.scholar_profile_url,
           triage_bucket=EXCLUDED.triage_bucket, scope_signal=EXCLUDED.scope_signal,
           scope_decided_at=now(), raw=EXCLUDED.raw, updated_at=now()`,
        [runId, r.scholar_id, r.sheet, r.rank, r.name, r.position_raw, r.affiliation_raw,
         r.country_raw, r.needs_review_raw, r.email_domain, r.author_labels, r.found_via,
         r.total_citations, r.h_index, r.i10_index, r.relevant_pub_count, r.paper_years_raw,
         r.scholar_profile_url, scope, signal, JSON.stringify(r.raw)],
      );
      rn++;
    }

    let pn = 0;
    for (const p of file.papers) {
      await client.query(
        `INSERT INTO research_staging.scholar_papers (
           run_id, scholar_id, position, title, title_norm, published_year,
           cited_by, scholar_url, raw_line)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (scholar_id, position) DO UPDATE SET
           run_id=EXCLUDED.run_id, title=EXCLUDED.title, title_norm=EXCLUDED.title_norm,
           published_year=EXCLUDED.published_year, cited_by=EXCLUDED.cited_by,
           scholar_url=EXCLUDED.scholar_url, raw_line=EXCLUDED.raw_line, updated_at=now()`,
        [runId, p.scholar_id, p.position, p.title, p.title_norm, p.published_year,
         p.cited_by, p.scholar_url, p.raw_line],
      );
      pn++;
    }

    await client.query(
      `UPDATE research_staging.source_runs
          SET finished_at=now(), status='completed', records_out=$2
        WHERE id=$1`, [runId, rn + pn],
    );
    await client.query("COMMIT");
    console.log(`\n✓ staged ${rn} researchers and ${pn} papers (run ${runId})`);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("\n✗ rolled back:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
