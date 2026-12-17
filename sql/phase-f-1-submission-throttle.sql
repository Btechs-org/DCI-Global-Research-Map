-- ===================================================================
-- PHASE F.1 — Rate limiting on the public submission form.
--
-- /submit is open to anyone and the only thing standing in front of it is
-- a honeypot field and the length caps in validate_submission_taxonomy().
-- Neither slows down a script.
--
-- This enforces limits in the database rather than the browser, because
-- the browser is not a control: the form posts straight to PostgREST, so
-- anything client-side can be skipped by posting directly.
--
-- Deliberately NOT a CAPTCHA. That needs a third-party service, keys you
-- have to create, and a server-side verification step — see the notes at
-- the bottom. This is the part that can be done today with no dependency.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. Remember where a submission came from -----------------
-- Personal data, so: never exposed to anon (there is no SELECT policy for
-- them on this table), and purged on a schedule in section 4.
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS submitter_ip TEXT;
CREATE INDEX IF NOT EXISTS idx_submissions_ip_time
  ON public.submissions (submitter_ip, created_at DESC);

-- The caller cannot set this: the trigger overwrites whatever arrives with
-- the value PostgREST saw on the request.
CREATE OR REPLACE FUNCTION public.request_ip()
RETURNS TEXT LANGUAGE plpgsql STABLE AS $fn$
DECLARE hdrs JSON; fwd TEXT;
BEGIN
  BEGIN
    hdrs := current_setting('request.headers', true)::json;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
  IF hdrs IS NULL THEN RETURN NULL; END IF;

  -- Supabase sits behind its own gateway, which appends the real client
  -- address to the RIGHT of anything the caller sent. Taking the last
  -- entry means a spoofed X-Forwarded-For header cannot dodge the limit.
  fwd := COALESCE(hdrs->>'cf-connecting-ip', hdrs->>'x-real-ip', hdrs->>'x-forwarded-for');
  IF fwd IS NULL THEN RETURN NULL; END IF;
  RETURN btrim(split_part(fwd, ',', array_length(string_to_array(fwd, ','), 1)));
END; $fn$;

-- ---------- 2. The limits --------------------------------------------
CREATE OR REPLACE FUNCTION public.throttle_submissions()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_ip        TEXT;
  per_hour    INT;
  per_day     INT;
  global_hour INT;
BEGIN
  -- An admin adding an entry through the review tooling is not the public
  -- form and should not be throttled.
  IF public.is_admin() THEN
    NEW.submitter_ip := NULL;
    RETURN NEW;
  END IF;

  v_ip := public.request_ip();
  NEW.submitter_ip := v_ip;

  -- Backstop first: this one holds even when the address is missing or
  -- rotated across a botnet, at a level a real launch day would not reach.
  SELECT count(*) INTO global_hour
    FROM public.submissions
   WHERE created_at > NOW() - INTERVAL '1 hour';
  IF global_hour >= 60 THEN
    RAISE EXCEPTION 'The submission form is temporarily closed because of unusual activity. Please try again later.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_ip IS NULL THEN
    RETURN NEW;                       -- nothing more we can measure
  END IF;

  SELECT count(*) INTO per_hour
    FROM public.submissions
   WHERE submitter_ip = v_ip AND created_at > NOW() - INTERVAL '1 hour';
  IF per_hour >= 3 THEN
    RAISE EXCEPTION 'You have submitted 3 entries in the past hour. Please wait before adding more.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT count(*) INTO per_day
    FROM public.submissions
   WHERE submitter_ip = v_ip AND created_at > NOW() - INTERVAL '24 hours';
  IF per_day >= 10 THEN
    RAISE EXCEPTION 'You have reached the daily submission limit. Please try again tomorrow.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END; $fn$;

-- Runs before the taxonomy validator, so a flood is rejected before doing
-- the more expensive lookup work.
DROP TRIGGER IF EXISTS aa_throttle_submissions ON public.submissions;
CREATE TRIGGER aa_throttle_submissions
  BEFORE INSERT ON public.submissions
  FOR EACH ROW EXECUTE FUNCTION public.throttle_submissions();

-- ---------- 3. Cheap spam heuristics ---------------------------------
-- Not clever, just the two things every link-spam script does.
CREATE OR REPLACE FUNCTION public.reject_obvious_spam()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $fn$
DECLARE link_count INT;
BEGIN
  IF public.is_admin() THEN RETURN NEW; END IF;

  SELECT count(*) INTO link_count
    FROM regexp_matches(COALESCE(NEW.description, ''), 'https?://', 'g');
  IF link_count > 3 THEN
    RAISE EXCEPTION 'Please put links in the reference links field rather than the description.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.name ~* '(viagra|casino|porn|crypto\s*giveaway|\bseo\b)' THEN
    RAISE EXCEPTION 'That submission was rejected. If this is a mistake, please get in touch.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END; $fn$;

DROP TRIGGER IF EXISTS ab_reject_obvious_spam ON public.submissions;
CREATE TRIGGER ab_reject_obvious_spam
  BEFORE INSERT ON public.submissions
  FOR EACH ROW EXECUTE FUNCTION public.reject_obvious_spam();

-- ---------- 4. Do not keep addresses forever -------------------------
-- An IP is only useful while the rate window is open. Keeping it beyond
-- that is data you have to defend for no benefit.
CREATE OR REPLACE FUNCTION public.purge_old_submitter_ips()
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE n INT;
BEGIN
  UPDATE public.submissions
     SET submitter_ip = NULL
   WHERE submitter_ip IS NOT NULL
     AND created_at < NOW() - INTERVAL '30 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END; $fn$;
REVOKE ALL ON FUNCTION public.purge_old_submitter_ips() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purge_old_submitter_ips() TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ---------------------------------------------
SELECT 'triggers on submissions' AS check, tgname, tgenabled
  FROM pg_trigger
 WHERE tgrelid = 'public.submissions'::regclass AND NOT tgisinternal
 ORDER BY tgname;

SELECT 'anon must not purge' AS check,
       has_function_privilege('anon', 'public.purge_old_submitter_ips()', 'EXECUTE') AS anon_can_execute;

SELECT 'submissions in the last hour' AS check, count(*)
  FROM public.submissions WHERE created_at > NOW() - INTERVAL '1 hour';

-- ===================================================================
-- What this does NOT cover
--
-- A determined attacker with a pool of addresses still gets 3 per address
-- per hour. Closing that needs a CAPTCHA, and a CAPTCHA needs three things
-- this file cannot provide:
--
--   1. An account with Cloudflare Turnstile or hCaptcha, and its site key
--      and secret key. Those are yours to create; I should not be handling
--      the secret.
--   2. A server-side verification step. The form currently posts straight
--      from the browser to PostgREST, so there is nowhere to check the
--      token — verification would have to move through the Express API or
--      a Supabase Edge Function, and the anon INSERT grant would then be
--      revoked so that path becomes the only way in.
--   3. That change makes the submit form depend on the API being up, which
--      it currently does not.
--
-- Worth doing before any public launch push. Not worth doing blind.
-- ===================================================================
