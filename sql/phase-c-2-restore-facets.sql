-- ===================================================================
-- PHASE C.2 — Restore contributor_facets().
--
-- C.1 used DROP VIEW ... CASCADE, which silently took every dependent
-- function with it. search_contributors and search_topics were rebuilt;
-- contributor_facets was not, so the filter UI had nothing to render.
-- ===================================================================
SET search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.contributor_facets()
RETURNS JSONB LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'places', (
      SELECT coalesce(jsonb_agg(x ORDER BY kind_rank, cnt DESC, label), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('slug', p.slug, 'label', p.name, 'kind', p.kind,
                                  'count', count(DISTINCT c.id)) AS x,
               CASE p.kind WHEN 'continent' THEN 1 WHEN 'region' THEN 2 ELSE 3 END AS kind_rank,
               count(DISTINCT c.id) AS cnt, p.name AS label
          FROM public.places p
          LEFT JOIN public.place_regions pr ON pr.region_id = p.id
          LEFT JOIN public.contributors c
                 ON (p.kind = 'region'    AND c.place_id = pr.place_id)
                 OR (p.kind = 'country'   AND c.place_id = p.id)
                 OR (p.kind = 'continent' AND c.place_id IN (
                      SELECT ch.id FROM public.places ch WHERE ch.parent_id = p.id))
         GROUP BY p.slug, p.name, p.kind
        HAVING count(DISTINCT c.id) > 0
      ) s
    ),
    'types', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('slug', ct.id, 'label', ct.label, 'count', x.n)
                                ORDER BY ct.sort_order), '[]'::jsonb)
        FROM public.contributor_types ct
        JOIN LATERAL (SELECT count(*) n FROM public.contributors c WHERE c.contributor_type_id = ct.id) x ON TRUE
       WHERE x.n > 0
    ),
    'categories', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('slug', rc.id, 'label', rc.label, 'count', x.n)
                                ORDER BY rc.sort_order), '[]'::jsonb)
        FROM public.research_categories rc
        JOIN LATERAL (SELECT count(*) n FROM public.contributors c WHERE rc.id = ANY(c.category_ids)) x ON TRUE
       WHERE x.n > 0
    ),
    'activities', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('slug', a.id, 'label', a.label,
                                                   'color', a.color, 'count', x.n)
                                ORDER BY a.sort_order), '[]'::jsonb)
        FROM public.activities a
        JOIN LATERAL (SELECT count(*) n FROM public.contributors c WHERE a.id = ANY(c.activity_ids)) x ON TRUE
       WHERE x.n > 0
    ),
    'topics', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('slug', t.slug, 'label', t.label, 'count', x.n)
                                ORDER BY x.n DESC, t.label), '[]'::jsonb)
        FROM public.topics t
        JOIN LATERAL (SELECT count(*) n FROM public.contributors c WHERE t.slug = ANY(c.topic_slugs)) x ON TRUE
       WHERE t.status = 'approved' AND t.merged_into_id IS NULL AND x.n > 0
    )
  );
$$;
GRANT EXECUTE ON FUNCTION public.contributor_facets() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Guard against this recurring: list anything that depends on the view.
SELECT 'depends on contributors view' AS check, p.proname AS function_name
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND pg_get_functiondef(p.oid) ILIKE '%public.contributors%'
 ORDER BY p.proname;

SELECT 'facet counts' AS check,
       jsonb_array_length(public.contributor_facets()->'places')     AS places,
       jsonb_array_length(public.contributor_facets()->'types')      AS types,
       jsonb_array_length(public.contributor_facets()->'categories') AS categories,
       jsonb_array_length(public.contributor_facets()->'activities') AS activities,
       jsonb_array_length(public.contributor_facets()->'topics')     AS topics;
