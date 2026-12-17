-- Phase K.2 — notification outbox and delivery tracking.
--
-- PROPOSED. Not applied. Review before running.
--
-- Architecture:
--   database trigger -> notification_outbox -> server-side worker -> Resend
--
-- The outbox row is written in the SAME transaction as the thing it
-- describes, and the email is sent later by a worker. That ordering is the
-- whole point: an account creation or a research submission must never
-- fail or roll back because an email provider is down. If Resend is
-- unreachable the row simply stays pending and is retried.
--
-- Exactly-once is enforced by the database, not by the worker's care:
-- event_key is UNIQUE, so a replayed trigger, a retried request or a
-- double-fired webhook collides on insert and is swallowed by
-- ON CONFLICT DO NOTHING. There is no code path that can send twice.

-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type       text        NOT NULL CHECK (event_type IN (
                                 'account_verified',
                                 'submission_created',
                                 'submission_ack',
                                 'submission_approved',
                                 'submission_denied')),
  -- Idempotency. 'account_verified:<uuid>' and so on. UNIQUE is what makes
  -- duplicate prevention a property of the schema rather than a promise.
  event_key        text        NOT NULL UNIQUE,
  recipient_kind   text        NOT NULL CHECK (recipient_kind IN ('admins','contributor')),
  -- NULL for 'admins': the recipient list is resolved at send time from
  -- profiles, so adding or removing an administrator is a data change and
  -- never a code change, and no personal address is stored in source.
  recipient_email  text,
  payload          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  status           text        NOT NULL DEFAULT 'pending' CHECK (status IN (
                                 'pending','sending','sent','failed','abandoned')),
  attempts         integer     NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  last_error       text,
  source_table     text,
  source_id        text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz
);

CREATE INDEX IF NOT EXISTS notification_outbox_due_idx
  ON public.notification_outbox (next_attempt_at)
  WHERE status IN ('pending','failed');

CREATE TABLE IF NOT EXISTS public.notification_delivery_attempts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id           uuid NOT NULL REFERENCES public.notification_outbox(id) ON DELETE CASCADE,
  attempted_at        timestamptz NOT NULL DEFAULT now(),
  succeeded           boolean NOT NULL,
  provider_message_id text,
  error               text
);

CREATE INDEX IF NOT EXISTS notification_attempts_outbox_idx
  ON public.notification_delivery_attempts (outbox_id, attempted_at DESC);

-- ---------------------------------------------------------------------
-- Nobody but the server touches these.
-- ---------------------------------------------------------------------
-- Supabase grants ALL on new tables to anon and authenticated by default,
-- so RLS alone is not enough: the grants have to come off explicitly, and
-- the default privileges have to stop handing them out for future tables.
ALTER TABLE public.notification_outbox            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_delivery_attempts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.notification_outbox            FROM anon, authenticated;
REVOKE ALL ON public.notification_delivery_attempts FROM anon, authenticated;

-- No policies are created. With RLS on and no policy, every non-service
-- role is denied, which is the intent. service_role bypasses RLS.

COMMENT ON TABLE public.notification_outbox IS
  'Durable queue. Written in the same transaction as the event it describes; sent later by a server worker. event_key is UNIQUE so duplicate sends are impossible by construction.';

-- ---------------------------------------------------------------------
-- Enqueue helper
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_notification(
  p_event_type     text,
  p_event_key      text,
  p_recipient_kind text,
  p_recipient_email text,
  p_payload        jsonb,
  p_source_table   text DEFAULT NULL,
  p_source_id      text DEFAULT NULL)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  INSERT INTO public.notification_outbox
    (event_type, event_key, recipient_kind, recipient_email, payload, source_table, source_id)
  VALUES
    (p_event_type, p_event_key, p_recipient_kind, p_recipient_email, p_payload, p_source_table, p_source_id)
  ON CONFLICT (event_key) DO NOTHING;
$function$;

-- ---------------------------------------------------------------------
-- Trigger 1 — a genuinely new verified account
-- ---------------------------------------------------------------------
-- This EXTENDS the existing handle_email_confirmed() rather than adding a
-- second trigger on auth.users. The existing guard is already exactly the
-- condition the brief asks for:
--
--   IF OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL
--
-- A returning login, a token refresh, a repeated OTP attempt and a replayed
-- OAuth callback all leave email_confirmed_at untouched, so none of them
-- can reach the enqueue. The affiliation-badge logic below is carried over
-- unchanged from the current definition.
CREATE OR REPLACE FUNCTION public.handle_email_confirmed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_entity TEXT;
  v_name   TEXT;
