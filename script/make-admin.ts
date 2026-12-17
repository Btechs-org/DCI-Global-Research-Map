/**
 * Promote an existing Supabase Auth user to admin.
 *
 *   npx tsx script/make-admin.ts you@example.com
 *
 * The user must already exist in Authentication -> Users. This only sets the
 * role on their profiles row.
 */
import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });
import pg from "pg";

const email = process.argv.slice(2).find(a => a.includes("@"));
if (!email) { console.error("Usage: npx tsx script/make-admin.ts you@example.com"); process.exit(1); }

const url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
if (!url) { console.error("✗ POSTGRES_URL_NON_POOLING missing from .env.local"); process.exit(1); }
const client = new pg.Client({ connectionString: url.split("?")[0], ssl: { rejectUnauthorized: false } });

(async () => {
  await client.connect();

  const au = await client.query(
    `select id, email, email_confirmed_at from auth.users where lower(email) = lower($1)`, [email]);
  if (!au.rowCount) {
    console.error(`✗ No auth user found for ${email}`);
    const all = await client.query(`select email from auth.users order by created_at`);
    console.error(all.rowCount ? `  Existing users: ${all.rows.map(r => r.email).join(", ")}`
                               : "  There are no users yet — create one in Authentication -> Users first.");
    await client.end(); process.exit(1);
  }
  const user = au.rows[0];
  if (!user.email_confirmed_at) {
    console.warn(`⚠  ${email} is not confirmed. Login will fail until you tick "Auto Confirm User"`);
    console.warn(`   or confirm via the dashboard.\n`);
  }

  // The signup trigger normally creates this; insert defensively for users that
  // predate the trigger.
  await client.query(
    `insert into public.profiles (id, email, role, is_active)
     values ($1, $2, 'admin', true)
     on conflict (id) do update set role = 'admin', is_active = true`,
    [user.id, user.email]);

  const check = await client.query(
    `select p.email, p.role, p.is_active, p.id from public.profiles p where p.id = $1`, [user.id]);
  console.log("✓ Promoted to admin:\n");
  console.table(check.rows);

  const admins = await client.query(
    `select email, role, is_active from public.profiles where role = 'admin' order by email`);
  console.log(`Admins in this project (${admins.rowCount}):`);
  for (const a of admins.rows) console.log(`  - ${a.email}${a.is_active ? "" : "  [INACTIVE]"}`);

  await client.end();
})().catch(e => { console.error("\nFAILED:", e.message); process.exit(1); });
