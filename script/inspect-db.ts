/**
 * Read-only inspection of the Supabase Postgres database: catalog queries and
 * row counts.
 *
 *   npx tsx script/inspect-db.ts
 */
import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });

import pg from "pg";

const url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
if (!url) {
  console.error("Missing POSTGRES_URL_NON_POOLING in .env.local");
  process.exit(1);
}

// Strip query params: pg re-reads sslmode= from the connection string and
// overrides the ssl object, which breaks against Supabase's cert chain.
const cleanUrl = url.split("?")[0];
const client = new pg.Client({ connectionString: cleanUrl, ssl: { rejectUnauthorized: false } });

const line = (s = "") => console.log(s);
const rule = (t: string) => { line(); line("=".repeat(70)); line(t); line("=".repeat(70)); };

async function main() {
  await client.connect();

  const v = await client.query("select current_database() db, current_user usr, version() ver");
  rule("CONNECTION");
  line(`database : ${v.rows[0].db}`);
  line(`user     : ${v.rows[0].usr}`);
  line(`version  : ${String(v.rows[0].ver).split(",")[0]}`);

  rule("TABLES IN public SCHEMA");
  const tables = await client.query(`
    select c.relname as table,
           c.relrowsecurity as rls_enabled,
           c.relforcerowsecurity as rls_forced
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
    order by c.relname;
  `);
  if (tables.rowCount === 0) {
    line("(none — this database has no public tables yet)");
  }
  for (const t of tables.rows) {
    let count = "?";
    try {
      const r = await client.query(`select count(*)::int as n from public.${JSON.stringify(t.table).replace(/"/g, '"')}`);
      count = String(r.rows[0].n);
    } catch (e: any) { count = `err: ${e.message}`; }
    line(`\n▸ ${t.table}   rows=${count}   RLS=${t.rls_enabled ? "ON" : "OFF"}${t.rls_forced ? " (forced)" : ""}`);
    const cols = await client.query(
      `select column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_schema='public' and table_name=$1
        order by ordinal_position`, [t.table]);
    for (const c of cols.rows) {
      const def = c.column_default ? ` default ${String(c.column_default).slice(0, 40)}` : "";
      line(`    - ${c.column_name.padEnd(24)} ${c.data_type}${c.is_nullable === "NO" ? " NOT NULL" : ""}${def}`);
    }
  }

  rule("RLS POLICIES (public schema)");
  const pol = await client.query(`
    select tablename, policyname, cmd, roles::text, qual, with_check
    from pg_policies where schemaname='public'
    order by tablename, policyname;
  `);
  if (pol.rowCount === 0) line("(no policies defined)");
  for (const p of pol.rows) {
    line(`▸ ${p.tablename} :: "${p.policyname}"  [${p.cmd}]  roles=${p.roles}`);
    if (p.qual) line(`    USING      ${p.qual}`);
    if (p.with_check) line(`    WITH CHECK ${p.with_check}`);
  }

  rule("AUTH USERS");
  try {
    const u = await client.query(`select email, created_at, last_sign_in_at, role from auth.users order by created_at limit 25`);
    line(`count: ${u.rowCount}`);
    for (const r of u.rows) line(`  - ${r.email}  role=${r.role}  created=${r.created_at?.toISOString?.().slice(0,10)}  last_login=${r.last_sign_in_at ? r.last_sign_in_at.toISOString().slice(0,10) : "never"}`);
  } catch (e: any) { line(`(could not read auth.users: ${e.message})`); }

  rule("FUNCTIONS & TRIGGERS (public)");
  const fn = await client.query(`
    select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' order by p.proname;`);
  line("functions: " + (fn.rows.map(r => r.proname).join(", ") || "(none)"));
  const tg = await client.query(`
    select tgname, c.relname as tbl from pg_trigger t
    join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and not t.tgisinternal order by c.relname;`);
  line("triggers : " + (tg.rows.map(r => `${r.tgname} on ${r.tbl}`).join(", ") || "(none)"));

  rule("EXTENSIONS");
  const ext = await client.query(`select extname from pg_extension order by extname`);
  line(ext.rows.map(r => r.extname).join(", "));

  line();
  await client.end();
}

main().catch(async (e) => {
  console.error("\nFAILED:", e.message);
  try { await client.end(); } catch {}
  process.exit(1);
});
