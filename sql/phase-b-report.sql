-- ===================================================================
-- PHASE B — REVIEW REPORT. Read-only, changes nothing.
--
-- Two things cannot be backfilled mechanically:
--   1. `type` -> contributor_type, where "Public" is ambiguous.
--   2. research_categories, which no existing column records at all.
-- This prints what needs a decision, with a suggestion per row.
-- ===================================================================

-- 1. Every institution, its current classification, and a proposed
--    contributor type. Rows marked CONFIRM need a human.
SELECT 'contributor type' AS review,
       e.name,
       e.type       AS current_type,
       e.category   AS current_category,
       e.risk_level AS current_focus,
       CASE
         WHEN e.type = 'Academic'    THEN 'university'
         WHEN e.type = 'Research'    THEN 'institute'
         WHEN e.type = 'Educational' THEN 'university'
         WHEN e.type = 'Public'      THEN 'nonprofit?  CONFIRM'
         ELSE 'CONFIRM'
       END AS proposed,
       coalesce(array_to_string(ARRAY(
         SELECT jsonb_array_elements_text(e.tags)), ', '), '') AS tags
  FROM public.entities e
 ORDER BY e.type, e.name;

-- 2. Tag disposition. Every tag, and where it goes.
SELECT 'tag disposition' AS review, tag, count(*) AS n,
       CASE
         WHEN lower(tag) IN ('usa','africa','brazil','united states','uganda')      THEN 'DROP — superseded by places'
         WHEN lower(tag) IN ('university')                                          THEN 'DROP — superseded by contributor type'
         WHEN lower(tag) IN ('dci global')                                          THEN 'DROP — per your decision'
         WHEN lower(tag) IN ('research','education','adoption','development')       THEN 'DROP — superseded by activities'
         ELSE 'KEEP — becomes a canonical topic'
       END AS disposition
  FROM public.entities, jsonb_array_elements_text(coalesce(tags,'[]'::jsonb)) AS tag
 GROUP BY tag ORDER BY disposition, n DESC, tag;

-- 3. Institutions that will be auto-created from unlinked affiliations,
--    with the country inferred from the researcher.
SELECT 'will auto-create' AS review,
       r.current_affiliation AS institution,
       count(*) AS researchers,
       string_agg(DISTINCT r.country, ', ') AS inferred_country
  FROM public.researchers r
 WHERE r.current_affiliation IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.entities e WHERE e.id = r.entity_id)
 GROUP BY r.current_affiliation
 ORDER BY researchers DESC, institution;

-- 4. Coverage of the fields that WILL backfill cleanly.
SELECT 'clean backfill' AS review, 'risk_level -> activity' AS field,
       count(*) FILTER (WHERE risk_level IS NOT NULL) AS mappable,
       count(*) FILTER (WHERE risk_level IS NULL)     AS needs_default
  FROM public.entities
UNION ALL
SELECT 'clean backfill', 'entities.country -> place',
       count(*) FILTER (WHERE country IS NOT NULL), count(*) FILTER (WHERE country IS NULL)
  FROM public.entities
UNION ALL
SELECT 'clean backfill', 'researchers.country -> place',
       count(*) FILTER (WHERE country IS NOT NULL), count(*) FILTER (WHERE country IS NULL)
  FROM public.researchers
UNION ALL
SELECT 'clean backfill', 'existing entity_id -> affiliation',
       count(*), 0 FROM public.researchers r JOIN public.entities e ON e.id = r.entity_id;

-- 5. headquarters is "City, Country" — check the split is safe before
--    populating the new city column from it.
SELECT 'headquarters split' AS review, name, headquarters,
       btrim(split_part(headquarters, ',', 1)) AS would_become_city,
       CASE WHEN headquarters IS NULL THEN 'null'
            WHEN position(',' in headquarters) = 0 THEN 'NO COMMA — leave alone'
            ELSE 'ok' END AS verdict
  FROM public.entities ORDER BY verdict, name;
