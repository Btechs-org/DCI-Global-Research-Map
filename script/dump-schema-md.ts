/**
 * Regenerate docs/schema-current.md from the live database. Read-only.
 *
 *   npm run db:schema-md
 */
import { config } from "dotenv";
import { resolve } from "path";
import { writeFileSync, mkdirSync } from "fs";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });
import pg from "pg";

const url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
if (!url) { console.error("✗ POSTGRES_URL_NON_POOLING missing"); process.exit(1); }
const client = new pg.Client({ connectionString: url.split("?")[0], ssl: { rejectUnauthorized: false } });

(async () => {
  await client.connect();
  const out: string[] = [
    "# Current database schema",
    "",
    "Generated from the live database by `npm run db:schema-md`. Do not edit by hand.",
    "",
  ];

  const tables = await client.query(`
    select c.relname as t, c.relrowsecurity as rls
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
     where n.nspname='public' and c.relkind='r' order by c.relname`);

  for (const { t, rls } of tables.rows) {
    const count = await client.query(`select count(*)::int n from public.${JSON.stringify(t)}`);
    out.push(`## \`${t}\``, "", `Rows: **${count.rows[0].n}** · RLS: **${rls ? "on" : "off"}**`, "");
    out.push("| Column | Type | Null | Default |", "|---|---|---|---|");
    const cols = await client.query(`
      select column_name, data_type, is_nullable, column_default
        from information_schema.columns
       where table_schema='public' and table_name=$1 order by ordinal_position`, [t]);
    for (const c of cols.rows) {
      out.push(`| \`${c.column_name}\` | ${c.data_type} | ${c.is_nullable === "NO" ? "no" : "yes"} | ${c.column_default ? `\`${String(c.column_default).slice(0,40)}\`` : "—"} |`);
    }
    out.push("");

    const idx = await client.query(`select indexname, indexdef from pg_indexes where schemaname='public' and tablename=$1`, [t]);
    if (idx.rowCount) {
      out.push("Indexes: " + idx.rows.map(i => `\`${i.indexname}\``).join(", "), "");
    }
    const pol = await client.query(`select policyname, cmd, roles::text, qual from pg_policies where schemaname='public' and tablename=$1`, [t]);
    if (pol.rowCount) {
      out.push("Policies:", "");
      for (const p of pol.rows) out.push(`- **${p.policyname}** \`${p.cmd}\` → ${p.roles} · \`${p.qual ?? "—"}\``);
      out.push("");
    }
  }

  const fns = await client.query(`
    select p.proname, pg_get_function_identity_arguments(p.oid) as args
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
     where n.nspname='public' order by p.proname`);
  out.push("## Functions", "");
  for (const f of fns.rows) out.push(`- \`${f.proname}(${f.args})\``);
  out.push("");

  mkdirSync(resolve(process.cwd(), "docs"), { recursive: true });
  const file = resolve(process.cwd(), "docs/schema-current.md");
  writeFileSync(file, out.join("\n"), "utf8");
  console.log(`Wrote ${file}`);
  await client.end();
})().catch(e => { console.error("FAILED:", e.message); process.exit(1); });
