/**
 * Export the researcher contact worksheet as CSV.
 *
 *   npm run contacts:worksheet
 *   npm run contacts:worksheet -- --out ~/Desktop/dci-contacts.csv
 *
 * One row per researcher: ORCID record, Scholar profile, institution, and a
 * link to one of their papers, which prints the corresponding author's address.
 *
 * email_domain is a domain only. Google Scholar publishes "verified email at
 * bath.ac.uk" and nothing more. It says which directory to search; it is not
 * part of an address.
 */
import { config } from "dotenv";
import { resolve as resolvePath } from "path";
import { writeFileSync } from "fs";
config({ path: resolvePath(process.cwd(), ".env.local") });
config({ path: resolvePath(process.cwd(), ".env") });
import { newClient } from "./lib/db";

const args = process.argv.slice(2);
const outArg = args.indexOf("--out");
const OUT = outArg >= 0 && args[outArg + 1]
  ? args[outArg + 1]
  : resolvePath(process.cwd(), "researcher-contacts.csv");

/** RFC 4180: quote everything, double any embedded quote. */
const cell = (v: unknown) => {
  if (v === null || v === undefined) return '""';
  // A leading =, +, - or @ makes a spreadsheet treat the cell as a formula. The
  // apostrophe prefix prevents that.
  const s = String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

async function main() {
  const db = newClient();
  await db.connect();

  const { rows } = await db.query(
    `SELECT name, institution, city, country, email_domain, orcid,
            scholar_profile_url, a_paper_to_read, in_scope_works,
            public_works_on_map, latest_in_scope_year,
            best_email, email_verified, do_not_contact, last_contacted,
            map_slug, scholar_id
       FROM research_staging.researcher_contact_worksheet`);

  const headers = [
    "name", "institution", "city", "country",
    "email_domain_only", "orcid", "scholar_profile", "a_paper_to_read",
    "in_scope_works", "public_works_on_map", "latest_year",
    "email_found", "email_verified", "do_not_contact", "last_contacted",
    "map_page", "scholar_id",
  ];

  const lines = [headers.map(cell).join(",")];
  for (const r of rows as any[]) {
    lines.push([
      r.name, r.institution, r.city, r.country,
      r.email_domain, r.orcid, r.scholar_profile_url, r.a_paper_to_read,
      r.in_scope_works, r.public_works_on_map, r.latest_in_scope_year,
      r.best_email, r.email_verified, r.do_not_contact, r.last_contacted,
      r.map_slug ? `https://dci-global-research-map.vercel.app/researcher/${r.map_slug}` : null,
      r.scholar_id,
    ].map(cell).join(","));
  }

  writeFileSync(OUT, lines.join("\n") + "\n", "utf8");

  const withOrcid = (rows as any[]).filter(r => r.orcid).length;
  const withPaper = (rows as any[]).filter(r => r.a_paper_to_read).length;
  const dnc       = (rows as any[]).filter(r => r.do_not_contact).length;

  console.log(`${rows.length} researchers written to ${OUT}`);
  console.log(`  with an ORCID record:      ${withOrcid}`);
  console.log(`  with a readable paper:     ${withPaper}`);
  console.log(`  marked do-not-contact:     ${dnc}`);
  console.log(`\nemail_domain_only is a domain, not an address. Open the ORCID`);
  console.log(`record or the paper to find the address the researcher published.`);

  await db.end();
}

main().catch(e => { console.error(e); process.exit(1); });
