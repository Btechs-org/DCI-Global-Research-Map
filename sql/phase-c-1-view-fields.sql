-- ===================================================================
-- PHASE C.1 — Widen the contributors view.
--
-- The cards already render Entity and Researcher shapes. Rather than
-- rewrite them, the view carries the fields they need so one query can
-- feed the whole grid. Legacy columns (type, risk_level, tags) are
-- included so nothing breaks before Phase E drops them.
-- ===================================================================
SET search_path = public, extensions;

DROP VIEW IF EXISTS public.contributors CASCADE;

CREATE VIEW public.contributors AS
SELECT
  e.id::text AS id, 'organization'::text AS kind,
  e.slug, e.name, e.description,
  e.latitude, e.longitude,
  e.place_id, e.city, e.country, e.state_region, e.headquarters,
  e.contributor_type_id, ct.label AS contributor_type_label,
  e.founded, e.employees, e.logo, e.source_links,
  e.type AS legacy_type, e.category AS legacy_category, e.risk_level AS legacy_risk_level, e.tags,
  NULL::text AS role, NULL::text AS research_focus, NULL::jsonb AS notable_papers,
  (SELECT ea.activity_id FROM public.entity_activities ea
    WHERE ea.entity_id = e.id AND ea.is_primary LIMIT 1) AS primary_activity,
  ARRAY(SELECT ea.activity_id FROM public.entity_activities ea WHERE ea.entity_id = e.id) AS activity_ids,
  ARRAY(SELECT ec.category_id FROM public.entity_categories ec WHERE ec.entity_id = e.id) AS category_ids,
  ARRAY(SELECT t.slug FROM public.entity_topics et JOIN public.topics t ON t.id = et.topic_id
         WHERE et.entity_id = e.id) AS topic_slugs,
  ARRAY(SELECT t.label FROM public.entity_topics et JOIN public.topics t ON t.id = et.topic_id
         WHERE et.entity_id = e.id) AS topic_labels,
  cn.name AS country_name, cont.name AS continent_name,
  ARRAY(SELECT rg.name FROM public.place_regions pr JOIN public.places rg ON rg.id = pr.region_id
         WHERE pr.place_id = e.place_id) AS region_names,
  e.needs_review, e.created_at
FROM public.entities e
LEFT JOIN public.contributor_types ct ON ct.id = e.contributor_type_id
LEFT JOIN public.places cn   ON cn.id = e.place_id
LEFT JOIN public.places cont ON cont.id = cn.parent_id

UNION ALL

SELECT
  r.id::text, 'researcher',
  r.slug, r.name, coalesce(r.description, r.research_focus),
  coalesce(r.latitude, org.latitude), coalesce(r.longitude, org.longitude),
  r.place_id, r.city, r.country, NULL, org.name,
  NULL, NULL,
  NULL::integer, NULL::text, NULL::text, r.source_links,
  'Researcher', NULL, NULL, NULL::jsonb,
  r.role, r.research_focus, r.notable_papers,
  (SELECT ra.activity_id FROM public.researcher_activities ra
    WHERE ra.researcher_id = r.id AND ra.is_primary LIMIT 1),
  ARRAY(SELECT ra.activity_id FROM public.researcher_activities ra WHERE ra.researcher_id = r.id),
  ARRAY(SELECT rc.category_id FROM public.researcher_categories rc WHERE rc.researcher_id = r.id),
  ARRAY(SELECT t.slug  FROM public.researcher_topics rt JOIN public.topics t ON t.id = rt.topic_id WHERE rt.researcher_id = r.id),
  ARRAY(SELECT t.label FROM public.researcher_topics rt JOIN public.topics t ON t.id = rt.topic_id WHERE rt.researcher_id = r.id),
  cn.name, cont.name,
  ARRAY(SELECT rg.name FROM public.place_regions pr JOIN public.places rg ON rg.id = pr.region_id
         WHERE pr.place_id = r.place_id),
  r.needs_review, r.created_at
