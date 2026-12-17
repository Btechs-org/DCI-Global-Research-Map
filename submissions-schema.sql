-- ===================================================================
-- Public submission queue with an admin approval gate.
--
-- Security model:
--   anon           INSERT only. No SELECT — a submitter must never be able
--                  to read other people's submissions or their own contact
--                  details back out.
--   authenticated  same as anon, unless they are an admin.
--   admin          full review access, via public.is_admin().
--
-- Publication is NOT a status flip. Approving runs approve_submission(),
-- which copies vetted values into `entities` / `researchers` inside one
-- transaction. A mistake in policy logic therefore cannot publish anything.
-- ===================================================================

CREATE TABLE IF NOT EXISTS public.submissions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_type   TEXT NOT NULL CHECK (submission_type IN ('entity','researcher')),
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),

  -- Shared fields. Length caps are enforced by the database, not just the
  -- form, because the form is client-side and therefore not a control.
  name              TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 200),
  country           TEXT CHECK (char_length(country) <= 100),
  city              TEXT CHECK (char_length(city) <= 120),
  description       TEXT CHECK (char_length(description) <= 4000),
  source_links      JSONB NOT NULL DEFAULT '[]'::jsonb,
  tags              JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- Entity-specific
  category          TEXT CHECK (char_length(category) <= 100),
  entity_type       TEXT CHECK (char_length(entity_type) <= 60),
  focus_level       TEXT CHECK (char_length(focus_level) <= 60),
  founded           INTEGER CHECK (founded IS NULL OR founded BETWEEN 1000 AND 2200),
  employees         TEXT CHECK (char_length(employees) <= 60),

  -- Researcher-specific
  current_affiliation TEXT CHECK (char_length(current_affiliation) <= 200),
  role                TEXT CHECK (char_length(role) <= 120),
  research_focus      TEXT CHECK (char_length(research_focus) <= 1000),
  notable_papers      JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- Optional contact for follow-up. Admin-visible only.
  submitter_name    TEXT CHECK (char_length(submitter_name) <= 120),
  submitter_email   TEXT CHECK (char_length(submitter_email) <= 200),

  -- Moderation trail
  reviewed_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at       TIMESTAMPTZ,
  review_note       TEXT CHECK (char_length(review_note) <= 2000),
  published_entity_id     TEXT,
  published_researcher_id UUID,

  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_submissions_status  ON public.submissions(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_submissions_type    ON public.submissions(submission_type);

DROP TRIGGER IF EXISTS update_submissions_updated_at ON public.submissions;
CREATE TRIGGER update_submissions_updated_at BEFORE UPDATE ON public.submissions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------- Row Level Security ----------
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;

-- Anyone may submit, but only as a genuinely pending row. The WITH CHECK
-- clause is what stops a crafted request from self-approving or forging a
-- moderation trail — the form is not trusted to enforce this.
DROP POLICY IF EXISTS "Anyone may submit" ON public.submissions;
CREATE POLICY "Anyone may submit" ON public.submissions
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    status = 'pending'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND published_entity_id IS NULL
    AND published_researcher_id IS NULL
  );

-- Admins review. Note there is deliberately NO select policy for anon:
-- without one, the queue is unreadable to the public entirely.
DROP POLICY IF EXISTS "Admins review submissions" ON public.submissions;
CREATE POLICY "Admins review submissions" ON public.submissions
  FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT INSERT         ON public.submissions TO anon, authenticated;
GRANT SELECT, UPDATE ON public.submissions TO authenticated;

