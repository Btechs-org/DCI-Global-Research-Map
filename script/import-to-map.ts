/**
 * Put the staged research on the map.
 *
 *   npx tsx script/import-to-map.ts --dry-run    rehearse, then roll back
 *   npx tsx script/import-to-map.ts              apply
 *   npx tsx script/import-to-map.ts --limit 25   first 25 works only
 *
 * --dry-run is a real run in a transaction that is rolled back, so every
 * constraint and trigger is exercised. Researchers go first: a work is
 * credited through work_authors, which needs them to exist.
 */
import { config } from "dotenv";
import { readFileSync } from "fs";
import { resolve as resolvePath } from "path";
config({ path: resolvePath(process.cwd(), ".env.local") });
config({ path: resolvePath(process.cwd(), ".env") });
import { newClient } from "./lib/db";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const LIMIT = (() => {
  const i = args.indexOf("--limit");
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : null;
})();

async function main() {
  const db = newClient();
  await db.connect();

  const before = (await db.query<{ researchers: string; works: string; links: string }>(
    `SELECT (SELECT count(*) FROM public.researchers) AS researchers,
            (SELECT count(*) FROM public.works)       AS works,
            (SELECT count(*) FROM public.work_authors) AS links`)).rows[0];

  console.log(`on the map now: ${before.researchers} researchers, ${before.works} works, ${before.links} authorship links`);

  const plan = (await db.query<{ action: string; n: string }>(
    `SELECT action, count(*)::text AS n FROM research_staging.work_import_plan
      GROUP BY action ORDER BY count(*) DESC`)).rows;
  console.log("\nwork plan:");
  for (const p of plan) console.log(`  ${p.action.padEnd(20)} ${p.n}`);

  const people = (await db.query<{ scholar_id: string; name: string }>(
    `SELECT scholar_id, name FROM research_staging.researcher_import_preview
      WHERE ready_to_import AND NOT already_on_map
      ORDER BY in_scope_works DESC NULLS LAST, name`)).rows;
  console.log(`\nresearchers ready: ${people.length}`);

  await db.query("BEGIN");

  let madePeople = 0, madeWorks = 0, linked = 0;
  const failures: string[] = [];

  try {
    for (const p of people) {
      // Taken before the statement it protects: a failed statement poisons the transaction.
      await db.query("SAVEPOINT sp");
      try {
        await db.query(`SELECT research_staging.import_researcher($1)`, [p.scholar_id]);
        madePeople++;
        await db.query("RELEASE SAVEPOINT sp");
      } catch (e: any) {
        failures.push(`researcher ${p.name}: ${e.message}`);
        await db.query("ROLLBACK TO SAVEPOINT sp");
      }
    }

    const works = (await db.query<{ openalex_id: string; title: string }>(
      `SELECT openalex_id, title FROM research_staging.work_import_plan
        WHERE action IN ('insert','link_to_existing') AND authors_ready > 0
        ORDER BY cited_by_count DESC NULLS LAST
        ${LIMIT ? `LIMIT ${Number(LIMIT)}` : ""}`)).rows;
    console.log(`works to import: ${works.length}${LIMIT ? ` (limited to ${LIMIT})` : ""}\n`);

    for (const w of works) {
      await db.query("SAVEPOINT sw");
      try {
        await db.query(`SELECT research_staging.import_work($1)`, [w.openalex_id]);
        madeWorks++;
        await db.query("RELEASE SAVEPOINT sw");
      } catch (e: any) {
        failures.push(`work "${w.title.slice(0, 70)}": ${e.message}`);
        await db.query("ROLLBACK TO SAVEPOINT sw");
      }
    }

    // Tag what was imported, or the Entities filters will not count it.
    // A failure is reported and skipped: better untagged than a lost import.
    await db.query("SAVEPOINT tags");
    try {
      await db.query(readFileSync(resolvePath(process.cwd(), "sql/phase-p-1-tag-contributors.sql"), "utf8"));
      await db.query("RELEASE SAVEPOINT tags");
    } catch (e: any) {
      failures.push(`tagging (sql/phase-p-1-tag-contributors.sql): ${e.message}`);
      await db.query("ROLLBACK TO SAVEPOINT tags");
    }

    const after = (await db.query<{ researchers: string; works: string; links: string }>(
      `SELECT (SELECT count(*) FROM public.researchers) AS researchers,
              (SELECT count(*) FROM public.works)       AS works,
              (SELECT count(*) FROM public.work_authors) AS links`)).rows[0];
    linked = Number(after.links) - Number(before.links);

    console.log(`researchers created: ${madePeople}`);
    console.log(`works created/linked: ${madeWorks}`);
    console.log(`authorship links:     ${linked}`);
    console.log(`\nmap would read: ${after.researchers} researchers, ${after.works} works`);

    if (failures.length) {
      console.log(`\n${failures.length} row(s) skipped:`);
      for (const f of failures.slice(0, 25)) console.log(`  · ${f}`);
      if (failures.length > 25) console.log(`  … and ${failures.length - 25} more`);
    }

    if (DRY) {
      await db.query("ROLLBACK");
      console.log("\ndry run — rolled back. Nothing was kept, but every constraint above was real.");
    } else {
      await db.query("COMMIT");
      console.log("\ncommitted.");
    }
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  }

  await db.end();
}

main().catch(e => { console.error(e); process.exit(1); });
