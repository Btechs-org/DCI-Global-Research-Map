/**
 * Verify the contributor workflow end to end. Writes nothing.
 *
 *   npm run verify:flow
 *
 * Two clients: the anon client checks what a stranger holding the public key
 * can reach, and the direct connection checks that the functions, triggers,
 * columns and constraints exist.
 */
import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });

import { createClient } from "@supabase/supabase-js";
import { newClient } from "./lib/db";

const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "";
const anonKey =
  process.env.VITE_SUPABASE_ANON_KEY ??
  process.env.SUPABASE_ANON_KEY ??
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  "";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else    { failed++; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
}

async function main() {
  if (!url || !anonKey) {
    console.error("Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (or the SUPABASE_ equivalents).");
    process.exit(1);
  }

  const anon = createClient(url, anonKey, { auth: { persistSession: false } });
  const db = newClient();
  await db.connect();

  console.log("\nPublic access — must still work for everyone\n");

  for (const table of ["entities", "researchers", "places", "works"]) {
    const { error } = await anon.from(table).select("*").limit(1);
    check(`anon can read ${table}`, !error, error?.message);
  }
  {
    const { error } = await anon.from("activity_public").select("*").limit(1);
    check("anon can read activity_public", !error, error?.message);
  }

  console.log("\nClosed to the public — a refusal here is the point\n");

  {
    // Shaped the way the old anonymous policy allowed, so a pass would mean the
    // gate is open, not that the row is malformed.
    const { error } = await anon.from("submissions").insert({
      submission_type: "entity",
      name: "RLS probe — should never be inserted",
      status: "pending",
    });
    check("anon CANNOT insert a submission", !!error, error ? "" : "the insert succeeded");
  }

  for (const table of ["notification_outbox", "notification_delivery_attempts", "saved_items", "profiles"]) {
    const { data, error } = await anon.from(table).select("*").limit(1);
    check(`anon CANNOT read ${table}`, !!error || (data ?? []).length === 0,
          error ? "" : "rows came back");
  }

  console.log("\nSchema and functions\n");

  const one = async (sql: string, args: any[] = []) => (await db.query(sql, args)).rows[0] as any;

  {
    const r = await one(`select pg_get_constraintdef(oid) as def from pg_constraint
                          where conrelid='public.submissions'::regclass
                            and conname='submissions_submission_type_check'`);
    check("submission_type allows 'work'", !!r && String(r.def).includes("'work'"), r?.def);
  }

  for (const fn of ["can_submit", "publish_work_submission", "enqueue_notification", "public_display_name"]) {
    const r = await one(`select 1 as ok from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                          where n.nspname='public' and p.proname=$1`, [fn]);
    check(`${fn}() exists`, !!r);
  }

  {
    const r = await one(`select pg_get_functiondef(p.oid) as def from pg_proc p
                          join pg_namespace n on n.oid=p.pronamespace
                         where n.nspname='public' and p.proname='can_submit'`);
    check("can_submit() has no 24-hour wait",
          !!r && !String(r.def).includes("24 hours"),
          "it still carries the can_participate() delay");
  }

  {
    const r = await one(`select pg_get_functiondef(p.oid) as def from pg_proc p
                          join pg_namespace n on n.oid=p.pronamespace
                         where n.nspname='public' and p.proname='publish_submission'`);
    const def = String(r?.def ?? "");
    check("publish_submission refuses a work", def.includes("publish_work_submission"),
          "a work sent to it would be published as a researcher");
    check("publish_submission still handles entities", def.includes("INSERT INTO public.entities"));
    check("publish_submission still handles researchers", def.includes("INSERT INTO public.researchers"));
  }

  {
    const r = await one(`select pg_get_functiondef(p.oid) as def from pg_proc p
                          join pg_namespace n on n.oid=p.pronamespace
                         where n.nspname='public' and p.proname='guard_profile_self_edit'`);
    check("BADGE-GUARD: members cannot set their own affiliation badge",
          String(r?.def ?? "").includes("verified_entity_id"),
          "apply sql/phase-k-13-badge-guard.sql");
  }

  {
    const r = await one(`select pg_get_functiondef(p.oid) as def from pg_proc p
                          join pg_namespace n on n.oid=p.pronamespace
                         where n.nspname='public' and p.proname='handle_email_confirmed'`);
    const def = String(r?.def ?? "");
    check("new verified accounts enqueue a notification", def.includes("account_verified"));
    check("...only on the NULL to NOT NULL transition",
          def.includes("OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL"),
          "a returning login could trigger a registration alert");
  }

  for (const tg of ["notify_submission_created", "notify_submission_reviewed"]) {
    const r = await one(`select 1 as ok from pg_trigger
                          where tgrelid='public.submissions'::regclass and tgname=$1 and not tgisinternal`, [tg]);
    check(`trigger ${tg} is attached`, !!r);
  }

  {
    const r = await one(`select count(*)::int as n from information_schema.columns
                          where table_schema='public' and table_name='submissions'
                            and column_name in ('terms_accepted_at','work_doi','work_author_ids',
                                                'work_author_names','published_work_id')`);
    check("submission columns for terms and works exist", r?.n === 5, `found ${r?.n} of 5`);
  }

  {
    const n = await one(`select count(*)::int as n from pg_policies
                          where schemaname='public' and tablename='submissions'`);
    const anyOpen = await one(`select 1 as ok from pg_policies
                                where schemaname='public' and tablename='submissions'
                                  and 'anon' = any(roles)`);
    check("no submissions policy is open to anon", !anyOpen, "an anon policy is still present");
    check("submissions has its three policies", n?.n === 3, `found ${n?.n}`);
  }

  await db.end();

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
