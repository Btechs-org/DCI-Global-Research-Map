-- ===================================================================
-- PHASE D.3 — Admin editing writes the relational model.
--
-- The admin forms have been writing `type`, `category`, `risk_level`,
-- `tags`, `country` and `headquarters` directly — the pre-taxonomy fields.
-- So every edit made through the admin panel quietly produced a record
-- that the new filters could not see, and the site drifted a little
-- further out of sync with itself each time.
--
-- These two functions are the write path the forms should have had. Each
-- replaces the record's join rows in the same transaction as the record
-- itself, so a save either lands completely or not at all. Doing it from
-- the browser as four separate statements cannot make that promise.
--
-- Admin-gated, not owner-gated: editing existing records was already
-- open to admins through table grants. Publishing new submissions stays
-- owner-only in publish_submission().
-- ===================================================================
SET search_path = public, extensions;

-- ---------- Shared: replace a record's taxonomy ----------------------
-- Delete-then-insert rather than a diff. The sets are tiny, and "what is
-- on screen is what is stored" is a far easier guarantee to reason about
-- than a partial merge.
CREATE OR REPLACE FUNCTION public.replace_entity_taxonomy(
  p_entity_id  TEXT,
  p_categories TEXT[],
  p_activity   TEXT,
  p_topics     TEXT[],
  p_new_topics TEXT[]
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE lbl TEXT; tid UUID;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  DELETE FROM public.entity_categories WHERE entity_id = p_entity_id;
  INSERT INTO public.entity_categories (entity_id, category_id)
    SELECT p_entity_id, x FROM unnest(COALESCE(p_categories, '{}')) x
    ON CONFLICT DO NOTHING;

  DELETE FROM public.entity_activities WHERE entity_id = p_entity_id;
  IF p_activity IS NOT NULL AND p_activity <> '' THEN
    INSERT INTO public.entity_activities (entity_id, activity_id, is_primary)
      VALUES (p_entity_id, p_activity, TRUE);
  END IF;

  DELETE FROM public.entity_topics WHERE entity_id = p_entity_id;
  INSERT INTO public.entity_topics (entity_id, topic_id)
    SELECT p_entity_id, t.id FROM public.topics t
     WHERE t.slug = ANY(COALESCE(p_topics, '{}')) AND t.merged_into_id IS NULL
    ON CONFLICT DO NOTHING;

  FOREACH lbl IN ARRAY COALESCE(p_new_topics, '{}') LOOP
    tid := public.resolve_or_create_topic(lbl);
    INSERT INTO public.entity_topics (entity_id, topic_id)
      VALUES (p_entity_id, tid) ON CONFLICT DO NOTHING;
  END LOOP;
END; $fn$;

CREATE OR REPLACE FUNCTION public.replace_researcher_taxonomy(
  p_researcher_id UUID,
  p_categories    TEXT[],
  p_activity      TEXT,
  p_topics        TEXT[],
  p_new_topics    TEXT[]
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE lbl TEXT; tid UUID;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  DELETE FROM public.researcher_categories WHERE researcher_id = p_researcher_id;
  INSERT INTO public.researcher_categories (researcher_id, category_id)
    SELECT p_researcher_id, x FROM unnest(COALESCE(p_categories, '{}')) x
    ON CONFLICT DO NOTHING;

  DELETE FROM public.researcher_activities WHERE researcher_id = p_researcher_id;
  IF p_activity IS NOT NULL AND p_activity <> '' THEN
    INSERT INTO public.researcher_activities (researcher_id, activity_id, is_primary)
      VALUES (p_researcher_id, p_activity, TRUE);
  END IF;

  DELETE FROM public.researcher_topics WHERE researcher_id = p_researcher_id;
  INSERT INTO public.researcher_topics (researcher_id, topic_id)
    SELECT p_researcher_id, t.id FROM public.topics t
     WHERE t.slug = ANY(COALESCE(p_topics, '{}')) AND t.merged_into_id IS NULL
    ON CONFLICT DO NOTHING;

  FOREACH lbl IN ARRAY COALESCE(p_new_topics, '{}') LOOP
    tid := public.resolve_or_create_topic(lbl);
    INSERT INTO public.researcher_topics (researcher_id, topic_id)
      VALUES (p_researcher_id, tid) ON CONFLICT DO NOTHING;
  END LOOP;
END; $fn$;

REVOKE ALL ON FUNCTION public.replace_entity_taxonomy(TEXT,TEXT[],TEXT,TEXT[],TEXT[])     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.replace_researcher_taxonomy(UUID,TEXT[],TEXT,TEXT[],TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_entity_taxonomy(TEXT,TEXT[],TEXT,TEXT[],TEXT[])     TO authenticated;
GRANT EXECUTE ON FUNCTION public.replace_researcher_taxonomy(UUID,TEXT[],TEXT,TEXT[],TEXT[]) TO authenticated;

-- ---------- Save an organisation -------------------------------------
-- p_id NULL creates. Legacy columns (`type`, `category`) are preserved on
-- update and defaulted on insert rather than exposed in the form: they are
-- superseded, still read by a few older queries, and due to be dropped in
-- Phase E. `country`, `headquarters` and `risk_level` DO track the new
-- fields, because the map still reads them.
CREATE OR REPLACE FUNCTION public.save_entity(p_id TEXT, p_payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_id TEXT; v_slug TEXT; v_country TEXT; v_city TEXT;
  v_place UUID; v_activity TEXT; v_categories TEXT[];
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  v_place    := NULLIF(p_payload->>'place_id','')::UUID;
  v_city     := NULLIF(p_payload->>'city','');
  v_activity := NULLIF(p_payload->>'activity_id','');
  v_categories := COALESCE(
    (SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(p_payload->'category_ids','[]'::jsonb)) x), '{}');

  SELECT name INTO v_country FROM public.places WHERE id = v_place;

  IF p_id IS NULL OR p_id = '' THEN
    v_id := 'entity-' || (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
                      || '-' || SUBSTR(MD5(RANDOM()::TEXT), 1, 7);
    INSERT INTO public.entities (
      id, name, description, latitude, longitude,
      contributor_type_id, place_id, city, address_line, state_region, postal_code,
      founded, employees, logo, source_links, tags, needs_review,
      country, headquarters, risk_level, category, type
    ) VALUES (
      v_id,
      p_payload->>'name',
      COALESCE(p_payload->>'description',''),
      COALESCE((p_payload->>'latitude')::DOUBLE PRECISION, 0),
      COALESCE((p_payload->>'longitude')::DOUBLE PRECISION, 0),
      NULLIF(p_payload->>'contributor_type_id',''),
      v_place, v_city,
      NULLIF(p_payload->>'address_line',''),
      NULLIF(p_payload->>'state_region',''),
      NULLIF(p_payload->>'postal_code',''),
      NULLIF(p_payload->>'founded','')::INTEGER,
      NULLIF(p_payload->>'employees',''),
      NULLIF(p_payload->>'logo',''),
      COALESCE(p_payload->'source_links','[]'::jsonb),
      '[]'::jsonb,
      COALESCE((p_payload->>'needs_review')::BOOLEAN, FALSE),
      COALESCE(v_country,''),
      NULLIF(concat_ws(', ', v_city, v_country), ''),
      initcap(v_activity),
      'Research Network', 'Research'
    );
  ELSE
    v_id := p_id;
    UPDATE public.entities SET
      name        = p_payload->>'name',
      description = COALESCE(p_payload->>'description', description),
      latitude    = COALESCE((p_payload->>'latitude')::DOUBLE PRECISION,  latitude),
      longitude   = COALESCE((p_payload->>'longitude')::DOUBLE PRECISION, longitude),
      contributor_type_id = NULLIF(p_payload->>'contributor_type_id',''),
      place_id     = v_place,
      city         = v_city,
      address_line = NULLIF(p_payload->>'address_line',''),
      state_region = NULLIF(p_payload->>'state_region',''),
      postal_code  = NULLIF(p_payload->>'postal_code',''),
      founded      = NULLIF(p_payload->>'founded','')::INTEGER,
      employees    = NULLIF(p_payload->>'employees',''),
      logo         = NULLIF(p_payload->>'logo',''),
      source_links = COALESCE(p_payload->'source_links', source_links),
      needs_review = COALESCE((p_payload->>'needs_review')::BOOLEAN, needs_review),
      country      = COALESCE(v_country, country),
      headquarters = COALESCE(NULLIF(concat_ws(', ', v_city, v_country), ''), headquarters),
      risk_level   = COALESCE(initcap(v_activity), risk_level)
    WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Entity not found'; END IF;
  END IF;

  PERFORM public.replace_entity_taxonomy(
    v_id, v_categories, v_activity,
    COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(p_payload->'topic_slugs','[]'::jsonb)) x), '{}'),
    COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(p_payload->'new_topics','[]'::jsonb)) x), '{}')
  );

  SELECT slug INTO v_slug FROM public.entities WHERE id = v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'slug', v_slug);
