-- Phase Q-2: housekeeping the Supabase security advisor asks for.
--
-- 1. Gives 14 functions a fixed search_path, so they always resolve names in
--    the public schema whoever calls them.
-- 2. Removes table permissions that visitors and signed-in users hold by
--    default and never use: TRUNCATE, TRIGGER and REFERENCES for both, and
--    INSERT, UPDATE and DELETE for visitors (no policy lets a visitor write).
--
-- Nothing the site does changes. Reads, searches, sign-in, submissions and the
-- admin screens use other permissions, which are left as they are.
--
-- Note: Supabase grants these permissions again on any table created later,
-- so re-run part 2 after adding tables.
--
-- To reverse part 1, for each function:  ALTER FUNCTION public.<name>(<args>) RESET search_path;
-- To reverse part 2:
--   GRANT TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public TO anon, authenticated;
--   GRANT INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon;

BEGIN;

ALTER FUNCTION public.contributor_facets()                 SET search_path = public, pg_temp;
ALTER FUNCTION public.immutable_unaccent(text)             SET search_path = public, pg_temp;
ALTER FUNCTION public.is_recently_added(timestamptz)       SET search_path = public, pg_temp;
ALTER FUNCTION public.place_descendants(text)              SET search_path = public, pg_temp;
ALTER FUNCTION public.place_ids_for(text)                  SET search_path = public, pg_temp;
ALTER FUNCTION public.request_ip()                         SET search_path = public, pg_temp;
ALTER FUNCTION public.search_contributors(text, text, text, text, text[], text[], text[])
                                                           SET search_path = public, pg_temp;
ALTER FUNCTION public.search_topics(text, integer)         SET search_path = public, pg_temp;
ALTER FUNCTION public.set_alias_slug()                     SET search_path = public, pg_temp;
ALTER FUNCTION public.set_place_slug()                     SET search_path = public, pg_temp;
ALTER FUNCTION public.set_topic_slug()                     SET search_path = public, pg_temp;
ALTER FUNCTION public.slugify(text)                        SET search_path = public, pg_temp;
ALTER FUNCTION public.title_from_url(text)                 SET search_path = public, pg_temp;
ALTER FUNCTION public.update_updated_at_column()           SET search_path = public, pg_temp;

REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public FROM anon;

COMMIT;

-- Check: all three numbers should be 0.
SELECT
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proconfig IS NULL
      AND p.proname IN ('contributor_facets','immutable_unaccent','is_recently_added','place_descendants',
                        'place_ids_for','request_ip','search_contributors','search_topics','set_alias_slug',
                        'set_place_slug','set_topic_slug','slugify','title_from_url','update_updated_at_column'))
    AS functions_without_fixed_path,
  (SELECT count(*) FROM information_schema.role_table_grants
    WHERE grantee = 'anon' AND table_schema = 'public'
      AND privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES','INSERT','UPDATE','DELETE'))
    AS visitor_write_grants,
  (SELECT count(*) FROM information_schema.role_table_grants
    WHERE grantee = 'authenticated' AND table_schema = 'public'
      AND privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES'))
    AS signed_in_unused_grants;
