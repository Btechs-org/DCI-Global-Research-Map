-- Phase Q-3: publications held back by the relevance policy are no longer
-- readable through the public API.
--
-- The site already hid them: researcher_works(), entity_works() and
-- search_works() only return works whose visibility is 'public'. But the read
-- policies on works and work_authors were "true", so anyone could list every
-- row, quarantined ones included, straight from the API.
--
-- After this, visitors and members can read a work, and who wrote it, only when
-- its visibility is 'public'. Administrators still read everything through the
-- existing "Admin write" policies, and the review queue is unaffected.
--
-- To reverse:
--   ALTER POLICY "Public read works" ON public.works USING (true);
--   ALTER POLICY "Public read authorship" ON public.work_authors USING (true);

BEGIN;

ALTER POLICY "Public read works" ON public.works
  USING (visibility = 'public');

ALTER POLICY "Public read authorship" ON public.work_authors
  USING (EXISTS (
    SELECT 1 FROM public.works w
    WHERE w.id = work_authors.work_id AND w.visibility = 'public'
  ));

COMMIT;

-- Check: the two rules should now read as above.
SELECT tablename, policyname, qual
FROM pg_policies
WHERE schemaname = 'public' AND policyname IN ('Public read works', 'Public read authorship');
