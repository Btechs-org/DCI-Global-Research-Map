/**
 * Generate bootstrap.sql for the new, empty Supabase project.
 *
 *   npm run db:bootstrap                            write bootstrap.sql
 *   npx tsx script/generate-bootstrap.ts --apply    write and execute it
 *
 * The schema is the DDL below, cross-checked against live rows in the old
 * project. A column present in the live data but not in the DDL is reported as
 * drift and added with an inferred type. Data is not copied: run `npm run
 * db:backfill` afterwards.
 */
import { config } from "dotenv";
import { resolve } from "path";
import { writeFileSync } from "fs";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });

const APPLY = process.argv.includes("--apply");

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

/** Authoritative DDL, mirroring supabase-schema.sql. */
const KNOWN: Record<string, { cols: Record<string, string>; indexes: string[] }> = {
  entities: {
    cols: {
      id: "TEXT PRIMARY KEY",
      name: "TEXT NOT NULL",
      category: "TEXT NOT NULL",
      country: "TEXT NOT NULL",
      latitude: "DOUBLE PRECISION NOT NULL",
      longitude: "DOUBLE PRECISION NOT NULL",
      description: "TEXT NOT NULL",
      logo: "TEXT",
      tags: "JSONB DEFAULT '[]'::jsonb",
      source_links: "JSONB DEFAULT '[]'::jsonb",
      type: "TEXT NOT NULL",
      headquarters: "TEXT",
      founded: "INTEGER",
      employees: "TEXT",
      risk_level: "TEXT",
      created_at: "TIMESTAMPTZ DEFAULT NOW()",
      updated_at: "TIMESTAMPTZ DEFAULT NOW()",
    },
    indexes: ["category", "country", "risk_level", "type"],
  },
  researchers: {
    cols: {
      id: "UUID PRIMARY KEY DEFAULT gen_random_uuid()",
      name: "TEXT NOT NULL",
      current_affiliation: "TEXT",
      role: "TEXT",
      research_focus: "TEXT",
      notable_papers: "JSONB DEFAULT '[]'::jsonb",
      source_links: "JSONB DEFAULT '[]'::jsonb",
      country: "TEXT",
      created_at: "TIMESTAMPTZ DEFAULT NOW()",
      updated_at: "TIMESTAMPTZ DEFAULT NOW()",
      // Columns added in the old project's dashboard, absent from
      // supabase-schema.sql. entity_id must be TEXT: it references entities.id,
      // which is TEXT.
      entity_id: "TEXT",
      city: "TEXT",
      latitude: "DOUBLE PRECISION",
      longitude: "DOUBLE PRECISION",
    },
    indexes: ["current_affiliation", "country", "entity_id"],
  },
};

const ISO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function inferType(values: any[]): string {
  const v = values.find(x => x !== null && x !== undefined);
  if (v === undefined) return "TEXT";
  if (typeof v === "boolean") return "BOOLEAN";
  if (typeof v === "number") return Number.isInteger(v) ? "INTEGER" : "DOUBLE PRECISION";
  if (typeof v === "object") return "JSONB";
  if (typeof v === "string") {
    if (ISO.test(v)) return "TIMESTAMPTZ";
    if (UUID.test(v)) return "UUID";
  }
  return "TEXT";
}

async function fetchRows(table: string, limit = 200): Promise<any[]> {
  const res = await fetch(`${OLD_URL}/rest/v1/${table}?select=*&limit=${limit}`, {
    headers: { apikey: OLD_KEY, Authorization: `Bearer ${OLD_KEY}` },
  });
  if (!res.ok) throw new Error(`${table}: HTTP ${res.status} — ${(await res.text()).slice(0, 160)}`);
  return res.json();
}

