/**
 * Proves the public Supabase client refuses a privileged key. Constructs
 * clients only: no queries, no writes.
 *
 *   npx tsx script/verify-key-guard.ts
 */
import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });

const URL = process.env.SUPABASE_URL!;
const ANON = process.env.SUPABASE_ANON_KEY!;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const PUBLIC_VARS = ["SUPABASE_ANON_KEY","SUPABASE_KEY","NEXT_PUBLIC_SUPABASE_ANON_KEY","NEXT_PUBLIC_SUPABASE_ANON"];

let pass = 0, fail = 0;

async function scenario(name: string, env: Record<string, string>, expect: "throw" | "ok") {
  for (const k of [...PUBLIC_VARS, "SUPABASE_URL"]) delete process.env[k];
  Object.assign(process.env, env);
  const mod = await import(`../server/supabase.js?bust=${Date.now()}${Math.random()}`);
  try {
    mod.getSupabasePublic();
    if (expect === "ok") { console.log(`  ✓ ${name}\n      → allowed, as expected`); pass++; }
    else { console.log(`  ✗ ${name}\n      → ALLOWED but should have been refused`); fail++; }
  } catch (e: any) {
    const msg = e.message.replace(/\s+/g, " ").slice(0, 150);
    if (expect === "throw") { console.log(`  ✓ ${name}\n      → refused: ${msg}`); pass++; }
    else { console.log(`  ✗ ${name}\n      → unexpectedly refused: ${msg}`); fail++; }
  }
  console.log();
}

console.log("\nVerifying the public client's key guard (H-001)\n" + "=".repeat(60) + "\n");

await scenario("service-role key pasted into SUPABASE_ANON_KEY",
  { SUPABASE_URL: URL, SUPABASE_ANON_KEY: SERVICE }, "throw");

await scenario("service-role key pasted into NEXT_PUBLIC_SUPABASE_ANON_KEY",
  { SUPABASE_URL: URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: SERVICE }, "throw");

await scenario("no key configured at all",
  { SUPABASE_URL: URL }, "throw");

await scenario("correct anon key",
  { SUPABASE_URL: URL, SUPABASE_ANON_KEY: ANON }, "ok");

console.log("=".repeat(60));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
