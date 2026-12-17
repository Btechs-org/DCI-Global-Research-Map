-- ===================================================================
-- Remove the Phase D end-to-end test record.
--
-- Deleting the entity cascades entity_categories, entity_activities and
-- entity_topics, so those need no explicit statement. The topic created
-- during the test is removed separately — it was created by the test, not
-- by a real editorial decision.
--
-- Idempotent: safe to run twice.
-- ===================================================================
SET search_path = public, extensions;

-- What is about to go, before it goes.
SELECT 'entity' AS what, id, name, slug FROM public.entities WHERE slug = 'test-institution-phase-d'
UNION ALL
SELECT 'topic', id::text, label, slug FROM public.topics WHERE slug = 'bitcoin-circular-economies'
UNION ALL
SELECT 'submission', id::text, name, status FROM public.submissions WHERE name = 'Test Institution — Phase D';

DELETE FROM public.entities   WHERE slug = 'test-institution-phase-d';
DELETE FROM public.topics     WHERE slug = 'bitcoin-circular-economies';
DELETE FROM public.submissions WHERE name = 'Test Institution — Phase D';

-- Verification: all three counts must be 0.
SELECT 'entities left'    AS check, count(*) FROM public.entities    WHERE slug = 'test-institution-phase-d'
UNION ALL
SELECT 'topics left',              count(*) FROM public.topics       WHERE slug = 'bitcoin-circular-economies'
UNION ALL
SELECT 'submissions left',         count(*) FROM public.submissions  WHERE name = 'Test Institution — Phase D'
UNION ALL
SELECT 'orphan join rows',         count(*) FROM public.entity_topics et
  WHERE NOT EXISTS (SELECT 1 FROM public.entities e WHERE e.id = et.entity_id);
