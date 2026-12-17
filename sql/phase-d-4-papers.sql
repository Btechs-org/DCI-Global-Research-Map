-- ===================================================================
-- PHASE D.4 — Notable papers become title + link.
--
-- `notable_papers` was an array of bare strings, some of them titles and
-- some of them raw URLs, sitting next to a separate `source_links` array.
-- Nothing connected the two, so a paper's title and the link to that paper
-- were stored as unrelated facts and the title could never be clickable.
--
-- Each entry becomes {"title": ..., "url": ...}.
--
-- Migration pairs them positionally, as specified: the first title takes
-- the first source link, the second the second, and so on. Links beyond the
-- number of papers stay in source_links; papers beyond the number of links
-- keep a null url and render as plain text until someone supplies one.
--
-- The original arrays are snapshotted into *_legacy columns first. The
-- positional pairing is an assumption about data that was never entered
-- with that rule in mind, so it needs to be reversible — Phase E drops the
-- snapshots once the result has been eyeballed.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. Snapshot before touching anything ---------------------
ALTER TABLE public.researchers ADD COLUMN IF NOT EXISTS notable_papers_legacy JSONB;
ALTER TABLE public.researchers ADD COLUMN IF NOT EXISTS source_links_legacy   JSONB;

UPDATE public.researchers
   SET notable_papers_legacy = COALESCE(notable_papers, '[]'::jsonb),
       source_links_legacy   = COALESCE(source_links,   '[]'::jsonb)
 WHERE notable_papers_legacy IS NULL;

-- ---------- 2. Helpers ------------------------------------------------
-- A bare URL is a poor title, but it is better than a blank one. Uses the
-- last meaningful path segment, falling back to the host.
CREATE OR REPLACE FUNCTION public.title_from_url(p_url TEXT)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $fn$
DECLARE stripped TEXT; host TEXT; seg TEXT;
BEGIN
  IF p_url IS NULL OR p_url = '' THEN RETURN NULL; END IF;
  stripped := regexp_replace(p_url, '^https?://(www\.)?', '');
  stripped := regexp_replace(stripped, '[?#].*$', '');
  stripped := regexp_replace(stripped, '/+$', '');
  host := split_part(stripped, '/', 1);

  SELECT x INTO seg
    FROM regexp_split_to_table(stripped, '/') AS x
   WHERE x <> '' AND x <> host AND x !~ '^\d+$'
   ORDER BY length(x) DESC
   LIMIT 1;

  IF seg IS NULL THEN RETURN host; END IF;
  seg := regexp_replace(seg, '\.(pdf|html?|php|aspx?)$', '', 'i');
  seg := btrim(regexp_replace(seg, '[-_+]+', ' ', 'g'));
  RETURN CASE WHEN seg = '' THEN host ELSE initcap(seg) END;
END; $fn$;