-- ---------- Approval ----------
-- SECURITY DEFINER so it can write to entities/researchers, but it checks
-- is_admin() first and takes a row lock, so it cannot be called by a
-- non-admin and cannot double-publish under a race.
CREATE OR REPLACE FUNCTION public.approve_submission(p_id UUID, p_payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s              public.submissions;
  v_entity_id    TEXT;
  v_researcher_id UUID;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin role required';
  END IF;

  SELECT * INTO s FROM public.submissions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found';
  END IF;
  IF s.status <> 'pending' THEN
    RAISE EXCEPTION 'Submission has already been %', s.status;
  END IF;

  IF s.submission_type = 'entity' THEN
    v_entity_id := 'entity-' || (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
                             || '-' || SUBSTR(MD5(RANDOM()::TEXT), 1, 7);

    INSERT INTO public.entities (
      id, name, category, country, latitude, longitude, description,
      tags, source_links, type, headquarters, founded, employees, risk_level
    ) VALUES (
      v_entity_id,
      p_payload->>'name',
      COALESCE(p_payload->>'category', 'Research Network'),
      COALESCE(p_payload->>'country', ''),
      COALESCE((p_payload->>'latitude')::DOUBLE PRECISION, 0),
      COALESCE((p_payload->>'longitude')::DOUBLE PRECISION, 0),
      COALESCE(p_payload->>'description', ''),
      COALESCE(p_payload->'tags', '[]'::jsonb),
      COALESCE(p_payload->'source_links', '[]'::jsonb),
      COALESCE(p_payload->>'type', 'Research'),
      NULLIF(p_payload->>'headquarters', ''),
      NULLIF(p_payload->>'founded', '')::INTEGER,
      NULLIF(p_payload->>'employees', ''),
      NULLIF(p_payload->>'risk_level', '')
    );

    UPDATE public.submissions
       SET status = 'approved', reviewed_by = auth.uid(), reviewed_at = NOW(),
           published_entity_id = v_entity_id,
           review_note = NULLIF(p_payload->>'review_note','')
     WHERE id = p_id;

    RETURN jsonb_build_object('ok', true, 'type', 'entity', 'id', v_entity_id);
  ELSE
    INSERT INTO public.researchers (
      name, current_affiliation, role, research_focus,
      notable_papers, source_links, country, city, entity_id, latitude, longitude
    ) VALUES (
      p_payload->>'name',
      NULLIF(p_payload->>'current_affiliation',''),
      NULLIF(p_payload->>'role',''),
      NULLIF(p_payload->>'research_focus',''),
      COALESCE(p_payload->'notable_papers', '[]'::jsonb),
      COALESCE(p_payload->'source_links', '[]'::jsonb),
      NULLIF(p_payload->>'country',''),
      NULLIF(p_payload->>'city',''),
      NULLIF(p_payload->>'entity_id',''),
      NULLIF(p_payload->>'latitude','')::DOUBLE PRECISION,
      NULLIF(p_payload->>'longitude','')::DOUBLE PRECISION
    ) RETURNING id INTO v_researcher_id;

    UPDATE public.submissions
       SET status = 'approved', reviewed_by = auth.uid(), reviewed_at = NOW(),
           published_researcher_id = v_researcher_id,
           review_note = NULLIF(p_payload->>'review_note','')
     WHERE id = p_id;

    RETURN jsonb_build_object('ok', true, 'type', 'researcher', 'id', v_researcher_id);
  END IF;
END; $$;

CREATE OR REPLACE FUNCTION public.deny_submission(p_id UUID, p_reason TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.submissions;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin role required';
  END IF;

  SELECT * INTO s FROM public.submissions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Submission not found'; END IF;
  IF s.status <> 'pending' THEN
    RAISE EXCEPTION 'Submission has already been %', s.status;
  END IF;

  UPDATE public.submissions
     SET status = 'denied', reviewed_by = auth.uid(), reviewed_at = NOW(),
         review_note = NULLIF(p_reason, '')
   WHERE id = p_id;

  RETURN jsonb_build_object('ok', true);
END; $$;

-- anon must not be able to call these at all.
REVOKE ALL ON FUNCTION public.approve_submission(UUID, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.deny_submission(UUID, TEXT)    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_submission(UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deny_submission(UUID, TEXT)     TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Verification
SELECT c.relname AS table_name, r.rolname AS role,
       has_table_privilege(r.rolname, c.oid, 'SELECT') AS can_select,
       has_table_privilege(r.rolname, c.oid, 'INSERT') AS can_insert
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')) r
WHERE n.nspname='public' AND c.relname='submissions'
ORDER BY r.rolname;
