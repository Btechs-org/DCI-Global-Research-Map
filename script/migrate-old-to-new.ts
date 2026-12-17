/**
 * Backfill the new Supabase project from the old one.
 *
 *   ./node_modules/.bin/tsx script/migrate-old-to-new.ts           dry run, writes nothing
 *   ./node_modules/.bin/tsx script/migrate-old-to-new.ts --apply   apply the backfill
 *   ./node_modules/.bin/tsx script/migrate-old-to-new.ts --sql     also write a .sql file for the SQL editor
 *
 * The old project is read with its public anon key; the new one is written with
 * SUPABASE_SERVICE_ROLE_KEY. Rows are upserted on primary key, so re-running is
 * safe.
 */
import { config } from "dotenv";
import { resolve } from "path";
import { writeFileSync } from "fs";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });

const APPLY = process.argv.includes("--apply");
const EMIT_SQL = process.argv.includes("--sql");

// Required, with no default: once the old project is deleted, a hardcoded
// default turns "migrated nothing" into a silent success.
const OLD_URL = process.env.OLD_SUPABASE_URL;
if (!OLD_URL) {
  throw new Error("Set OLD_SUPABASE_URL to the project you are migrating from.");
}
const OLD_KEY: string = process.env.OLD_SUPABASE_ANON_KEY ?? "";
if (!OLD_KEY) {
  throw new Error("Set OLD_SUPABASE_ANON_KEY to the anon key of the project you are migrating from.");
}

const NEW_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const NEW_SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const NEW_ANON = process.env.SUPABASE_ANON_KEY || "";

if (!NEW_URL) { console.error("✗ SUPABASE_URL missing from .env.local"); process.exit(1); }
if (!NEW_SERVICE && APPLY) { console.error("✗ SUPABASE_SERVICE_ROLE_KEY required for --apply"); process.exit(1); }

// Tables to migrate, with their primary key column.
const TABLES: { name: string; pk: string }[] = [
  { name: "entities",    pk: "id" },
  { name: "researchers", pk: "id" },
  // members intentionally excluded: plaintext passwords, replaced by Supabase Auth.
];

type Row = Record<string, any>;

async function fetchAll(baseUrl: string, key: string, table: string): Promise<Row[] | { error: string }> {
  const out: Row[] = [];
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    const url = `${baseUrl}/rest/v1/${table}?select=*&limit=${PAGE}&offset=${offset}`;
    const res = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!res.ok) {
      const body = await res.text();
      return { error: `HTTP ${res.status} — ${body.slice(0, 200)}` };
    }
    const batch = (await res.json()) as Row[];
    out.push(...batch);
    if (batch.length < PAGE) break;
  }
  return out;
}

async function upsert(table: string, rows: Row[]): Promise<{ ok: boolean; error?: string }> {
  const CHUNK = 200;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const res = await fetch(`${NEW_URL}/rest/v1/${table}`, {
      method: "POST",
      headers: {
        apikey: NEW_SERVICE,
        Authorization: `Bearer ${NEW_SERVICE}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(slice),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status} — ${(await res.text()).slice(0, 300)}` };
    process.stdout.write(`    …upserted ${Math.min(i + CHUNK, rows.length)}/${rows.length}\r`);
  }
  return { ok: true };
}

function sqlLiteral(v: any): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "object") return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

function toSql(table: string, rows: Row[], pk: string): string {
  if (!rows.length) return `-- ${table}: nothing to backfill\n`;
  const cols = Object.keys(rows[0]);
  const lines = rows.map(r => `  (${cols.map(c => sqlLiteral(r[c])).join(", ")})`);
  return [
    `-- ${table}: ${rows.length} row(s)`,
    `INSERT INTO public.${table} (${cols.join(", ")}) VALUES`,
    lines.join(",\n"),
    `ON CONFLICT (${pk}) DO NOTHING;`,
    "",
  ].join("\n");
}

async function main() {
  console.log("=".repeat(72));
  console.log(APPLY ? "MIGRATION — APPLY MODE (will write)" : "MIGRATION — DRY RUN (no writes)");
  console.log("=".repeat(72));
  console.log(`  FROM (old) : ${OLD_URL}`);
  console.log(`  TO   (new) : ${NEW_URL}`);
  console.log(`  new key    : ${NEW_SERVICE ? "service_role (RLS bypassed)" : "anon only — read-only"}`);
  console.log();

  const sqlParts: string[] = ["-- Backfill generated from the old Supabase project\n"];
  let grandTotal = 0;
  let failed = 0;

  for (const { name, pk } of TABLES) {
    console.log(`▸ ${name}`);

    const oldRows = await fetchAll(OLD_URL, OLD_KEY, name);
    if ("error" in oldRows) {
      console.log(`    old : unreadable — ${oldRows.error}`);
      console.log(`          (table may not exist there, or RLS blocks anon reads)\n`);
      continue;
    }
    const newRows = await fetchAll(NEW_URL, NEW_SERVICE || NEW_ANON, name);
    if ("error" in newRows) {
      console.log(`    old : ${oldRows.length} row(s)`);
      console.log(`    new : unreadable — ${newRows.error}`);
      console.log(`          → table missing in the new project. Run bootstrap.sql there first.\n`);
      failed++;
      continue;
    }

    const haveIds = new Set(newRows.map(r => String(r[pk])));
    const missing = oldRows.filter(r => !haveIds.has(String(r[pk])));

    console.log(`    old : ${oldRows.length} row(s)`);
    console.log(`    new : ${newRows.length} row(s)`);
    console.log(`    gap : ${missing.length} row(s) present in old but absent from new`);

    if (missing.length) {
      const preview = missing.slice(0, 8).map(r => r.name || r.email || r[pk]);
      console.log(`    e.g.: ${preview.join(", ")}${missing.length > 8 ? ` … +${missing.length - 8} more` : ""}`);
      grandTotal += missing.length;
      if (EMIT_SQL) sqlParts.push(toSql(name, missing, pk));
      if (APPLY) {
        const r = await upsert(name, missing);
        console.log(r.ok ? `    ✓ backfilled ${missing.length} row(s)          ` : `    ✗ FAILED — ${r.error}`);
      }
    }
    console.log();
  }

  if (EMIT_SQL) {
    const out = resolve(process.cwd(), "backfill.sql");
    writeFileSync(out, sqlParts.join("\n"), "utf8");
    console.log(`SQL written to ${out} — paste into the Supabase SQL editor if you prefer.`);
  }

  console.log("=".repeat(72));
  if (failed) console.log(`⚠  ${failed} table(s) could not be compared — the new project is missing schema.\n   Run: npm run db:bootstrap   (generates bootstrap.sql), then apply it.`);
  else if (!grandTotal) console.log("Databases are in sync — nothing to backfill.");
  else if (APPLY) console.log(`Done. ${grandTotal} row(s) backfilled.`);
  else console.log(`${grandTotal} row(s) would be backfilled. Re-run with --apply to write.`);
  console.log("=".repeat(72));
  console.log("\nNOTE: auth.users cannot be copied without service-role access to the OLD");
  console.log("project. Admin logins must be recreated in the new project's Auth panel.");
}

main().catch(e => { console.error("\nFAILED:", e); process.exit(1); });