async function main() {
  console.log(`Cross-checking schema against live data in: ${OLD_URL}\n`);

  const out: string[] = [];
  out.push("-- ===================================================================");
  out.push("-- Bootstrap schema — DCI Global Research Map");
  out.push("-- Verified against live rows in the previous Supabase project.");
  out.push("-- Idempotent: every statement is IF NOT EXISTS / OR REPLACE guarded.");
  out.push("-- ===================================================================\n");

  out.push("CREATE OR REPLACE FUNCTION public.update_updated_at_column()");
  out.push("RETURNS TRIGGER AS $$");
  out.push("BEGIN NEW.updated_at = NOW(); RETURN NEW; END;");
  out.push("$$ LANGUAGE plpgsql;\n");

  out.push("-- ===================================================================");
  out.push("-- AUTH FOUNDATION");
  out.push("-- Replaces the old `members` table, which held plaintext passwords");
  out.push("-- readable by anyone with the public anon key. Identity now lives in");
  out.push("-- auth.users (bcrypt + JWT); this table carries only role data.");
  out.push("-- ===================================================================\n");
  out.push("CREATE TABLE IF NOT EXISTS public.profiles (");
  out.push("  id         UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,");
  out.push("  email      TEXT,");
  out.push("  full_name  TEXT,");
  out.push("  role       TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin','editor','viewer')),");
  out.push("  is_active  BOOLEAN NOT NULL DEFAULT TRUE,");
  out.push("  created_at TIMESTAMPTZ DEFAULT NOW(),");
  out.push("  updated_at TIMESTAMPTZ DEFAULT NOW()");
  out.push(");\n");
  out.push("DROP TRIGGER IF EXISTS update_profiles_updated_at ON public.profiles;");
  out.push("CREATE TRIGGER update_profiles_updated_at BEFORE UPDATE ON public.profiles");
  out.push("  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();\n");
  out.push("CREATE OR REPLACE FUNCTION public.handle_new_user()");
  out.push("RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$");
  out.push("BEGIN");
  out.push("  INSERT INTO public.profiles (id, email, full_name)");
  out.push("  VALUES (NEW.id, NEW.email, NEW.raw_user_meta_data->>'full_name')");
  out.push("  ON CONFLICT (id) DO NOTHING;");
  out.push("  RETURN NEW;");
  out.push("END; $$;\n");
  out.push("DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;");
  out.push("CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users");
  out.push("  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();\n");
  out.push("-- SECURITY DEFINER: reads profiles without re-triggering RLS (no recursion).");
  out.push("CREATE OR REPLACE FUNCTION public.is_admin()");
  out.push("RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$");
  out.push("  SELECT EXISTS (SELECT 1 FROM public.profiles");
  out.push("                  WHERE id = auth.uid() AND role = 'admin' AND is_active);");
  out.push("$$;\n");
  out.push("ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;");
  out.push('DROP POLICY IF EXISTS "Read own profile" ON public.profiles;');
  out.push('CREATE POLICY "Read own profile" ON public.profiles FOR SELECT TO authenticated');
  out.push("  USING (id = auth.uid() OR public.is_admin());");
  out.push('DROP POLICY IF EXISTS "Admins manage profiles" ON public.profiles;');
  out.push('CREATE POLICY "Admins manage profiles" ON public.profiles FOR ALL TO authenticated');
  out.push("  USING (public.is_admin()) WITH CHECK (public.is_admin());");
  out.push("-- No anon policy: roles are unreadable without a valid session.\n");

  for (const [table, spec] of Object.entries(KNOWN)) {
    let rows: any[] = [];
    try { rows = await fetchRows(table); }
    catch (e: any) { console.log(`  ⚠ ${table}: could not read live data (${e.message}) — using declared schema only`); }

    const liveCols = new Set<string>();
    for (const r of rows) Object.keys(r).forEach(k => liveCols.add(k));

    const declared = { ...spec.cols };
    const drift: string[] = [];
    for (const c of liveCols) {
      if (!(c in declared)) {
        const t = inferType(rows.map(r => r[c]));
        declared[c] = t;
        drift.push(`${c} ${t}`);
      }
    }
    const missingInLive = Object.keys(spec.cols).filter(c => rows.length && !liveCols.has(c));

    console.log(`  ✓ ${table}: ${rows.length} live row(s), ${Object.keys(declared).length} columns`);
    if (drift.length) console.log(`      + drift, added from live data: ${drift.join(", ")}`);
    if (missingInLive.length) console.log(`      ! declared but absent from live rows: ${missingInLive.join(", ")}`);

    out.push(`-- ---------- ${table} ----------`);
    if (drift.length) out.push(`-- schema drift detected and preserved: ${drift.join(", ")}`);
    out.push(`CREATE TABLE IF NOT EXISTS public.${table} (`);
    out.push(Object.entries(declared).map(([c, t]) => `  ${c} ${t}`).join(",\n"));
    out.push(");\n");
    out.push(`DROP TRIGGER IF EXISTS update_${table}_updated_at ON public.${table};`);
    out.push(`CREATE TRIGGER update_${table}_updated_at BEFORE UPDATE ON public.${table}`);
    out.push(`  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();`);
    for (const i of spec.indexes) {
      if (i in declared) out.push(`CREATE INDEX IF NOT EXISTS idx_${table}_${i} ON public.${table}(${i});`);
    }
    out.push("");
    out.push(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
    out.push(`DROP POLICY IF EXISTS "Public read ${table}" ON public.${table};`);
    out.push(`CREATE POLICY "Public read ${table}" ON public.${table} FOR SELECT USING (true);`);
    out.push(`DROP POLICY IF EXISTS "Admin write ${table}" ON public.${table};`);
    out.push(`CREATE POLICY "Admin write ${table}" ON public.${table} FOR ALL TO authenticated`);
    out.push(`  USING (public.is_admin()) WITH CHECK (public.is_admin());`);
    out.push("");
  }

  const file = resolve(process.cwd(), "bootstrap.sql");
  writeFileSync(file, out.join("\n"), "utf8");
  console.log(`\nWrote ${file}`);

  if (!APPLY) {
    console.log("\nNext: review it, then run");
    console.log("  npx tsx script/generate-bootstrap.ts --apply");
    return;
  }

  const dbUrl = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
  if (!dbUrl) { console.error("✗ POSTGRES_URL_NON_POOLING missing from .env.local"); process.exit(1); }
  const pg = (await import("pg")).default;
  const client = new pg.Client({ connectionString: dbUrl.split("?")[0], ssl: { rejectUnauthorized: false } });
  await client.connect();
  console.log("\nApplying to the new project…");
  await client.query(out.join("\n"));
  await client.end();
  console.log("✓ Schema applied. Now run: npm run db:backfill");
}

main().catch(e => { console.error("\nFAILED:", e.message); process.exit(1); });
