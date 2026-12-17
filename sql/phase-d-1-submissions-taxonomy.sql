-- ===================================================================
-- PHASE D.1 — The submission queue learns the new taxonomy.
--
-- `/submit` is open to the public, so nothing here trusts the form:
--   * every taxonomy id is checked against its lookup table by a
--     BEFORE trigger, not by the browser;
--   * proposed topics are held as plain text on the submission and are
--     NOT written into `topics` at submit time — a stranger must not be
--     able to put arbitrary strings into the public vocabulary;
--   * publish_submission() stays owner-only and is the only path that
--     creates topics, join rows, or affiliations.
--
-- Array columns rather than join tables on `submissions` is deliberate:
-- anon has INSERT and no SELECT, so it cannot read back an id to write a
-- child row. The staging table therefore carries the selection, and the
-- foreign keys are enforced where the data actually lands — entities,
-- researchers and their join tables.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. New columns ------------------------------------------
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS contributor_type_id TEXT REFERENCES public.contributor_types(id);
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS primary_activity    TEXT REFERENCES public.activities(id);
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS activity_ids        TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS category_ids        TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS topic_slugs         TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS proposed_topics     TEXT[] NOT NULL DEFAULT '{}';

-- WHERE. place_id is the country; city/state/postcode stay free text.
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS place_id     UUID REFERENCES public.places(id);
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS address_line TEXT CHECK (char_length(address_line) <= 200);
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS state_region TEXT CHECK (char_length(state_region) <= 120);
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS postal_code  TEXT CHECK (char_length(postal_code)  <= 30);

