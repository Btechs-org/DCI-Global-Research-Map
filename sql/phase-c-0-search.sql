-- ===================================================================
-- PHASE C.0 — One queryable surface for both contributor kinds.
--
-- People and organisations stay in separate tables (their attributes
-- genuinely differ), but filtering and search should not care which is
-- which. This view unions them with their taxonomy pre-joined, and
-- search_contributors() does the filtering in Postgres rather than
-- shipping every row to the browser to be filtered there.
-- ===================================================================
SET search_path = public, extensions;

CREATE OR REPLACE VIEW public.contributors AS
SELECT
  e.id::text                              AS id,
  'organization'                          AS kind,
  e.slug, e.name, e.description,
  e.latitude, e.longitude,
  e.place_id, e.city, e.country,
  e.contributor_type_id,
  ct.label                                AS contributor_type_label,
  (SELECT ea.activity_id FROM public.entity_activities ea
    WHERE ea.entity_id = e.id AND ea.is_primary LIMIT 1) AS primary_activity,
  ARRAY(SELECT ea.activity_id FROM public.entity_activities ea WHERE ea.entity_id = e.id) AS activity_ids,
  ARRAY(SELECT ec.category_id FROM public.entity_categories ec WHERE ec.entity_id = e.id) AS category_ids,
  ARRAY(SELECT t.slug FROM public.entity_topics et JOIN public.topics t ON t.id = et.topic_id
         WHERE et.entity_id = e.id) AS topic_slugs,
  e.needs_review, e.created_at
FROM public.entities e
LEFT JOIN public.contributor_types ct ON ct.id = e.contributor_type_id
UNION ALL
SELECT
  r.id::text, 'researcher',
  r.slug, r.name, coalesce(r.description, r.research_focus),
  coalesce(r.latitude,  org.latitude),
  coalesce(r.longitude, org.longitude),
  r.place_id, r.city, r.country,
  NULL, NULL,
  (SELECT ra.activity_id FROM public.researcher_activities ra
    WHERE ra.researcher_id = r.id AND ra.is_primary LIMIT 1),
  ARRAY(SELECT ra.activity_id FROM public.researcher_activities ra WHERE ra.researcher_id = r.id),
  ARRAY(SELECT rc.category_id FROM public.researcher_categories rc WHERE rc.researcher_id = r.id),
  ARRAY(SELECT t.slug FROM public.researcher_topics rt JOIN public.topics t ON t.id = rt.topic_id
         WHERE rt.researcher_id = r.id),
  r.needs_review, r.created_at
FROM public.researchers r
-- A person with no coordinates inherits their primary institution's.
LEFT JOIN LATERAL (
  SELECT e2.latitude, e2.longitude
    FROM public.affiliations a JOIN public.entities e2 ON e2.id = a.entity_id
   WHERE a.researcher_id = r.id AND a.is_primary LIMIT 1
) org ON TRUE;

GRANT SELECT ON public.contributors TO anon, authenticated;

-- Filtering in the database. Every argument is optional; NULL means "any".
-- p_place accepts a continent, region or country slug indifferently.
CREATE OR REPLACE FUNCTION public.search_contributors(
  p_search      TEXT    DEFAULT NULL,
  p_kind        TEXT    DEFAULT NULL,
  p_place       TEXT    DEFAULT NULL,
  p_type        TEXT    DEFAULT NULL,
  p_categories  TEXT[]  DEFAULT NULL,
  p_activities  TEXT[]  DEFAULT NULL,
  p_topics      TEXT[]  DEFAULT NULL
)
RETURNS SETOF public.contributors
LANGUAGE sql STABLE AS $$
  SELECT c.* FROM public.contributors c
   WHERE (p_kind IS NULL OR c.kind = p_kind)
     AND (p_type IS NULL OR c.contributor_type_id = p_type)
     AND (p_categories IS NULL OR c.category_ids && p_categories)
     AND (p_activities IS NULL OR c.activity_ids && p_activities)
     AND (p_topics     IS NULL OR c.topic_slugs  && p_topics)
     AND (p_place IS NULL OR c.place_id IN (SELECT id FROM public.place_ids_for(p_place)))
     AND (
       p_search IS NULL OR p_search = '' OR
       c.name ILIKE '%' || p_search || '%' OR
       c.description ILIKE '%' || p_search || '%' OR
       EXISTS (SELECT 1 FROM unnest(c.topic_slugs) s WHERE s ILIKE '%' || public.slugify(p_search) || '%')
     )
   ORDER BY
     -- Exact name matches first, then everything else alphabetically.
     CASE WHEN p_search IS NOT NULL AND c.name ILIKE p_search THEN 0 ELSE 1 END,
     c.name;