END; $fn$;

-- ---------- Save a person --------------------------------------------
-- The affiliation is set here too, so "who they work for" stops being a
-- free-text field that agrees with nothing.
CREATE OR REPLACE FUNCTION public.save_researcher(p_id UUID, p_payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_id UUID; v_slug TEXT; v_country TEXT; v_city TEXT;
  v_place UUID; v_activity TEXT; v_categories TEXT[];
  v_aff TEXT; v_aff_role TEXT; v_aff_name TEXT;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  v_place    := NULLIF(p_payload->>'place_id','')::UUID;
  v_city     := NULLIF(p_payload->>'city','');
  v_activity := NULLIF(p_payload->>'activity_id','');
  v_aff      := NULLIF(p_payload->>'affiliation_entity_id','');
  v_aff_role := NULLIF(p_payload->>'role','');
  v_categories := COALESCE(
    (SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(p_payload->'category_ids','[]'::jsonb)) x), '{}');

  SELECT name INTO v_country FROM public.places WHERE id = v_place;
  SELECT name INTO v_aff_name FROM public.entities WHERE id = v_aff;

  IF p_id IS NULL THEN
    INSERT INTO public.researchers (
      name, role, research_focus, description,
      place_id, city, country, latitude, longitude,
      notable_papers, source_links, needs_review, current_affiliation
    ) VALUES (
      p_payload->>'name',
      v_aff_role,
      NULLIF(p_payload->>'research_focus',''),
      NULLIF(p_payload->>'description',''),
      v_place, v_city, v_country,
      NULLIF(p_payload->>'latitude','')::DOUBLE PRECISION,
      NULLIF(p_payload->>'longitude','')::DOUBLE PRECISION,
      COALESCE(p_payload->'notable_papers','[]'::jsonb),
      COALESCE(p_payload->'source_links','[]'::jsonb),
      COALESCE((p_payload->>'needs_review')::BOOLEAN, FALSE),
      COALESCE(v_aff_name, NULLIF(p_payload->>'current_affiliation',''))
    ) RETURNING id INTO v_id;
  ELSE
    v_id := p_id;
    UPDATE public.researchers SET
      name           = p_payload->>'name',
      role           = v_aff_role,
      research_focus = NULLIF(p_payload->>'research_focus',''),
      description    = NULLIF(p_payload->>'description',''),
      place_id       = v_place,
      city           = v_city,
      country        = COALESCE(v_country, country),
      latitude       = NULLIF(p_payload->>'latitude','')::DOUBLE PRECISION,
      longitude      = NULLIF(p_payload->>'longitude','')::DOUBLE PRECISION,
      notable_papers = COALESCE(p_payload->'notable_papers', notable_papers),
      source_links   = COALESCE(p_payload->'source_links',   source_links),
      needs_review   = COALESCE((p_payload->>'needs_review')::BOOLEAN, needs_review),
      current_affiliation = COALESCE(v_aff_name, NULLIF(p_payload->>'current_affiliation',''), current_affiliation)
    WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Researcher not found'; END IF;
  END IF;

  PERFORM public.replace_researcher_taxonomy(
    v_id, v_categories, v_activity,
    COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(p_payload->'topic_slugs','[]'::jsonb)) x), '{}'),
    COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(p_payload->'new_topics','[]'::jsonb)) x), '{}')
  );

  -- One primary affiliation, matching what the form shows. Past posts with
  -- an end date are left alone — this only touches the current one.
  DELETE FROM public.affiliations WHERE researcher_id = v_id AND is_primary AND ended_on IS NULL;
  IF v_aff IS NOT NULL THEN
    INSERT INTO public.affiliations (researcher_id, entity_id, role, is_primary)
    VALUES (v_id, v_aff, v_aff_role, TRUE)
    ON CONFLICT DO NOTHING;
  END IF;

  SELECT slug INTO v_slug FROM public.researchers WHERE id = v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'slug', v_slug);
