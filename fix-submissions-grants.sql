-- ===================================================================
-- Corrects an over-broad default privilege.
--
-- fix-public-read-grants.sql set ALTER DEFAULT PRIVILEGES ... GRANT SELECT
-- TO anon, which silently applied to every table created afterwards —
-- including `submissions`, whose whole purpose is to be unreadable by the
-- public. RLS was still denying the reads, but that left a single control
-- where there should be two.
--
-- Defaults are removed entirely; read access is granted per table instead.
-- ===================================================================

REVOKE SELECT ON public.submissions FROM anon;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM authenticated;

-- Existing explicit grants are unaffected by the above; restate them so this
-- file is a complete description of intended access.
GRANT SELECT ON public.entities    TO anon, authenticated;
GRANT SELECT ON public.researchers TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

SELECT c.relname AS table_name, r.rolname AS role,
       has_table_privilege(r.rolname, c.oid, 'SELECT') AS can_select,
       has_table_privilege(r.rolname, c.oid, 'INSERT') AS can_insert
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')) r
WHERE n.nspname='public' AND c.relname IN ('submissions','entities','researchers','profiles')
ORDER BY c.relname, r.rolname;
