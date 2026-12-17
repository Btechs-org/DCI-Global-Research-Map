-- ===================================================================
-- PHASE F.2 — Keep the rate limits honest now that submissions arrive
-- through the server instead of the browser.
--
-- RUN THIS BEFORE DEPLOYING THE CAPTCHA. It is backwards-compatible:
-- direct anon inserts keep working exactly as they do today, so this can
-- sit in production on its own for as long as you like.
--
-- The problem it solves:
--
--   request_ip() reads the headers PostgREST saw on the request. That was
--   the submitter's browser. After the cutover it is a Vercel function, so
--   every submission in the world arrives from one address — and "3 per
--   hour per IP" silently becomes "3 per hour, total, for everyone".
--   The form would lock itself the first morning it got any traffic.
--
-- The fix: the server observed the real address and passes it in
-- submitter_ip. The trigger trusts that column only when the caller is
-- service_role, which nobody but our own server can be. Every other caller
-- still has the column overwritten from the request headers, so a crafted
-- direct insert cannot pick its own identity.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. Who is calling ----------------------------------------
-- Reads the role claim PostgREST puts on the request. Works inside a
-- SECURITY DEFINER function, where current_user is the function owner and
-- therefore useless for this. Self-contained rather than leaning on
-- auth.role() so it does not break if that helper is redefined.
CREATE OR REPLACE FUNCTION public.is_service_role()
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = public, extensions AS $fn$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'),
    ''
  ) = 'service_role';
$fn$;

-- ---------- 2. The limits, with a trustworthy address ------------------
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

  -- Our own server, having already verified the Turnstile token, is the one
  -- caller that knows who the submitter actually was.
  IF public.is_service_role() THEN
    v_ip := COALESCE(NEW.submitter_ip, public.request_ip());
  ELSE
    v_ip := public.request_ip();
  END IF;
  NEW.submitter_ip := v_ip;

  -- Backstop first: this one holds even when the address is missing or
  -- rotated across a botnet, at a level a real launch day would not reach.
  SELECT count(*) INTO global_hour
    FROM public.submissions
   WHERE created_at > NOW() - INTERVAL '1 hour';
  IF global_hour >= 60 THEN
    RAISE EXCEPTION 'The submission form is temporarily closed because of unusual activity. Please try again later.'
      USING ERRCODE = 'check_violation', HINT = 'rate-limit';
  END IF;

  IF v_ip IS NULL THEN
    RETURN NEW;                       -- nothing more we can measure
  END IF;

  SELECT count(*) INTO per_hour
    FROM public.submissions
   WHERE submitter_ip = v_ip AND created_at > NOW() - INTERVAL '1 hour';
  IF per_hour >= 3 THEN
    RAISE EXCEPTION 'You have submitted 3 entries in the past hour. Please wait before adding more.'
      USING ERRCODE = 'check_violation', HINT = 'rate-limit';
  END IF;

  SELECT count(*) INTO per_day
    FROM public.submissions
   WHERE submitter_ip = v_ip AND created_at > NOW() - INTERVAL '24 hours';
  IF per_day >= 10 THEN
    RAISE EXCEPTION 'You have reached the daily submission limit. Please try again tomorrow.'
      USING ERRCODE = 'check_violation', HINT = 'rate-limit';
  END IF;

  RETURN NEW;
END; $fn$;

-- The HINT above is what lets the API answer 429 for a rate limit and 400
-- for a spam rejection, which raise the same SQLSTATE. Both messages are
-- written to be shown to the submitter unchanged.

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ---------------------------------------------
SELECT 'helper exists' AS check,
       has_function_privilege('anon', 'public.is_service_role()', 'EXECUTE') AS anon_can_call;

-- Called as you (not service_role), so this must be false.
SELECT 'is_service_role() from this session' AS check, public.is_service_role() AS should_be_false;

SELECT 'triggers still attached' AS check, tgname, tgenabled
  FROM pg_trigger
 WHERE tgrelid = 'public.submissions'::regclass AND NOT tgisinternal
 ORDER BY tgname;

SELECT 'rate limit raises carry the hint' AS check,
       count(*) FILTER (WHERE prosrc LIKE '%rate-limit%') AS should_be_1
  FROM pg_proc WHERE proname = 'throttle_submissions';
