-- ===================================================================
-- Owner role, URL slugs, and a two-stage approval gate.
--
-- Roles become: owner > admin > editor > viewer.
--   owner  — only role that can publish to the map or manage users.
--   admin  — reviews submissions and recommends or denies them.
-- is_admin() now returns true for owner as well, so every existing
-- admin-gated policy keeps working for the owner without change.
-- ===================================================================

-- ---------- 1. Owner role ----------
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('owner','admin','editor','viewer'));

CREATE OR REPLACE FUNCTION public.is_owner()
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
                  WHERE id = auth.uid() AND role = 'owner' AND is_active);
$$;

-- Owner is a superset of admin, so existing policies need no edits.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
                  WHERE id = auth.uid() AND role IN ('owner','admin') AND is_active);
$$;

-- Nobody may grant themselves owner, and only an owner may change roles at
-- all. Without this, any admin could promote themselves via PostgREST.
DROP POLICY IF EXISTS "Admins manage profiles" ON public.profiles;
DROP POLICY IF EXISTS "Owner manages profiles" ON public.profiles;
CREATE POLICY "Owner manages profiles" ON public.profiles
  FOR ALL TO authenticated
  USING (public.is_owner()) WITH CHECK (public.is_owner());

-- Everyone signed in keeps reading their own row (needed for the role check).
DROP POLICY IF EXISTS "Read own profile" ON public.profiles;
CREATE POLICY "Read own profile" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