-- Researcher affiliation: a real FK when the submitter picked an existing
-- organisation from the autocomplete, free text in current_affiliation
-- when they typed one we don't have. Admin review resolves the second case.
ALTER TABLE public.submissions ADD COLUMN IF NOT EXISTS affiliation_entity_id TEXT REFERENCES public.entities(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_submissions_place ON public.submissions(place_id);

-- ---------- 2. Server-side validation of the array columns ----------
-- The arrays cannot carry foreign keys, so this trigger is the referential
-- check. It also normalises and caps everything, which doubles as the
-- cheapest spam control available before a CAPTCHA lands.
CREATE OR REPLACE FUNCTION public.validate_submission_taxonomy()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $fn$
DECLARE bad TEXT;
BEGIN
  -- Deduplicate and drop blanks before anything else.
  NEW.category_ids    := COALESCE((SELECT array_agg(DISTINCT x) FROM unnest(NEW.category_ids)    x WHERE x IS NOT NULL AND x <> ''), '{}');
  NEW.activity_ids    := COALESCE((SELECT array_agg(DISTINCT x) FROM unnest(NEW.activity_ids)    x WHERE x IS NOT NULL AND x <> ''), '{}');
  NEW.topic_slugs     := COALESCE((SELECT array_agg(DISTINCT x) FROM unnest(NEW.topic_slugs)     x WHERE x IS NOT NULL AND x <> ''), '{}');
  NEW.proposed_topics := COALESCE((SELECT array_agg(DISTINCT btrim(x)) FROM unnest(NEW.proposed_topics) x WHERE btrim(COALESCE(x,'')) <> ''), '{}');

  SELECT x INTO bad FROM unnest(NEW.category_ids) x
    WHERE NOT EXISTS (SELECT 1 FROM public.research_categories rc WHERE rc.id = x) LIMIT 1;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'Unknown research category: %', bad; END IF;

  SELECT x INTO bad FROM unnest(NEW.activity_ids) x
    WHERE NOT EXISTS (SELECT 1 FROM public.activities a WHERE a.id = x) LIMIT 1;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'Unknown activity: %', bad; END IF;

  -- Only already-approved topics may be referenced by slug. Anything else
  -- the submitter wants belongs in proposed_topics, where it is inert text.
  SELECT x INTO bad FROM unnest(NEW.topic_slugs) x
    WHERE NOT EXISTS (SELECT 1 FROM public.topics t WHERE t.slug = x AND t.status = 'approved') LIMIT 1;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'Unknown topic: %', bad; END IF;

  IF NEW.primary_activity IS NOT NULL
     AND NOT (NEW.primary_activity = ANY(NEW.activity_ids)) THEN
    NEW.activity_ids := NEW.activity_ids || NEW.primary_activity;
  END IF;

  IF array_length(NEW.category_ids, 1)    > 10 THEN RAISE EXCEPTION 'At most 10 research categories'; END IF;
  IF array_length(NEW.topic_slugs, 1)     > 20 THEN RAISE EXCEPTION 'At most 20 topics'; END IF;
  IF array_length(NEW.proposed_topics, 1) > 5  THEN RAISE EXCEPTION 'At most 5 new topics per submission'; END IF;

  SELECT x INTO bad FROM unnest(NEW.proposed_topics) x WHERE char_length(x) > 80 OR char_length(x) < 2 LIMIT 1;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'Topic names must be 2-80 characters: %', bad; END IF;

  -- Address fields are meaningless on a person and we don't want them.
  IF NEW.submission_type = 'researcher' THEN
    NEW.address_line := NULL; NEW.postal_code := NULL;
  END IF;

  RETURN NEW;
END; $fn$;

DROP TRIGGER IF EXISTS validate_submission_taxonomy ON public.submissions;
CREATE TRIGGER validate_submission_taxonomy
  BEFORE INSERT OR UPDATE ON public.submissions
  FOR EACH ROW EXECUTE FUNCTION public.validate_submission_taxonomy();

-- ---------- 3. Public lookups the form needs ------------------------
-- Country autocomplete. Returns countries only; continent and region come
-- from the hierarchy, so the submitter is never asked for them.
CREATE OR REPLACE FUNCTION public.search_places(p_q TEXT, p_limit INT DEFAULT 10)
RETURNS TABLE (id UUID, name TEXT, slug TEXT, iso_code TEXT, continent TEXT)
LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  SELECT p.id, p.name, p.slug, p.iso_code, parent.name
    FROM public.places p
    LEFT JOIN public.places parent ON parent.id = p.parent_id
   WHERE p.kind = 'country'
     AND (p_q IS NULL OR p_q = ''
          OR p.name ILIKE '%' || p_q || '%'
          OR p.iso_code ILIKE p_q)
   ORDER BY CASE WHEN lower(p.name) = lower(p_q)  THEN 0
                 WHEN p.name ILIKE p_q || '%'     THEN 1 ELSE 2 END,
            p.name
   LIMIT LEAST(GREATEST(p_limit, 1), 50);
$$;
GRANT EXECUTE ON FUNCTION public.search_places(TEXT,INT) TO anon, authenticated;

-- Affiliation autocomplete. Name and id only — the form has no business
-- reading anything else about an organisation.
CREATE OR REPLACE FUNCTION public.search_organizations(p_q TEXT, p_limit INT DEFAULT 10)
RETURNS TABLE (id TEXT, name TEXT, slug TEXT, country TEXT)
LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  SELECT e.id, e.name, e.slug, COALESCE(pl.name, e.country)
    FROM public.entities e
    LEFT JOIN public.places pl ON pl.id = e.place_id
   WHERE p_q IS NOT NULL AND p_q <> '' AND e.name ILIKE '%' || p_q || '%'
   ORDER BY CASE WHEN lower(e.name) = lower(p_q) THEN 0
                 WHEN e.name ILIKE p_q || '%'    THEN 1 ELSE 2 END,
            e.name
   LIMIT LEAST(GREATEST(p_limit, 1), 25);
$$;
GRANT EXECUTE ON FUNCTION public.search_organizations(TEXT,INT) TO anon, authenticated;

-- ---------- 4. Topic creation, used only by publish ------------------
-- Resolves a free-text label to an existing topic (case-insensitively,
-- via slug and aliases, following merges) or creates it. SECURITY DEFINER
-- with an explicit owner check, because `topics` is admin-write.
CREATE OR REPLACE FUNCTION public.resolve_or_create_topic(p_label TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE v_slug TEXT; v_id UUID;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  v_slug := public.slugify(p_label);
  IF v_slug IS NULL THEN RAISE EXCEPTION 'Topic label must contain letters or digits'; END IF;

  SELECT COALESCE(t.merged_into_id, t.id) INTO v_id FROM public.topics t WHERE t.slug = v_slug;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  SELECT COALESCE(t.merged_into_id, t.id) INTO v_id
    FROM public.topic_aliases a JOIN public.topics t ON t.id = a.topic_id
   WHERE a.slug = v_slug;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  -- Created by a reviewer at publish time, so it is approved on arrival.
  INSERT INTO public.topics (label, source, status, created_by)
  VALUES (btrim(p_label), 'user_created', 'approved', auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END; $fn$;
REVOKE ALL ON FUNCTION public.resolve_or_create_topic(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_or_create_topic(TEXT) TO authenticated;

-- ---------- 5. publish_submission writes the relational structure ----
-- Still owner-only. p_payload overrides the submission column-by-column,
-- so the reviewer can correct anything; an absent key means "use what was
-- submitted" (a present-but-empty array means "the reviewer cleared it").
CREATE OR REPLACE FUNCTION public.publish_submission(p_id UUID, p_payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  s public.submissions;
  v_entity_id   TEXT;
  v_researcher_id UUID;
  v_slug        TEXT;
  v_place_id    UUID;
  v_country     TEXT;
  v_city        TEXT;
  v_type        TEXT;
  v_primary     TEXT;
  v_categories  TEXT[];
  v_activities  TEXT[];
  v_topic_slugs TEXT[];
  v_new_topics  TEXT[];
  v_aff_entity  TEXT;
  v_topic_id    UUID;
  lbl           TEXT;
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'Only the owner can publish to the map';
  END IF;

  SELECT * INTO s FROM public.submissions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Submission not found'; END IF;
  IF s.status NOT IN ('pending','recommended') THEN
    RAISE EXCEPTION 'Submission is already %', s.status;
  END IF;

  v_place_id := CASE WHEN p_payload ? 'place_id'
                     THEN NULLIF(p_payload->>'place_id','')::UUID ELSE s.place_id END;
  v_city     := COALESCE(NULLIF(p_payload->>'city',''), s.city);
  v_type     := CASE WHEN p_payload ? 'contributor_type_id'
                     THEN NULLIF(p_payload->>'contributor_type_id','') ELSE s.contributor_type_id END;
  v_primary  := CASE WHEN p_payload ? 'primary_activity'
                     THEN NULLIF(p_payload->>'primary_activity','') ELSE s.primary_activity END;
  v_aff_entity := CASE WHEN p_payload ? 'affiliation_entity_id'
                     THEN NULLIF(p_payload->>'affiliation_entity_id','') ELSE s.affiliation_entity_id END;

  v_categories := CASE WHEN p_payload ? 'category_ids'
    THEN COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(p_payload->'category_ids') x), '{}')
    ELSE s.category_ids END;
  v_activities := CASE WHEN p_payload ? 'activity_ids'
    THEN COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(p_payload->'activity_ids') x), '{}')
    ELSE s.activity_ids END;
  v_topic_slugs := CASE WHEN p_payload ? 'topic_slugs'
    THEN COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(p_payload->'topic_slugs') x), '{}')
    ELSE s.topic_slugs END;
  -- Deliberately NOT defaulted from s.proposed_topics: a proposed topic
  -- enters the vocabulary only when the reviewer names it in the payload.
  v_new_topics := COALESCE(
    (SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(p_payload->'new_topics','[]'::jsonb)) x), '{}');

  IF v_primary IS NOT NULL AND NOT (v_primary = ANY(v_activities)) THEN
    v_activities := v_activities || v_primary;
  END IF;

  -- Country string kept in sync with the place so legacy columns and the
  -- map's existing queries keep working until Phase E drops them.
  SELECT name INTO v_country FROM public.places WHERE id = v_place_id;
  v_country := COALESCE(NULLIF(p_payload->>'country',''), v_country, s.country);

  IF s.submission_type = 'entity' THEN
    v_entity_id := 'entity-' || (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
                             || '-' || SUBSTR(MD5(RANDOM()::TEXT), 1, 7);

    INSERT INTO public.entities (
      id, name, description, tags, source_links,
      latitude, longitude,
      contributor_type_id, place_id, city, address_line, state_region, postal_code,
      founded, employees, needs_review,
      -- legacy, retained until Phase E
      category, country, type, headquarters, risk_level
    ) VALUES (
      v_entity_id,
      COALESCE(NULLIF(p_payload->>'name',''), s.name),
      COALESCE(p_payload->>'description', s.description, ''),
      COALESCE(p_payload->'tags', s.tags, '[]'::jsonb),
      COALESCE(p_payload->'source_links', s.source_links, '[]'::jsonb),
      COALESCE((p_payload->>'latitude')::DOUBLE PRECISION,  0),
      COALESCE((p_payload->>'longitude')::DOUBLE PRECISION, 0),
      v_type, v_place_id, v_city,
      COALESCE(NULLIF(p_payload->>'address_line',''), s.address_line),
      COALESCE(NULLIF(p_payload->>'state_region',''), s.state_region),
      COALESCE(NULLIF(p_payload->>'postal_code',''),  s.postal_code),
      COALESCE(NULLIF(p_payload->>'founded','')::INTEGER, s.founded),
      COALESCE(NULLIF(p_payload->>'employees',''), s.employees),
      -- Anything missing a type, a category or a place needs a human.
      (v_type IS NULL OR v_place_id IS NULL OR COALESCE(array_length(v_categories,1),0) = 0),
      COALESCE(NULLIF(p_payload->>'category',''), s.category, 'Research Network'),
      COALESCE(v_country, ''),
      COALESCE(NULLIF(p_payload->>'type',''), s.entity_type, 'Research'),
      COALESCE(NULLIF(p_payload->>'headquarters',''),
               NULLIF(concat_ws(', ', v_city, v_country), '')),
      COALESCE(NULLIF(p_payload->>'risk_level',''), s.focus_level, initcap(v_primary))
    );

    INSERT INTO public.entity_categories (entity_id, category_id)
      SELECT v_entity_id, x FROM unnest(v_categories) x
      ON CONFLICT DO NOTHING;

    INSERT INTO public.entity_activities (entity_id, activity_id, is_primary)
      SELECT v_entity_id, x, x IS NOT DISTINCT FROM v_primary FROM unnest(v_activities) x
      ON CONFLICT DO NOTHING;

    INSERT INTO public.entity_topics (entity_id, topic_id)
      SELECT v_entity_id, t.id FROM public.topics t
       WHERE t.slug = ANY(v_topic_slugs) AND t.merged_into_id IS NULL
      ON CONFLICT DO NOTHING;

    FOREACH lbl IN ARRAY v_new_topics LOOP
      v_topic_id := public.resolve_or_create_topic(lbl);
      INSERT INTO public.entity_topics (entity_id, topic_id)
        VALUES (v_entity_id, v_topic_id) ON CONFLICT DO NOTHING;
    END LOOP;

    SELECT slug INTO v_slug FROM public.entities WHERE id = v_entity_id;

    UPDATE public.submissions
       SET status='approved', reviewed_by=auth.uid(), reviewed_at=NOW(),
           published_entity_id=v_entity_id, review_note=NULLIF(p_payload->>'review_note','')
     WHERE id = p_id;

    RETURN jsonb_build_object('ok',true,'type','entity','id',v_entity_id,'slug',v_slug);

  ELSE
    INSERT INTO public.researchers (
      name, role, research_focus, description,
      notable_papers, source_links,
      place_id, city, country, latitude, longitude, needs_review,
      current_affiliation
    ) VALUES (
      COALESCE(NULLIF(p_payload->>'name',''), s.name),
      COALESCE(NULLIF(p_payload->>'role',''), s.role),
      COALESCE(NULLIF(p_payload->>'research_focus',''), s.research_focus),
      COALESCE(NULLIF(p_payload->>'description',''), s.description),
      COALESCE(p_payload->'notable_papers', s.notable_papers, '[]'::jsonb),
      COALESCE(p_payload->'source_links',   s.source_links,   '[]'::jsonb),
      v_place_id, v_city, v_country,
      NULLIF(p_payload->>'latitude','')::DOUBLE PRECISION,
      NULLIF(p_payload->>'longitude','')::DOUBLE PRECISION,
      -- An unresolved affiliation is the main reason a person needs review.
      (v_aff_entity IS NULL OR v_place_id IS NULL
         OR COALESCE(array_length(v_categories,1),0) = 0),
      COALESCE(NULLIF(p_payload->>'current_affiliation',''), s.current_affiliation)
    ) RETURNING id, slug INTO v_researcher_id, v_slug;

    INSERT INTO public.researcher_categories (researcher_id, category_id)
      SELECT v_researcher_id, x FROM unnest(v_categories) x
      ON CONFLICT DO NOTHING;

    INSERT INTO public.researcher_activities (researcher_id, activity_id, is_primary)
      SELECT v_researcher_id, x, x IS NOT DISTINCT FROM v_primary FROM unnest(v_activities) x
      ON CONFLICT DO NOTHING;

    INSERT INTO public.researcher_topics (researcher_id, topic_id)
      SELECT v_researcher_id, t.id FROM public.topics t
       WHERE t.slug = ANY(v_topic_slugs) AND t.merged_into_id IS NULL
      ON CONFLICT DO NOTHING;

    FOREACH lbl IN ARRAY v_new_topics LOOP
      v_topic_id := public.resolve_or_create_topic(lbl);
      INSERT INTO public.researcher_topics (researcher_id, topic_id)
        VALUES (v_researcher_id, v_topic_id) ON CONFLICT DO NOTHING;
    END LOOP;

    -- The relationship the old entity_id pointer was supposed to be.
    IF v_aff_entity IS NOT NULL THEN
      INSERT INTO public.affiliations (researcher_id, entity_id, role, is_primary)
      VALUES (v_researcher_id, v_aff_entity,
              COALESCE(NULLIF(p_payload->>'role',''), s.role), TRUE)
      ON CONFLICT DO NOTHING;
    END IF;

    UPDATE public.submissions
       SET status='approved', reviewed_by=auth.uid(), reviewed_at=NOW(),
           published_researcher_id=v_researcher_id, review_note=NULLIF(p_payload->>'review_note','')
     WHERE id = p_id;

    RETURN jsonb_build_object('ok',true,'type','researcher','id',v_researcher_id,'slug',v_slug);
  END IF;
END; $fn$;

REVOKE ALL ON FUNCTION public.publish_submission(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_submission(UUID, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ---------------------------------------------
SELECT 'new submission columns' AS check, column_name, data_type
  FROM information_schema.columns
 WHERE table_schema='public' AND table_name='submissions'
   AND column_name IN ('contributor_type_id','primary_activity','activity_ids','category_ids',
                       'topic_slugs','proposed_topics','place_id','address_line','state_region',
                       'postal_code','affiliation_entity_id')
 ORDER BY column_name;

SELECT 'submission FKs' AS check, conname, pg_get_constraintdef(oid)
  FROM pg_constraint
 WHERE conrelid = 'public.submissions'::regclass AND contype = 'f'
 ORDER BY conname;

SELECT 'country autocomplete: net' AS check, * FROM public.search_places('net', 5);
SELECT 'org autocomplete: delft'   AS check, * FROM public.search_organizations('delft', 5);
