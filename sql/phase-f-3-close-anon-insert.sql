-- ===================================================================
-- PHASE F.3 — Close the direct path into the submissions queue.
--
-- ⚠️  RUN THIS LAST, AND ONLY AFTER a real submission has gone through
--     the deployed form and landed in the review queue. Until this file
--     runs, the CAPTCHA is advisory: anyone can skip the widget and POST
--     straight to PostgREST with the anon key, which is in the bundle and
--     is meant to be. After it runs, /api/submissions is the only way in.
--
-- The order matters. Revoking first would take the form down until the
-- endpoint is confirmed working; revoking last means the worst case is a
-- few hours where the old bypass still exists, which is the same exposure
-- the site has had all along.
--
-- To roll back (if the endpoint turns out to be broken):
--
--   GRANT INSERT ON public.submissions TO anon;
--
-- and redeploy the previous frontend. The policy below is left in place
-- precisely so that a rollback is one line.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. Before ---------------------------------------------------
SELECT 'before' AS check, grantee, privilege_type
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND table_name = 'submissions'
   AND grantee IN ('anon', 'authenticated', 'service_role')
 ORDER BY grantee, privilege_type;

-- ---------- 2. Close it -------------------------------------------------
-- anon loses INSERT: the browser can no longer write to the queue at all.
REVOKE INSERT ON public.submissions FROM anon;

-- authenticated too. The only accounts that exist are administrators, and
-- they write through save_entity/save_researcher, not through this table.
-- Leaving the grant would mean any future non-admin account could bypass
-- the challenge simply by being logged in.
REVOKE INSERT ON public.submissions FROM authenticated;

-- Explicit rather than inherited, so it is obvious who is meant to write
-- here and a future default-privileges sweep cannot quietly remove it.
GRANT INSERT ON public.submissions TO service_role;

-- The "Anyone may submit" policy stays defined. With no table grant behind
-- it, it grants nothing — it is kept as the one-line rollback above.

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'after' AS check, grantee, privilege_type
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND table_name = 'submissions'
   AND grantee IN ('anon', 'authenticated', 'service_role')
 ORDER BY grantee, privilege_type;

SELECT 'anon must not insert' AS check,
       has_table_privilege('anon', 'public.submissions', 'INSERT') AS should_be_false;

SELECT 'anon still must not read' AS check,
       has_table_privilege('anon', 'public.submissions', 'SELECT') AS should_be_false;

SELECT 'service_role can insert' AS check,
       has_table_privilege('service_role', 'public.submissions', 'INSERT') AS should_be_true;

-- Nothing about the queue should be reachable without an account.
SELECT 'queue size (admin view)' AS check, status, count(*)
  FROM public.submissions GROUP BY status ORDER BY status;
