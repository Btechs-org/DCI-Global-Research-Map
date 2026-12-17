-- ===================================================================
-- DATA CLEANUP WORKSHEET — read-only. Shows exactly what needs a human.
-- Edit-and-run templates are at the bottom.
-- ===================================================================

SELECT 'incomplete' AS list, e.name,
       coalesce(e.contributor_type_id,'— MISSING')  AS contributor_type,
       coalesce(e.city,'— MISSING')                 AS city,
       coalesce(e.country,'—')                      AS country,
       CASE WHEN e.description LIKE 'Added automatically%' THEN 'auto-created stub' ELSE '' END AS note
  FROM public.entities e WHERE e.needs_review ORDER BY note DESC, e.name;

SELECT 'inferred categories' AS list, e.name,
       string_agg(rc.label, ', ' ORDER BY rc.sort_order) AS categories
  FROM public.entities e
  LEFT JOIN public.entity_categories ec ON ec.entity_id = e.id
  LEFT JOIN public.research_categories rc ON rc.id = ec.category_id
 WHERE NOT e.categories_confirmed
 GROUP BY e.name ORDER BY e.name;

SELECT 'entities with no category' AS list, name FROM public.entities e
 WHERE NOT EXISTS (SELECT 1 FROM public.entity_categories ec WHERE ec.entity_id = e.id)
 ORDER BY name;

-- ---------- Editable templates ----------
-- Fill in and run. Nothing below executes as written.
--
-- Set a city and coordinates on a stub:
--   UPDATE public.entities SET city='Fort Collins', state_region='Colorado',
--          latitude=40.5734, longitude=-105.0865, needs_review=FALSE
--    WHERE name='Colorado State University';
--
-- Fix a contributor type:
--   UPDATE public.entities SET contributor_type_id='institute' WHERE name='Stillmark Research';
--
-- Replace the inferred categories for one entity and mark it confirmed:
--   DELETE FROM public.entity_categories WHERE entity_id=(SELECT id FROM public.entities WHERE name='Vinteum');
--   INSERT INTO public.entity_categories (entity_id, category_id)
--   SELECT id, unnest(ARRAY['computer-science','payments']) FROM public.entities WHERE name='Vinteum';
--   UPDATE public.entities SET categories_confirmed=TRUE WHERE name='Vinteum';
--
-- Delete the leftover test record and everything referencing it:
--   DELETE FROM public.entities WHERE name LIKE 'TEST SUBMISSION%';
