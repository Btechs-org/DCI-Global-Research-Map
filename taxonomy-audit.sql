-- ===================================================================
-- The vocabulary actually in use, with counts.
-- This is what a lookup-table migration would seed from — and it shows
-- how much drift has already crept into the free-text columns.
-- Read-only.
-- ===================================================================

SELECT 'entities.category' AS field, category AS value, count(*) AS n
  FROM public.entities GROUP BY category ORDER BY n DESC, value;

SELECT 'entities.type' AS field, type AS value, count(*) AS n
  FROM public.entities GROUP BY type ORDER BY n DESC, value;

SELECT 'entities.risk_level (focus)' AS field, coalesce(risk_level,'(null)') AS value, count(*) AS n
  FROM public.entities GROUP BY risk_level ORDER BY n DESC, value;

SELECT 'entities.country' AS field, country AS value, count(*) AS n
  FROM public.entities GROUP BY country ORDER BY n DESC, value;

SELECT 'researchers.country' AS field, coalesce(country,'(null)') AS value, count(*) AS n
  FROM public.researchers GROUP BY country ORDER BY n DESC, value;

-- Tags unpacked from JSONB. Case variants appear as separate rows on purpose —
-- that is the fragmentation a topics table would fix.
SELECT 'tag' AS field, tag AS value, count(*) AS n
  FROM public.entities, jsonb_array_elements_text(coalesce(tags,'[]'::jsonb)) AS tag
 GROUP BY tag ORDER BY n DESC, value;

-- Near-duplicate tags: same slug, different spelling.
SELECT 'tag collision' AS field, public.slugify(tag) AS normalised,
       string_agg(DISTINCT tag, ' | ') AS variants, count(*) AS n
  FROM public.entities, jsonb_array_elements_text(coalesce(tags,'[]'::jsonb)) AS tag
 GROUP BY public.slugify(tag) HAVING count(DISTINCT tag) > 1
 ORDER BY n DESC;

-- Affiliation strings that would become organizations.
SELECT 'affiliation (unlinked)' AS field, current_affiliation AS value, count(*) AS n
  FROM public.researchers r
 WHERE current_affiliation IS NOT NULL
   AND (entity_id IS NULL OR entity_id = ''
        OR NOT EXISTS (SELECT 1 FROM public.entities e WHERE e.id = r.entity_id))
 GROUP BY current_affiliation ORDER BY n DESC, value;

SELECT 'relationship coverage' AS field, 'linked' AS value, count(*) AS n
  FROM public.researchers r JOIN public.entities e ON e.id = r.entity_id
UNION ALL
SELECT 'relationship coverage', 'unlinked', count(*)
  FROM public.researchers WHERE entity_id IS NULL OR entity_id = '';
