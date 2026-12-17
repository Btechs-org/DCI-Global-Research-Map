-- ===================================================================
-- PHASE B.3 — Complete region coverage
--
-- B.2 left US/Canada entities in no region at all, so a region filter
-- would silently hide half the map. Adding Northern America closes it.
-- Note this is distinct from the *continent* North America, which also
-- contains Mexico, Central America and the Caribbean.
-- ===================================================================
SET search_path = public, extensions;

INSERT INTO public.places (kind, name, slug) VALUES
  ('region','Northern America','northern-america'),
  ('region','Oceania & Pacific','oceania-pacific')
ON CONFLICT (slug) DO NOTHING;

WITH r AS (SELECT id, slug FROM public.places WHERE kind='region'),
     c AS (SELECT id, iso_code FROM public.places WHERE kind='country')
INSERT INTO public.place_regions (place_id, region_id)
SELECT c.id, r.id
  FROM (VALUES
    ('northern-america', ARRAY['US','CA']),
    ('oceania-pacific',  ARRAY['AU','NZ','FJ','PG','SB','VU','WS','TO','TV','KI','MH','FM','NR','PW'])
  ) AS v(region_slug, isos)
  JOIN r ON r.slug = v.region_slug
  JOIN c ON c.iso_code = ANY(v.isos)
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- Every entity should now fall in exactly one region.
SELECT 'coverage' AS check,
       count(*) FILTER (WHERE pr.region_id IS NOT NULL) AS in_a_region,
       count(*) FILTER (WHERE pr.region_id IS NULL)     AS orphaned,
       count(*) AS total
  FROM public.entities e
  LEFT JOIN public.place_regions pr ON pr.place_id = e.place_id;

SELECT 'entities by region' AS check, r.name AS region, count(DISTINCT e.id) AS n
  FROM public.entities e
  JOIN public.place_regions pr ON pr.place_id = e.place_id
  JOIN public.places r ON r.id = pr.region_id
 GROUP BY r.name ORDER BY n DESC, r.name;
