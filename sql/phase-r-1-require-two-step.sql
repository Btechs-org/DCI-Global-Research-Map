-- Phase R-1: staff accounts need two-step sign-in.
--
-- Until now the database only asked "is this account an admin?". From here it
-- also asks "did this session enter a code from an authenticator app?".
--
-- Who it applies to, decided by public.two_step_required():
--   * any staff account (owner, admin, editor, viewer) that has set up an
--     authenticator: from the moment this file is applied;
--   * every staff account: from 15 January 2027, midnight US Eastern.
-- Members and visitors are never affected.
--
-- How it is enforced: is_admin(), is_owner() and is_staff() are the three
-- functions every access rule and every admin function asks. Each now also
-- requires public.second_step_ok(), so one change covers all of them. Supabase
-- marks a session that passed the second step with "aal2" in its token.
--
-- A staff session without a code is treated as an ordinary member. The website
-- then shows the code prompt, or the setup screen if no authenticator exists.
--
-- To change the date: re-run the first CREATE with a different timestamp.
-- To reverse: re-run the three is_* functions without the CASE (each is a plain
--   SELECT EXISTS (...) on public.profiles), then
--   DROP FUNCTION public.second_step_ok(); DROP FUNCTION public.two_step_required();

CREATE OR REPLACE FUNCTION public.two_step_required()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $fn$
  SELECT EXISTS (SELECT 1 FROM public.profiles p
                  WHERE p.id = (SELECT auth.uid())
                    AND p.role IN ('owner','admin','editor','viewer')
                    AND p.is_active)
     AND ( now() >= timestamptz '2027-01-15 00:00:00-05'
           OR EXISTS (SELECT 1 FROM auth.mfa_factors f
                       WHERE f.user_id = (SELECT auth.uid()) AND f.status = 'verified') );
$fn$;

CREATE OR REPLACE FUNCTION public.second_step_ok()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $fn$
  SELECT NOT public.two_step_required()
      OR COALESCE((SELECT auth.jwt() ->> 'aal'), '') = 'aal2';
$fn$;

-- The website asks two_step_required() for the signed-in account. Nobody calls
-- second_step_ok() directly: the three functions below run as their owner.
REVOKE EXECUTE ON FUNCTION public.two_step_required() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.two_step_required() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.second_step_ok() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.profiles
                            WHERE id = auth.uid() AND role IN ('owner','admin') AND is_active)
              THEN public.second_step_ok() ELSE false END;
$fn$;

CREATE OR REPLACE FUNCTION public.is_owner()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.profiles
                            WHERE id = auth.uid() AND role = 'owner' AND is_active)
              THEN public.second_step_ok() ELSE false END;
$fn$;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.profiles
                            WHERE id = auth.uid()
                              AND role IN ('owner','admin','editor','viewer')
                              AND is_active)
              THEN public.second_step_ok() ELSE false END;
$fn$;

-- Check: three rows, each showing true.
SELECT p.proname, p.prosrc LIKE '%second_step_ok%' AS asks_for_second_step
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname IN ('is_admin', 'is_owner', 'is_staff')
 ORDER BY 1;
