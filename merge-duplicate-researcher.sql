-- ===================================================================
-- Merge the duplicate Christian K records into the UCF entry.
--
-- Keep   632fc7c7… (UCF, Professor, valid entity link, 2 papers, 2 links)
-- Delete 3268b41f… (UNC Charlotte, dangling entity_id, 1 paper, 0 links)
--
-- The kept record's name is corrected to the accented spelling, and the
-- richer research_focus and any unique papers are carried across so the
-- merge loses nothing. Deletion happens first, so the slug trigger can
-- reclaim the clean `christian-kummerle` slug when the name changes.
-- ===================================================================
BEGIN;

-- Carry across anything only the duplicate holds.
WITH dup AS (SELECT * FROM public.researchers WHERE id = '3268b41f-0cf0-4a1c-92ae-94a6310c8645')
UPDATE public.researchers k
   SET research_focus = CASE
         WHEN length(coalesce((SELECT research_focus FROM dup), ''))
              > length(coalesce(k.research_focus, ''))
         THEN (SELECT research_focus FROM dup) ELSE k.research_focus END,
       notable_papers = COALESCE((
         SELECT jsonb_agg(DISTINCT e)
           FROM jsonb_array_elements(
                  coalesce(k.notable_papers,'[]'::jsonb)
                  || coalesce((SELECT notable_papers FROM dup),'[]'::jsonb)) AS e
       ), '[]'::jsonb)
 WHERE k.id = '632fc7c7-3424-4a98-93b4-5dd884eec3df';

DELETE FROM public.researchers WHERE id = '3268b41f-0cf0-4a1c-92ae-94a6310c8645';

-- Correct the spelling. The slug trigger regenerates from the new name, and
-- with the duplicate gone it reclaims `christian-kummerle` without a suffix.
UPDATE public.researchers
   SET name = 'Christian Kümmerle'
 WHERE id = '632fc7c7-3424-4a98-93b4-5dd884eec3df';

COMMIT;

SELECT 'merged' AS check, id, name, slug, current_affiliation, role, entity_id,
       jsonb_array_length(coalesce(notable_papers,'[]'::jsonb)) AS papers,
       jsonb_array_length(coalesce(source_links,'[]'::jsonb))   AS links,
       left(coalesce(research_focus,''), 80) AS focus
  FROM public.researchers
 WHERE slug LIKE 'christian-kummerle%';

SELECT 'researcher count' AS check, count(*) FROM public.researchers;