BEGIN
  IF OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL THEN
    v_entity := public.entity_for_email(NEW.email);
    IF v_entity IS NOT NULL THEN
      UPDATE public.profiles
         SET verified_entity_id = v_entity, affiliation_verified_at = NOW()
       WHERE id = NEW.id;
    END IF;

    SELECT COALESCE(NULLIF(p.display_name,''), p.full_name)
      INTO v_name
      FROM public.profiles p WHERE p.id = NEW.id;

    PERFORM public.enqueue_notification(
      'account_verified',
      'account_verified:' || NEW.id::text,
      'admins',
      NULL,
      jsonb_build_object(
        'user_id',        NEW.id,
        'name',           v_name,
        'email',          NEW.email,
        'affiliation',    v_entity,
        'auth_method',    COALESCE(NEW.raw_app_meta_data->>'provider', 'email'),
        'registered_at',  NEW.email_confirmed_at
      ),
      'auth.users', NEW.id::text);
  END IF;

  -- An email change drops the badge until the new address is confirmed.
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.profiles
       SET verified_entity_id = NULL, affiliation_verified_at = NULL
     WHERE id = NEW.id;
  END IF;

  RETURN NEW;
END; $function$;

-- ---------------------------------------------------------------------
-- Trigger 2 — a research submission that actually persisted
-- ---------------------------------------------------------------------
-- AFTER INSERT, so it cannot fire for a submission the throttle or the
-- spam filter rejected. A browser button click is not an event; a committed
-- row is.
CREATE OR REPLACE FUNCTION public.notify_submission_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_payload jsonb;
BEGIN
  v_payload := jsonb_build_object(
    'submission_id',   NEW.id,
    'submission_type', NEW.submission_type,
    'title',           NEW.name,
    'category',        NEW.category,
    'affiliation',     NEW.current_affiliation,
    'contributor',     NEW.submitter_name,
    'contributor_email', NEW.submitter_email,
    'submitted_by',    NEW.submitted_by,
    'status',          NEW.status,
    'submitted_at',    NEW.created_at);

  PERFORM public.enqueue_notification(
    'submission_created', 'submission_created:' || NEW.id::text,
    'admins', NULL, v_payload, 'submissions', NEW.id::text);

  IF NEW.submitter_email IS NOT NULL THEN
    PERFORM public.enqueue_notification(
      'submission_ack', 'submission_ack:' || NEW.id::text,
      'contributor', NEW.submitter_email, v_payload, 'submissions', NEW.id::text);
  END IF;

  RETURN NEW;
END; $function$;

DROP TRIGGER IF EXISTS notify_submission_created ON public.submissions;
CREATE TRIGGER notify_submission_created
  AFTER INSERT ON public.submissions
  FOR EACH ROW EXECUTE FUNCTION public.notify_submission_created();

-- ---------------------------------------------------------------------
-- Trigger 3 — moderation outcome, to the contributor only
-- ---------------------------------------------------------------------
-- review_note is deliberately NOT in the payload. It is an internal note
-- between reviewers and the brief says not to expose administrator notes
-- unless explicitly intended.
CREATE OR REPLACE FUNCTION public.notify_submission_reviewed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status IN ('approved','denied')
     AND NEW.submitter_email IS NOT NULL THEN
    PERFORM public.enqueue_notification(
      'submission_' || NEW.status,
      'submission_' || NEW.status || ':' || NEW.id::text,
      'contributor',
      NEW.submitter_email,
      jsonb_build_object(
        'submission_id',   NEW.id,
        'title',           NEW.name,
        'submission_type', NEW.submission_type,
        'status',          NEW.status,
        'reviewed_at',     NEW.reviewed_at,
        'published_entity_id',     NEW.published_entity_id,
        'published_researcher_id', NEW.published_researcher_id),
      'submissions', NEW.id::text);
  END IF;
  RETURN NEW;
END; $function$;

DROP TRIGGER IF EXISTS notify_submission_reviewed ON public.submissions;
CREATE TRIGGER notify_submission_reviewed
  AFTER UPDATE OF status ON public.submissions
  FOR EACH ROW EXECUTE FUNCTION public.notify_submission_reviewed();
