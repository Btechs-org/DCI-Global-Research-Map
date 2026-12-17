-- ===================================================================
-- Table-level privileges for the public read model.
--
-- RLS decides WHICH ROWS a role may see. It cannot grant access to a
-- table the role has no privilege on at all — Postgres checks GRANTs
-- first, then applies policies. Tables created outside the Supabase SQL
-- editor can miss the default grants, which presents as "0 rows, no
-- error": the policy says yes, the grant says no.
--
-- Deliberately NOT using "ALL TABLES IN SCHEMA public" — that would
-- include `profiles`, which anon must never touch.
-- ===================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- Public catalogue: readable by everyone, logged in or not.
GRANT SELECT ON public.entities    TO anon, authenticated;
GRANT SELECT ON public.researchers TO anon, authenticated;

-- Writes stay with admins. The "Admin write" RLS policies gate these to
-- is_admin(); the grant only makes the attempt possible for a signed-in
-- user, and the policy is what actually decides.
GRANT INSERT, UPDATE, DELETE ON public.entities    TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.researchers TO authenticated;

-- profiles: signed-in users only. anon gets NOTHING, not even SELECT,
-- so roles cannot be enumerated without a session.
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
REVOKE ALL ON public.profiles FROM anon;

-- Future tables (e.g. entity_submissions) inherit sane defaults instead
-- of repeating this debugging session.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT ON TABLES TO anon, authenticated;

-- Sequences, for any table that later uses one.
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

-- Make PostgREST notice immediately rather than after its cache expires.
NOTIFY pgrst, 'reload schema';

-- Verification: every row below should read "true".
SELECT
  c.relname                                            AS table_name,
  r.rolname                                            AS role,
  has_table_privilege(r.rolname, c.oid, 'SELECT')      AS can_select
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')) r
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
  AND c.relname IN ('entities','researchers')
ORDER BY c.relname, r.rolname;