-- Accepts either shape and always returns the object form, so a client that
-- has not been redeployed yet cannot write the old shape back in.
CREATE OR REPLACE FUNCTION public.normalize_papers(p_papers JSONB)
RETURNS JSONB LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT COALESCE(jsonb_agg(entry ORDER BY ord), '[]'::jsonb)
    FROM (
      SELECT ord,
             CASE
               WHEN jsonb_typeof(value) = 'object' THEN
                 jsonb_build_object(
                   'title', NULLIF(btrim(COALESCE(value->>'title', '')), ''),
                   'url',   CASE WHEN value->>'url' ~ '^https?://' THEN btrim(value->>'url') END)
               WHEN value #>> '{}' ~ '^https?://' THEN
                 jsonb_build_object('title', public.title_from_url(value #>> '{}'),
                                    'url',   btrim(value #>> '{}'))
               ELSE
                 jsonb_build_object('title', NULLIF(btrim(value #>> '{}'), ''), 'url', NULL)
             END AS entry
        FROM jsonb_array_elements(COALESCE(p_papers, '[]'::jsonb)) WITH ORDINALITY AS t(value, ord)
    ) s
   WHERE entry->>'title' IS NOT NULL;
$$;
GRANT EXECUTE ON FUNCTION public.title_from_url(TEXT)   TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.normalize_papers(JSONB) TO anon, authenticated;

-- ---------- 3. Pair titles with links, by position -------------------
WITH src AS (
  SELECT id,
         COALESCE(notable_papers_legacy, '[]'::jsonb) AS papers,
         COALESCE(source_links_legacy,   '[]'::jsonb) AS links
    FROM public.researchers
),
paired AS (
  SELECT s.id,
         COALESCE(jsonb_agg(
           jsonb_build_object(
             'title', CASE WHEN p.value ~ '^https?://' AND s.links ->> (p.ord - 1)::int IS NOT NULL
                           THEN public.title_from_url(p.value)
                           WHEN p.value ~ '^https?://' THEN public.title_from_url(p.value)
                           ELSE btrim(p.value) END,
             -- The positional link wins; a paper that is itself a URL falls
             -- back to using itself.
             'url', COALESCE(
                      CASE WHEN s.links ->> (p.ord - 1)::int ~ '^https?://'
                           THEN s.links ->> (p.ord - 1)::int END,
                      CASE WHEN p.value ~ '^https?://' THEN btrim(p.value) END)
           ) ORDER BY p.ord
         ) FILTER (WHERE btrim(COALESCE(p.value, '')) <> ''), '[]'::jsonb) AS papers
    FROM src s
    LEFT JOIN LATERAL jsonb_array_elements_text(s.papers) WITH ORDINALITY AS p(value, ord) ON TRUE
   GROUP BY s.id
),
leftover AS (
  -- Links a paper has taken over are no longer listed under Sources; the
  -- rest stay exactly where they were.
  SELECT s.id,
         COALESCE(jsonb_agg(l.value ORDER BY l.ord)
                  FILTER (WHERE l.ord > jsonb_array_length(s.papers)), '[]'::jsonb) AS links
    FROM src s
    LEFT JOIN LATERAL jsonb_array_elements_text(s.links) WITH ORDINALITY AS l(value, ord) ON TRUE
   GROUP BY s.id, s.papers
)
UPDATE public.researchers r
   SET notable_papers = public.normalize_papers(paired.papers),
       source_links   = leftover.links
  FROM paired, leftover
 WHERE r.id = paired.id AND r.id = leftover.id;

-- ---------- 4. The submission queue carries the same shape -----------
CREATE OR REPLACE FUNCTION public.validate_submission_taxonomy()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $fn$
DECLARE bad TEXT;
BEGIN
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

  -- Papers arrive as {title, url}. Normalising here rather than trusting the
  -- form means a stale client cannot write the old shape, and a url that is
  -- not http(s) is dropped rather than rendered as a link.
  NEW.notable_papers := public.normalize_papers(NEW.notable_papers);
  IF jsonb_array_length(NEW.notable_papers) > 20 THEN
    RAISE EXCEPTION 'At most 20 notable papers';
  END IF;
  SELECT x INTO bad FROM jsonb_array_elements(NEW.notable_papers) e
    CROSS JOIN LATERAL (SELECT e->>'title') AS y(x)
   WHERE char_length(x) > 300 LIMIT 1;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'Paper titles must be under 300 characters'; END IF;

  IF NEW.submission_type = 'researcher' THEN
    NEW.address_line := NULL; NEW.postal_code := NULL;
  END IF;

  RETURN NEW;
END; $fn$;

-- ---------- 5. Write paths normalise too ------------------------------
CREATE OR REPLACE FUNCTION public.save_researcher(p_id UUID, p_payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
  v_id UUID; v_slug TEXT; v_country TEXT; v_city TEXT;
  v_place UUID; v_activity TEXT; v_categories TEXT[];
  v_aff TEXT; v_aff_role TEXT; v_aff_name TEXT; v_papers JSONB;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  v_place    := NULLIF(p_payload->>'place_id','')::UUID;
  v_city     := NULLIF(p_payload->>'city','');
  v_activity := NULLIF(p_payload->>'activity_id','');
  v_aff      := NULLIF(p_payload->>'affiliation_entity_id','');
  v_aff_role := NULLIF(p_payload->>'role','');
  v_papers   := public.normalize_papers(p_payload->'notable_papers');
  v_categories := COALESCE(
    (SELECT array_agg(x) FROM jsonb_array_elements_text(COALESCE(p_payload->'category_ids','[]'::jsonb)) x), '{}');

  SELECT name INTO v_country FROM public.places   WHERE id = v_place;
  SELECT name INTO v_aff_name FROM public.entities WHERE id = v_aff;

  IF p_id IS NULL THEN
    INSERT INTO public.researchers (
      name, role, research_focus, description,
      place_id, city, country, latitude, longitude,
      notable_papers, source_links, needs_review, current_affiliation
    ) VALUES (
      p_payload->>'name', v_aff_role,
      NULLIF(p_payload->>'research_focus',''),
      NULLIF(p_payload->>'description',''),
      v_place, v_city, v_country,
      NULLIF(p_payload->>'latitude','')::DOUBLE PRECISION,
      NULLIF(p_payload->>'longitude','')::DOUBLE PRECISION,
      v_papers,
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
      notable_papers = v_papers,
      source_links   = COALESCE(p_payload->'source_links', source_links),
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

  DELETE FROM public.affiliations WHERE researcher_id = v_id AND is_primary AND ended_on IS NULL;
  IF v_aff IS NOT NULL THEN
    INSERT INTO public.affiliations (researcher_id, entity_id, role, is_primary)
    VALUES (v_id, v_aff, v_aff_role, TRUE) ON CONFLICT DO NOTHING;
  END IF;

  SELECT slug INTO v_slug FROM public.researchers WHERE id = v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'slug', v_slug);
END; $fn$;

REVOKE ALL ON FUNCTION public.save_researcher(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_researcher(UUID, JSONB) TO authenticated;

-- ---------- 6. Publications for an organisation ----------------------
-- Institutions have no papers of their own. Their page shows the work of
-- the people affiliated with them, attributed — so it stays correct as
-- researchers are edited, with no second field to keep in sync.
CREATE OR REPLACE FUNCTION public.entity_publications(p_entity_id TEXT)
RETURNS TABLE (title TEXT, url TEXT, author_name TEXT, author_slug TEXT)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT p->>'title', p->>'url', r.name, r.slug
    FROM public.affiliations a
    JOIN public.researchers r ON r.id = a.researcher_id
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers, '[]'::jsonb)) p
   WHERE a.entity_id = p_entity_id
     AND p->>'title' IS NOT NULL
   ORDER BY r.name, p->>'title';
$$;
GRANT EXECUTE ON FUNCTION public.entity_publications(TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ---------------------------------------------
-- Read this before trusting the pairing: it is an assumption about data
-- that was not entered with it in mind.
SELECT 'papers before -> after' AS check,
       r.name,
       jsonb_array_length(r.notable_papers_legacy) AS was_papers,
       jsonb_array_length(r.source_links_legacy)   AS was_links,
       jsonb_array_length(r.notable_papers)        AS now_papers,
       jsonb_array_length(r.source_links)          AS now_links
  FROM public.researchers r
 WHERE jsonb_array_length(r.notable_papers_legacy) > 0
 ORDER BY r.name;

SELECT 'linked papers' AS check, r.name, p->>'title' AS title, p->>'url' AS url
  FROM public.researchers r
  CROSS JOIN LATERAL jsonb_array_elements(r.notable_papers) p
 ORDER BY r.name
 LIMIT 40;

SELECT 'unlinked papers' AS check, count(*) AS n
  FROM public.researchers r
  CROSS JOIN LATERAL jsonb_array_elements(r.notable_papers) p
 WHERE p->>'url' IS NULL;
