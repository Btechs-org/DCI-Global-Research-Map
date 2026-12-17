-- Phase K.1 — research submissions require a verified account.
--
-- PROPOSED. Not applied. Review before running.
--
-- Today public.submissions carries a policy literally named "Anyone may
-- submit", granting INSERT to {anon, authenticated} and checking only that
-- the row arrives unreviewed. Anonymous contribution was a deliberate
-- choice when the form predated accounts; it is now the thing we are
-- changing.
--
-- Three layers enforce this, because the live path bypasses one of them:
--   1. the UI opens sign-in before showing the form
--   2. /api/submissions rejects a request with no verified session  <- live gate
--   3. RLS rejects a direct PostgREST insert                        <- this file
-- Layer 2 is what actually runs for normal traffic, because the route posts
-- as service_role and service_role bypasses RLS entirely. Layer 3 matters
-- because the anon key is public and PostgREST is reachable without it.

-- ---------------------------------------------------------------------
-- can_submit(): verified email, active account. No waiting period.
-- ---------------------------------------------------------------------
-- Deliberately NOT can_participate(). That function additionally requires
-- a verified institutional affiliation OR an account older than 24 hours:
--
--   AND (p.verified_entity_id IS NOT NULL
--        OR u.created_at < NOW() - INTERVAL '24 hours')
--
-- Reusing it would have been the obvious move and would have meant a
-- contributor who signs up with a Gmail address cannot submit until the
-- next day, which defeats the point of returning them straight to the form
-- after sign-in. The 24-hour clause stays where it is, guarding comments
-- and interest votes, which is presumably the drive-by abuse it was aimed
-- at. Submissions are already rate limited (3/hour, 10/day per IP, 60/hour
-- globally) and every one of them is moderated before publication.
CREATE OR REPLACE FUNCTION public.can_submit()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles p
      JOIN auth.users u ON u.id = p.id
     WHERE p.id = auth.uid()
       AND p.is_active
       AND p.account_status = 'active'
       AND u.email_confirmed_at IS NOT NULL
  );
$function$;

COMMENT ON FUNCTION public.can_submit() IS
  'Verified, active account. Unlike can_participate() there is no 24-hour waiting period: submissions are rate limited and moderated, so the wait bought nothing and cost a new contributor their first session.';

-- ---------------------------------------------------------------------
-- Replace the anonymous INSERT policy
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "Anyone may submit" ON public.submissions;

CREATE POLICY "Verified member submits as self" ON public.submissions
  FOR INSERT TO authenticated
  WITH CHECK (
    submitted_by = auth.uid()          -- cannot submit as somebody else
    AND public.can_submit()
    AND status = 'pending'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND published_entity_id IS NULL
    AND published_researcher_id IS NULL
  );

-- Contributors currently cannot read their own submissions: the only
-- SELECT path is the admin ALL policy. The dashboard in Phase 6 needs this.
CREATE POLICY "Contributor reads own submissions" ON public.submissions
  FOR SELECT TO authenticated
  USING (submitted_by = auth.uid() OR public.is_admin());

-- ---------------------------------------------------------------------
-- submitted_by stays NULLABLE, on purpose
-- ---------------------------------------------------------------------
-- A NOT NULL constraint is the only guarantee that holds against the
-- service_role path, and it is tempting. It is not applied here because
-- admins add entries through the review tooling, that path is explicitly
-- exempted from throttling (see throttle_submissions()), and it has no
-- submitter to record. Forcing NOT NULL would break back-office entry to
-- close a hole that layer 2 already closes.
--
-- The four existing rows predate accounts and keep submitted_by = NULL.
-- They are history, not a loophole.