END; $fn$;

REVOKE ALL ON FUNCTION public.save_entity(TEXT, JSONB)     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_researcher(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_entity(TEXT, JSONB)     TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_researcher(UUID, JSONB) TO authenticated;

-- ---------- One read for the edit form -------------------------------
-- Saves the form four round trips, and guarantees it renders exactly what
-- the save functions will replace.
CREATE OR REPLACE FUNCTION public.contributor_edit_record(p_kind TEXT, p_id TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE result JSONB;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  IF p_kind = 'organization' THEN
    SELECT jsonb_build_object(
      'record', to_jsonb(e),
      'place', (SELECT jsonb_build_object('id', pl.id, 'name', pl.name)
                  FROM public.places pl WHERE pl.id = e.place_id),
      'category_ids', COALESCE((SELECT jsonb_agg(ec.category_id)
                                  FROM public.entity_categories ec WHERE ec.entity_id = e.id), '[]'::jsonb),
      'activity_id', (SELECT ea.activity_id FROM public.entity_activities ea
                       WHERE ea.entity_id = e.id ORDER BY ea.is_primary DESC LIMIT 1),
      'topics', COALESCE((SELECT jsonb_agg(jsonb_build_object('slug', t.slug, 'label', t.label))
                            FROM public.entity_topics et JOIN public.topics t ON t.id = et.topic_id
                           WHERE et.entity_id = e.id), '[]'::jsonb)
    ) INTO result FROM public.entities e WHERE e.id = p_id;
  ELSE
    SELECT jsonb_build_object(
      'record', to_jsonb(r),
      'place', (SELECT jsonb_build_object('id', pl.id, 'name', pl.name)
                  FROM public.places pl WHERE pl.id = r.place_id),
      'category_ids', COALESCE((SELECT jsonb_agg(rc.category_id)
                                  FROM public.researcher_categories rc WHERE rc.researcher_id = r.id), '[]'::jsonb),
      'activity_id', (SELECT ra.activity_id FROM public.researcher_activities ra
                       WHERE ra.researcher_id = r.id ORDER BY ra.is_primary DESC LIMIT 1),
      'topics', COALESCE((SELECT jsonb_agg(jsonb_build_object('slug', t.slug, 'label', t.label))
                            FROM public.researcher_topics rt JOIN public.topics t ON t.id = rt.topic_id
                           WHERE rt.researcher_id = r.id), '[]'::jsonb),
      'affiliation', (SELECT jsonb_build_object('id', en.id, 'name', en.name, 'role', a.role)
                        FROM public.affiliations a JOIN public.entities en ON en.id = a.entity_id
                       WHERE a.researcher_id = r.id AND a.is_primary AND a.ended_on IS NULL LIMIT 1)
    ) INTO result FROM public.researchers r WHERE r.id = p_id::UUID;
  END IF;

  IF result IS NULL THEN RAISE EXCEPTION 'Record not found'; END IF;
  RETURN result;
END; $fn$;

REVOKE ALL ON FUNCTION public.contributor_edit_record(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contributor_edit_record(TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ---------------------------------------------
SELECT 'functions' AS check, proname,
       pg_get_function_identity_arguments(oid) AS args
  FROM pg_proc
 WHERE pronamespace = 'public'::regnamespace
   AND proname IN ('save_entity','save_researcher','replace_entity_taxonomy',
                   'replace_researcher_taxonomy','contributor_edit_record')
 ORDER BY proname;

SELECT 'anon must not execute' AS check, p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('save_entity','save_researcher','contributor_edit_record')
 ORDER BY p.proname;