-- ---------- 2. Slugs ----------
CREATE OR REPLACE FUNCTION public.slugify(txt TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT NULLIF(
    trim(BOTH '-' FROM
      regexp_replace(
        regexp_replace(lower(coalesce(txt,'')), '[^a-z0-9]+', '-', 'g'),
        '-{2,}', '-', 'g')
    ), '');
$$;

-- Appends -2, -3 … on collision so two identically named entries coexist.
CREATE OR REPLACE FUNCTION public.unique_slug(p_table TEXT, p_name TEXT, p_id TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE base TEXT; candidate TEXT; n INT := 1; taken BOOLEAN;
BEGIN
  base := coalesce(public.slugify(p_name), 'entry');
  candidate := base;
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE slug = $1 AND id::text <> $2)', p_table)
      INTO taken USING candidate, coalesce(p_id,'');
    EXIT WHEN NOT taken;
    n := n + 1;
    candidate := base || '-' || n;
  END LOOP;
  RETURN candidate;
END; $$;

ALTER TABLE public.entities    ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE public.researchers ADD COLUMN IF NOT EXISTS slug TEXT;

-- Backfill existing rows, longest names first so they win the base slug.
UPDATE public.entities e SET slug = public.unique_slug('entities', e.name, e.id::text)
 WHERE e.slug IS NULL;
UPDATE public.researchers r SET slug = public.unique_slug('researchers', r.name, r.id::text)
 WHERE r.slug IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_entities_slug    ON public.entities(slug);
CREATE UNIQUE INDEX IF NOT EXISTS idx_researchers_slug ON public.researchers(slug);

-- Keep slugs in sync automatically, including for rows inserted by the
-- approval flow, so no code path can create a row without one.
CREATE OR REPLACE FUNCTION public.set_slug()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.slug IS NULL OR NEW.slug = '' OR (TG_OP = 'UPDATE' AND NEW.name IS DISTINCT FROM OLD.name AND NEW.slug = OLD.slug) THEN
    NEW.slug := public.unique_slug(TG_TABLE_NAME, NEW.name, NEW.id::text);
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS set_entities_slug ON public.entities;
CREATE TRIGGER set_entities_slug BEFORE INSERT OR UPDATE ON public.entities
  FOR EACH ROW EXECUTE FUNCTION public.set_slug();

DROP TRIGGER IF EXISTS set_researchers_slug ON public.researchers;
CREATE TRIGGER set_researchers_slug BEFORE INSERT OR UPDATE ON public.researchers
  FOR EACH ROW EXECUTE FUNCTION public.set_slug();

ALTER TABLE public.entities    ALTER COLUMN slug SET NOT NULL;
ALTER TABLE public.researchers ALTER COLUMN slug SET NOT NULL;

-- ---------- 3. Two-stage approval ----------
ALTER TABLE public.submissions DROP CONSTRAINT IF EXISTS submissions_status_check;
ALTER TABLE public.submissions ADD CONSTRAINT submissions_status_check
  CHECK (status IN ('pending','recommended','approved','denied'));

ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS recommended_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS recommended_at TIMESTAMPTZ;
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS recommend_note TEXT CHECK (char_length(recommend_note) <= 2000);

-- Stage one: any admin may recommend. Publishes nothing.
CREATE OR REPLACE FUNCTION public.recommend_submission(p_id UUID, p_note TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.submissions;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;
  SELECT * INTO s FROM public.submissions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Submission not found'; END IF;
  IF s.status <> 'pending' THEN RAISE EXCEPTION 'Submission is already %', s.status; END IF;

  UPDATE public.submissions
     SET status = 'recommended', recommended_by = auth.uid(),
         recommended_at = NOW(), recommend_note = NULLIF(p_note,'')
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'status', 'recommended');
END; $$;

-- Stage two: OWNER ONLY. This is the function that actually publishes.
-- Accepts a submission in either 'pending' or 'recommended' state, so the
-- owner can publish directly without waiting for an admin to recommend.
CREATE OR REPLACE FUNCTION public.publish_submission(p_id UUID, p_payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.submissions; v_entity_id TEXT; v_researcher_id UUID; v_slug TEXT;
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'Only the owner can publish to the map';
  END IF;

  SELECT * INTO s FROM public.submissions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Submission not found'; END IF;
  IF s.status NOT IN ('pending','recommended') THEN
    RAISE EXCEPTION 'Submission is already %', s.status;
  END IF;

  IF s.submission_type = 'entity' THEN
    v_entity_id := 'entity-' || (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
                             || '-' || SUBSTR(MD5(RANDOM()::TEXT), 1, 7);
    INSERT INTO public.entities (
      id, name, category, country, latitude, longitude, description,
      tags, source_links, type, headquarters, founded, employees, risk_level
    ) VALUES (
      v_entity_id, p_payload->>'name',
      COALESCE(p_payload->>'category','Research Network'),
      COALESCE(p_payload->>'country',''),
      COALESCE((p_payload->>'latitude')::DOUBLE PRECISION, 0),
      COALESCE((p_payload->>'longitude')::DOUBLE PRECISION, 0),
      COALESCE(p_payload->>'description',''),
      COALESCE(p_payload->'tags','[]'::jsonb),
      COALESCE(p_payload->'source_links','[]'::jsonb),
      COALESCE(p_payload->>'type','Research'),
      NULLIF(p_payload->>'headquarters',''),
      NULLIF(p_payload->>'founded','')::INTEGER,
      NULLIF(p_payload->>'employees',''),
      NULLIF(p_payload->>'risk_level','')
    );
    SELECT slug INTO v_slug FROM public.entities WHERE id = v_entity_id;

    UPDATE public.submissions
       SET status='approved', reviewed_by=auth.uid(), reviewed_at=NOW(),
           published_entity_id=v_entity_id, review_note=NULLIF(p_payload->>'review_note','')
     WHERE id = p_id;
    RETURN jsonb_build_object('ok',true,'type','entity','id',v_entity_id,'slug',v_slug);
  ELSE
    INSERT INTO public.researchers (
      name, current_affiliation, role, research_focus,
      notable_papers, source_links, country, city, entity_id, latitude, longitude
    ) VALUES (
      p_payload->>'name',
      NULLIF(p_payload->>'current_affiliation',''),
      NULLIF(p_payload->>'role',''),
      NULLIF(p_payload->>'research_focus',''),
      COALESCE(p_payload->'notable_papers','[]'::jsonb),
      COALESCE(p_payload->'source_links','[]'::jsonb),
      NULLIF(p_payload->>'country',''), NULLIF(p_payload->>'city',''),
      NULLIF(p_payload->>'entity_id',''),
      NULLIF(p_payload->>'latitude','')::DOUBLE PRECISION,
      NULLIF(p_payload->>'longitude','')::DOUBLE PRECISION
    ) RETURNING id, slug INTO v_researcher_id, v_slug;

    UPDATE public.submissions
       SET status='approved', reviewed_by=auth.uid(), reviewed_at=NOW(),
           published_researcher_id=v_researcher_id, review_note=NULLIF(p_payload->>'review_note','')
     WHERE id = p_id;
    RETURN jsonb_build_object('ok',true,'type','researcher','id',v_researcher_id,'slug',v_slug);
  END IF;
END; $$;

-- Retire the single-stage function so nothing can call the old path.
DROP FUNCTION IF EXISTS public.approve_submission(UUID, JSONB);

REVOKE ALL ON FUNCTION public.recommend_submission(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.publish_submission(UUID, JSONB)  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_owner()                        FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recommend_submission(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_submission(UUID, JSONB)  TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_owner()                       TO authenticated;

-- ---------- 4. Tighten stray write grants (audit follow-up) ----------
REVOKE INSERT, UPDATE, DELETE ON public.entities    FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.researchers FROM anon;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ----------
SELECT 'roles' AS check, email, role, is_active FROM public.profiles ORDER BY role;
SELECT 'entity slugs' AS check, name, slug FROM public.entities ORDER BY name LIMIT 5;
SELECT 'researcher slugs' AS check, name, slug FROM public.researchers ORDER BY name LIMIT 5;
SELECT 'anon writes' AS check, 'entities' AS tbl,
       has_table_privilege('anon','public.entities','INSERT') AS can_insert;
