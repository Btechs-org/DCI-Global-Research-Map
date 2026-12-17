-- ===================================================================
-- PHASE H.7 — Moderation: the half that makes participation real.
--
-- Requires H.2, H.5, H.6.
--
-- Without this file, every rebuttal a member submits sits at 'pending'
-- forever. There is no UPDATE grant on rebuttals for `authenticated` —
--
--     GRANT SELECT, INSERT ON public.rebuttals TO authenticated;
--
-- so even an owner cannot verify one from the browser. The RLS policy
-- "Admin verifies rebuttals" exists but has no privilege behind it. These
-- SECURITY DEFINER functions are the only way the queue can ever move.
--
-- WHAT VERIFICATION MEANS, AND DOES NOT
--
-- Verifying a rebuttal asserts that the response exists, resolves, and is
-- attributable. It does NOT assert that it is correct, and nothing in these
-- functions records a winner. Declining requires a reason, because a
-- rejection with no stated ground is indistinguishable from suppression.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. The rebuttal queue ---------------------------------------
CREATE OR REPLACE FUNCTION public.moderation_rebuttals(p_status TEXT DEFAULT 'pending')
RETURNS TABLE (
  id              UUID,
  work_id         UUID,
  work_title      TEXT,
  response_title  TEXT,
  response_url    TEXT,
  response_venue  TEXT,
  response_kind   TEXT,
  published_on    DATE,
  relationship    TEXT,
  on_map_title    TEXT,
  submitter_name  TEXT,
  status          TEXT,
  decline_reason  TEXT,
  created_at      TIMESTAMPTZ
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT rb.id,
         rb.work_id,
         w.title,
         COALESCE(w2.title, rb.response_title),
         COALESCE(w2.url,   rb.response_url),
         rb.response_venue,
         rb.response_kind,
         rb.published_on,
         rb.relationship::TEXT,
         w2.title,                                  -- non-null = already on the map
         COALESCE(p.display_name, 'Member'),
         rb.status,
         rb.decline_reason,
         rb.created_at
    FROM public.rebuttals rb
    JOIN public.works w           ON w.id  = rb.work_id
    LEFT JOIN public.works w2     ON w2.id = rb.response_work_id
    LEFT JOIN public.profiles p   ON p.id  = rb.submitted_by
   WHERE public.is_admin()
     AND (p_status IS NULL OR rb.status = p_status)
   ORDER BY rb.created_at DESC;
$$;

REVOKE ALL ON FUNCTION public.moderation_rebuttals(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moderation_rebuttals(TEXT) TO authenticated;

-- ---------- 2. Verify or decline ----------------------------------------
CREATE OR REPLACE FUNCTION public.review_rebuttal(
  p_id       UUID,
  p_decision TEXT,
  p_reason   TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE v_status TEXT;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  IF p_decision NOT IN ('verified','declined') THEN
    RAISE EXCEPTION 'Decision must be verified or declined, not %', p_decision;
  END IF;

  -- A rejection with no stated ground is indistinguishable from suppression.
  IF p_decision = 'declined' AND COALESCE(btrim(p_reason),'') = '' THEN
    RAISE EXCEPTION 'Declining a response requires a reason';
  END IF;

  SELECT status INTO v_status FROM public.rebuttals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such response'; END IF;

  UPDATE public.rebuttals
     SET status         = p_decision,
         verified_by    = auth.uid(),
         verified_at    = NOW(),
         decline_reason = CASE WHEN p_decision = 'declined' THEN btrim(p_reason) END
   WHERE id = p_id;

  RETURN jsonb_build_object('ok', true, 'id', p_id, 'was', v_status, 'now', p_decision);
END; $fn$;

REVOKE ALL ON FUNCTION public.review_rebuttal(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_rebuttal(UUID, TEXT, TEXT) TO authenticated;

-- ---------- 3. The comment queue ----------------------------------------
-- Comments are visible on posting rather than held for review: pre-moderation
-- on a research map means nobody ever bothers commenting. So this is a
-- review-after-the-fact surface, ordered newest first.
CREATE OR REPLACE FUNCTION public.moderation_comments(
  p_state TEXT DEFAULT NULL,
  p_limit INT  DEFAULT 100
)
RETURNS TABLE (
  id             UUID,
  body           TEXT,
  state          TEXT,
  subject_type   TEXT,
  subject_id     TEXT,
  subject_name   TEXT,
  relationship   TEXT,
  relationship_detail TEXT,
  author_name    TEXT,
  author_id      UUID,
  moderation_note TEXT,
  created_at     TIMESTAMPTZ
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id,
         c.body,
         c.state::TEXT,
         c.subject_type::TEXT,
         c.subject_id,
         CASE c.subject_type
           WHEN 'entity'     THEN (SELECT e.name  FROM public.entities e    WHERE e.id = c.subject_id)
           -- subject_id is TEXT because entities.id is; guard the uuid cast
           -- so one malformed row cannot break the whole moderation view.
           WHEN 'researcher' THEN (SELECT r.name  FROM public.researchers r
                                    WHERE c.subject_id ~* '^[0-9a-f-]{36}$' AND r.id = c.subject_id::uuid)
           WHEN 'work'       THEN (SELECT w.title FROM public.works w
                                    WHERE c.subject_id ~* '^[0-9a-f-]{36}$' AND w.id = c.subject_id::uuid)
         END,
         c.relationship::TEXT,
         c.relationship_detail,
         COALESCE(p.display_name, 'Member'),
         c.author_id,
         c.moderation_note,
         c.created_at
    FROM public.comments c
    LEFT JOIN public.profiles p ON p.id = c.author_id
   WHERE public.is_admin()
     AND (p_state IS NULL OR c.state::TEXT = p_state)
   ORDER BY c.created_at DESC
   LIMIT LEAST(COALESCE(p_limit,100), 500);
$$;

REVOKE ALL ON FUNCTION public.moderation_comments(TEXT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moderation_comments(TEXT, INT) TO authenticated;

-- ---------- 4. Hide, restore, remove ------------------------------------
CREATE OR REPLACE FUNCTION public.moderate_comment(
  p_id    UUID,
  p_state TEXT,
  p_note  TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  IF p_state NOT IN ('visible','hidden','removed') THEN
    RAISE EXCEPTION 'Unknown state %', p_state;
  END IF;

  -- Hiding or removing needs a note. The author can still see their own
  -- comment either way, so moderation is never silent — which is only fair
  -- if there is a reason recorded to show them.
  IF p_state <> 'visible' AND COALESCE(btrim(p_note),'') = '' THEN
    RAISE EXCEPTION 'Hiding or removing a comment requires a note';
  END IF;

  UPDATE public.comments
     SET state           = p_state::public.moderation_state,
         moderated_by    = auth.uid(),
         moderated_at    = NOW(),
         moderation_note = CASE WHEN p_state = 'visible' THEN NULL ELSE btrim(p_note) END
   WHERE id = p_id;

  IF NOT FOUND THEN RAISE EXCEPTION 'No such comment'; END IF;
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'state', p_state);
END; $fn$;

REVOKE ALL ON FUNCTION public.moderate_comment(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moderate_comment(UUID, TEXT, TEXT) TO authenticated;

-- ---------- 5. Counts for the admin badges ------------------------------
CREATE OR REPLACE FUNCTION public.moderation_counts()
RETURNS TABLE (pending_rebuttals INT, hidden_comments INT, coordination_flags INT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (SELECT count(*)::INT FROM public.rebuttals WHERE status = 'pending'),
         (SELECT count(*)::INT FROM public.comments  WHERE state <> 'visible'),
         (SELECT count(*)::INT FROM public.coordination_signals)
   WHERE public.is_admin();
$$;

REVOKE ALL ON FUNCTION public.moderation_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moderation_counts() TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'functions created' AS check, proname
  FROM pg_proc
 WHERE proname IN ('moderation_rebuttals','review_rebuttal','moderation_comments',
                   'moderate_comment','moderation_counts')
 ORDER BY proname;

SELECT 'anon cannot moderate' AS check,
       has_function_privilege('anon','public.review_rebuttal(uuid,text,text)','EXECUTE') AS should_be_false;

SELECT 'rebuttals still have no direct UPDATE grant' AS check,
       has_table_privilege('authenticated','public.rebuttals','UPDATE') AS should_be_false;

SELECT 'current queue' AS check, status, count(*) FROM public.rebuttals GROUP BY status ORDER BY status;
