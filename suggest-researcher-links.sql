-- ===================================================================
-- Which unlinked researchers could be attached to an existing entity?
--
-- Exact name matching found nothing, because affiliations are written
-- differently from entity names ("KIT" vs "Karlsruhe Institute of
-- Technology (KIT)"). Trigram similarity catches those near-misses.
--
-- REPORT ONLY — changes nothing. Auto-linking on a fuzzy score would
-- attach people to the wrong institution, which is worse than no link.
-- ===================================================================
CREATE EXTENSION IF NOT EXISTS pg_trgm;

WITH unlinked AS (
  SELECT id, name, slug, current_affiliation, country
    FROM public.researchers
   WHERE (entity_id IS NULL OR entity_id = ''
          OR NOT EXISTS (SELECT 1 FROM public.entities e WHERE e.id = researchers.entity_id))
),
scored AS (
  SELECT u.name AS researcher, u.current_affiliation, u.country,
         e.name AS best_entity_match, e.id AS entity_id,
         round(similarity(
           lower(public.immutable_unaccent(coalesce(u.current_affiliation,''))),
           lower(public.immutable_unaccent(e.name))
         )::numeric, 2) AS score,
         row_number() OVER (
           PARTITION BY u.id
           ORDER BY similarity(
             lower(public.immutable_unaccent(coalesce(u.current_affiliation,''))),
             lower(public.immutable_unaccent(e.name))) DESC
         ) AS rk
    FROM unlinked u CROSS JOIN public.entities e
)
SELECT 'suggestion' AS check, researcher, current_affiliation, best_entity_match, score,
       CASE WHEN score >= 0.45 THEN 'likely'
            WHEN score >= 0.25 THEN 'maybe'
            ELSE 'no match — institution is probably not on the map' END AS verdict
  FROM scored
 WHERE rk = 1
 ORDER BY score DESC;

-- Institutions named by researchers that have no entity at all. Each is a
-- candidate for adding to the map, if it belongs to the network.
SELECT 'affiliation with no entity' AS check,
       current_affiliation, count(*) AS researchers
  FROM public.researchers r
 WHERE (entity_id IS NULL OR entity_id = '')
   AND current_affiliation IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.entities e
      WHERE similarity(lower(e.name), lower(r.current_affiliation)) >= 0.45)
 GROUP BY current_affiliation
 ORDER BY researchers DESC, current_affiliation;
