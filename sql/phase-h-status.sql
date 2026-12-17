-- ===================================================================
-- Where am I? — reports which phase-H migrations are actually applied.
--
-- Read-only. Safe to run at any time, as often as you like. Each row
-- probes for something that only exists once that file has run, so this
-- answers "did it land?" without trusting memory or terminal scrollback.
-- ===================================================================
SELECT 'H.1  accounts'        AS phase,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema='public' AND table_name='profiles'
                  AND column_name='display_name')                        AS applied
UNION ALL
SELECT 'H.1b revoked grants',
       NOT has_table_privilege('authenticated','public.entities','INSERT')
UNION ALL
SELECT 'H.2  participation',
       EXISTS (SELECT 1 FROM information_schema.tables
                WHERE table_schema='public' AND table_name='works')
UNION ALL
SELECT 'H.3  data model',
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema='public' AND table_name='entities'
                  AND column_name='parent_entity_id')
UNION ALL
SELECT 'H.4  member dashboard',
       EXISTS (SELECT 1 FROM information_schema.tables
                WHERE table_schema='public' AND table_name='entity_domains');

-- The two replacement RPCs H.1b depends on, and the queue reader.
SELECT 'helper functions' AS check, proname
  FROM pg_proc
 WHERE proname IN ('review_queue','delete_entity','delete_researcher',
                   'is_staff','can_participate','is_service_role','coverage_gaps')
 ORDER BY proname;