FROM public.researchers r
LEFT JOIN LATERAL (
  SELECT e2.name, e2.latitude, e2.longitude
    FROM public.affiliations a JOIN public.entities e2 ON e2.id = a.entity_id
   WHERE a.researcher_id = r.id AND a.is_primary LIMIT 1
) org ON TRUE
LEFT JOIN public.places cn   ON cn.id = r.place_id
LEFT JOIN public.places cont ON cont.id = cn.parent_id;

GRANT SELECT ON public.contributors TO anon, authenticated;

-- CASCADE dropped these with the view; recreate unchanged.
CREATE OR REPLACE FUNCTION public.search_contributors(
  p_search TEXT DEFAULT NULL, p_kind TEXT DEFAULT NULL, p_place TEXT DEFAULT NULL,
  p_type TEXT DEFAULT NULL, p_categories TEXT[] DEFAULT NULL,
  p_activities TEXT[] DEFAULT NULL, p_topics TEXT[] DEFAULT NULL
) RETURNS SETOF public.contributors LANGUAGE sql STABLE AS $$
  SELECT c.* FROM public.contributors c
   WHERE (p_kind IS NULL OR c.kind = p_kind)
     AND (p_type IS NULL OR c.contributor_type_id = p_type)
     AND (p_categories IS NULL OR c.category_ids && p_categories)
     AND (p_activities IS NULL OR c.activity_ids && p_activities)
     AND (p_topics IS NULL OR c.topic_slugs && p_topics)
     AND (p_place IS NULL OR c.place_id IN (SELECT id FROM public.place_ids_for(p_place)))
     AND (p_search IS NULL OR p_search = ''
          OR c.name ILIKE '%'||p_search||'%'
          OR c.description ILIKE '%'||p_search||'%'
          OR EXISTS (SELECT 1 FROM unnest(c.topic_labels) tl WHERE tl ILIKE '%'||p_search||'%'))
   ORDER BY CASE WHEN p_search IS NOT NULL AND c.name ILIKE p_search THEN 0 ELSE 1 END, c.name;
$$;
REVOKE ALL ON FUNCTION public.search_contributors(TEXT,TEXT,TEXT,TEXT,TEXT[],TEXT[],TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_contributors(TEXT,TEXT,TEXT,TEXT,TEXT[],TEXT[],TEXT[]) TO anon, authenticated;

-- Topic autocomplete for the submission form: approved topics only,
-- ranked by exact match then usage.
CREATE OR REPLACE FUNCTION public.search_topics(p_q TEXT, p_limit INT DEFAULT 10)
RETURNS TABLE (slug TEXT, label TEXT, source TEXT, usage_count BIGINT)
LANGUAGE sql STABLE AS $$
  SELECT t.slug, t.label, t.source,
         (SELECT count(*) FROM public.entity_topics et WHERE et.topic_id = t.id)
       + (SELECT count(*) FROM public.researcher_topics rt WHERE rt.topic_id = t.id) AS usage_count
    FROM public.topics t
   WHERE t.status = 'approved' AND t.merged_into_id IS NULL
     AND (p_q IS NULL OR p_q = ''
          OR t.label ILIKE '%'||p_q||'%'
          OR EXISTS (SELECT 1 FROM public.topic_aliases a WHERE a.topic_id = t.id AND a.alias ILIKE '%'||p_q||'%'))
   ORDER BY CASE WHEN lower(t.label) = lower(p_q) THEN 0
                 WHEN t.label ILIKE p_q||'%'      THEN 1 ELSE 2 END,
            t.source = 'canonical' DESC, usage_count DESC, t.label
   LIMIT p_limit;
$$;
GRANT EXECUTE ON FUNCTION public.search_topics(TEXT,INT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

SELECT 'view columns' AS check, count(*) FROM information_schema.columns WHERE table_name='contributors';
SELECT 'sample' AS check, kind, name, continent_name, array_to_string(region_names,', ') AS regions,
       primary_activity, array_to_string(topic_labels,', ') AS topics
  FROM public.contributors WHERE kind='organization' ORDER BY name LIMIT 4;
SELECT 'topic autocomplete: light' AS check, * FROM public.search_topics('light');
