/**
 * Why does the browser see 0 rows? Reproduces the browser's query path with the
 * anon key, then inspects the grants and policies that govern it. Read-only.
 *
 *   npx tsx script/diagnose-anon-access.ts
 */
import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const URL = process.env.SUPABASE_URL!;
const ANON = process.env.SUPABASE_ANON_KEY!;
const PUBLISHABLE = process.env.SUPABASE_PUBLISHABLE_KEY;

const rule = (t: string) => console.log("\n" + "=".repeat(66) + "\n" + t + "\n" + "=".repeat(66));

async function tryKey(label: string, key: string) {
  console.log(`\n▸ ${label}`);
  const c = createClient(URL, key, { auth: { persistSession: false } });
  for (const table of ["entities", "researchers"]) {
    const { data, error } = await c.from(table).select("*", { count: "exact" }).limit(3);
    if (error) {
      console.log(`   ${table.padEnd(12)} ✗ ${error.code || "?"} — ${error.message}`);
      if (error.hint) console.log(`   ${" ".repeat(12)}   hint: ${error.hint}`);
    } else {
      console.log(`   ${table.padEnd(12)} ✓ ${data?.length ?? 0} row(s) returned`);
    }
  }
}

async function main() {
  rule("1. THE BROWSER'S PATH — anon key over PostgREST");
  console.log(`   project: ${URL}`);
  await tryKey("legacy anon JWT (SUPABASE_ANON_KEY)", ANON);
  if (PUBLISHABLE) await tryKey("new publishable key (SUPABASE_PUBLISHABLE_KEY)", PUBLISHABLE);

  rule("2. DATABASE SIDE — grants and policies");
  const url = (process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL)!;
  const client = new pg.Client({ connectionString: url.split("?")[0], ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log("\n   Table-level privileges (RLS cannot grant what SQL never granted):");
  const g = await client.query(`
    select c.relname as tbl, r.rolname as role,
           has_table_privilege(r.rolname, c.oid, 'SELECT') as can_select
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join (select rolname from pg_roles where rolname in ('anon','authenticated','service_role')) r
    where n.nspname='public' and c.relkind='r' and c.relname in ('entities','researchers','profiles')
    order by c.relname, r.rolname;`);
  for (const row of g.rows) {
    console.log(`     ${row.tbl.padEnd(13)} ${row.role.padEnd(15)} SELECT: ${row.can_select ? "✓ granted" : "✗ NOT GRANTED"}`);
  }

  console.log("\n   Row counts as seen by the database owner:");
  for (const t of ["entities", "researchers", "profiles"]) {
    const r = await client.query(`select count(*)::int n from public.${t}`);
    console.log(`     ${t.padEnd(13)} ${r.rows[0].n}`);
  }

  console.log("\n   SELECT policies:");
  const p = await client.query(`
    select tablename, policyname, roles::text, qual
    from pg_policies where schemaname='public' and cmd='SELECT' order by tablename;`);
  for (const row of p.rows) {
    console.log(`     ${row.tablename.padEnd(13)} "${row.policyname}" roles=${row.roles} using=${row.qual}`);
  }

  await client.end();

  rule("VERDICT");
  console.log(`  If section 1 shows "Invalid API key"  → legacy JWT keys are disabled on this
    project; the app must use SUPABASE_PUBLISHABLE_KEY instead.

  If section 1 returns 0 rows with no error, and section 2 shows
    "✗ NOT GRANTED" for anon → the tables lack a GRANT SELECT to anon.
    RLS was never the problem. Fix:
       GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon, authenticated;
`);
}

main().catch(e => { console.error("\nFAILED:", e.message); process.exit(1); });
