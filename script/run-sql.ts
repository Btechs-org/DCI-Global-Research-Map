/**
 * Execute a .sql file against the Supabase Postgres database.
 *
 *   npm run db:sql -- fix-researchers-columns.sql
 *   npx tsx script/run-sql.ts fix-researchers-columns.sql
 */
import { config } from "dotenv";
import { resolve } from "path";
import { readFileSync } from "fs";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });
import pg from "pg";

// Accept any path, not just *.sql, so `-` and /dev/stdin work for one-offs.
const file = process.argv.slice(2).find(a => !a.startsWith("-")) ?? "-";
const fromStdin = file === "-" || file === "/dev/stdin";

const path = fromStdin ? "/dev/stdin" : resolve(process.cwd(), file);
const sql = readFileSync(fromStdin ? 0 : path, "utf8");
if (!sql.trim()) { console.error("Usage: npx tsx script/run-sql.ts <file.sql>   (or pipe SQL on stdin)"); process.exit(1); }
const url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
if (!url) { console.error("✗ POSTGRES_URL_NON_POOLING missing from .env.local"); process.exit(1); }

const client = new pg.Client({ connectionString: url.split("?")[0], ssl: { rejectUnauthorized: false } });

(async () => {
  await client.connect();
  console.log(`Executing ${fromStdin ? "stdin" : file} (${sql.split("\n").length} lines)…\n`);
  try {
    const res = await client.query(sql);
    const results = Array.isArray(res) ? res : [res];
    for (const r of results) {
      if (r.command) console.log(`  ${r.command}${r.rowCount != null ? ` — ${r.rowCount} row(s)` : ""}`);
      if (r.rows?.length) console.table(r.rows.slice(0, 20));
    }
    console.log("\n✓ Done.");
  } catch (e: any) {
    console.error(`\n✗ FAILED: ${e.message}`);
    if (e.position) console.error(`  at character ${e.position}`);
    if (e.hint) console.error(`  hint: ${e.hint}`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
})();