$$;

REVOKE ALL ON FUNCTION public.search_contributors(TEXT,TEXT,TEXT,TEXT,TEXT[],TEXT[],TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_contributors(TEXT,TEXT,TEXT,TEXT,TEXT[],TEXT[],TEXT[]) TO anon, authenticated;

-- Facet counts, so filter dropdowns can show "Europe (6)" and hide empties.
CREATE OR REPLACE FUNCTION public.contributor_facets()
RETURNS JSONB LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'places', (
      SELECT jsonb_agg(x ORDER BY x->>'kind', x->>'label')
        FROM (
          SELECT jsonb_build_object('slug', p.slug, 'label', p.name, 'kind', p.kind,
                                    'count', count(DISTINCT c.id)) AS x
            FROM public.places p
            LEFT JOIN public.place_regions pr ON pr.region_id = p.id
            LEFT JOIN public.contributors c
                   ON (p.kind = 'region'   AND c.place_id = pr.place_id)
                   OR (p.kind = 'country'  AND c.place_id = p.id)
                   OR (p.kind = 'continent' AND c.place_id IN (
                        SELECT id FROM public.places ch WHERE ch.parent_id = p.id))
           GROUP BY p.slug, p.name, p.kind
          HAVING count(DISTINCT c.id) > 0
        ) s
    ),
    'types', (
      SELECT jsonb_agg(jsonb_build_object('slug', ct.id, 'label', ct.label, 'count', n) ORDER BY ct.sort_order)
        FROM public.contributor_types ct
        JOIN LATERAL (SELECT count(*) n FROM public.contributors c WHERE c.contributor_type_id = ct.id) x ON TRUE
       WHERE n > 0
    ),
    'categories', (
      SELECT jsonb_agg(jsonb_build_object('slug', rc.id, 'label', rc.label, 'count', n) ORDER BY rc.sort_order)
        FROM public.research_categories rc
        JOIN LATERAL (SELECT count(*) n FROM public.contributors c WHERE rc.id = ANY(c.category_ids)) x ON TRUE
       WHERE n > 0
    ),
    'activities', (
      SELECT jsonb_agg(jsonb_build_object('slug', a.id, 'label', a.label, 'color', a.color, 'count', n) ORDER BY a.sort_order)
        FROM public.activities a
        JOIN LATERAL (SELECT count(*) n FROM public.contributors c WHERE a.id = ANY(c.activity_ids)) x ON TRUE
    ),
    'topics', (
      SELECT jsonb_agg(jsonb_build_object('slug', t.slug, 'label', t.label, 'count', n) ORDER BY n DESC, t.label)
        FROM public.topics t
        JOIN LATERAL (SELECT count(*) n FROM public.contributors c WHERE t.slug = ANY(c.topic_slugs)) x ON TRUE
       WHERE t.status = 'approved' AND n > 0
    )
  );
$$;
GRANT EXECUTE ON FUNCTION public.contributor_facets() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ----------
SELECT 'contributors' AS check, kind, count(*) FROM public.contributors GROUP BY kind;
SELECT 'filter: europe' AS check, count(*) FROM public.search_contributors(NULL,NULL,'europe');
SELECT 'filter: latin-america' AS check, count(*) FROM public.search_contributors(NULL,NULL,'latin-america');
SELECT 'filter: cryptography' AS check, count(*) FROM public.search_contributors(NULL,NULL,NULL,NULL,ARRAY['cryptography']);
SELECT 'filter: lightning topic' AS check, count(*) FROM public.search_contributors(NULL,NULL,NULL,NULL,NULL,NULL,ARRAY['lightning-network']);
SELECT 'search: bitcoin' AS check, count(*) FROM public.search_contributors('bitcoin');
