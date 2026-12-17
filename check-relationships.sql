-- Integrity of researcher -> entity links, ahead of building cross-links.

SELECT 'linked ok' AS check, count(*) AS n
  FROM public.researchers r JOIN public.entities e ON e.id = r.entity_id;

SELECT 'no link set' AS check, count(*) AS n
  FROM public.researchers WHERE entity_id IS NULL OR entity_id = '';

-- These point at an entity that does not exist. Their pages would link nowhere.
SELECT 'DANGLING' AS check, r.name, r.slug, r.entity_id, r.current_affiliation
  FROM public.researchers r
 WHERE r.entity_id IS NOT NULL AND r.entity_id <> ''
   AND NOT EXISTS (SELECT 1 FROM public.entities e WHERE e.id = r.entity_id)
 ORDER BY r.name;

-- Where a researcher has no link but their affiliation matches an entity name,
-- the link can be repaired automatically. This only reports; it changes nothing.
SELECT 'repairable' AS check, r.name AS researcher, r.current_affiliation, e.name AS entity, e.id
  FROM public.researchers r
  JOIN public.entities e
    ON lower(public.immutable_unaccent(e.name)) = lower(public.immutable_unaccent(r.current_affiliation))
 WHERE (r.entity_id IS NULL OR r.entity_id = ''
        OR NOT EXISTS (SELECT 1 FROM public.entities x WHERE x.id = r.entity_id))
 ORDER BY r.name;
