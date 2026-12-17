-- ===================================================================
-- PHASE H.9 — Fix the two works functions broken by H.8.
--
-- Requires H.6 and H.8. Run immediately after H.8.
--
-- WHAT H.8 BROKE
--
-- researcher_works() and entity_works() were written SECURITY INVOKER, and
-- both count responses:
--
--     (SELECT count(*) FROM public.rebuttals rb
--       WHERE rb.work_id = w.id AND rb.status = 'verified')
--
-- H.8 correctly removed anon's SELECT on rebuttals — the public reads
-- responses through work_rebuttals(), which is a definer function. But an
-- INVOKER function runs with the CALLER's privileges, so from that moment a
-- signed-out visitor calling either one hits "permission denied for table
-- rebuttals" and the Publications section fails on every institution and
-- researcher page. Signed-in members were unaffected, which is exactly how
-- this kind of break reaches production unnoticed.
--
-- The fix is to make them definer, which is what they should always have
-- been: they return works, authorship, researcher names, verified-response
-- counts and interest totals — all of it public, none of it row-restricted.
-- The response count is filtered to 'verified' inside the function, so
-- definer rights expose no pending submission.
-- ===================================================================
SET search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.researcher_works(p_researcher_id UUID)
RETURNS TABLE (
  work_id        UUID,
  title          TEXT,
  url            TEXT,
  review_status  TEXT,
  rebuttal_count INT,
  interest_count INT
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT w.id, w.title, w.url, w.review_status,
         (SELECT count(*)::INT FROM public.rebuttals rb
           WHERE rb.work_id = w.id AND rb.status = 'verified'),
         (SELECT COALESCE(ic.interest_count,0) FROM public.interest_counts ic
           WHERE ic.subject_type = 'work' AND ic.subject_id = w.id::TEXT)
    FROM public.works w
    JOIN public.work_authors wa ON wa.work_id = w.id
   WHERE wa.researcher_id = p_researcher_id
   ORDER BY wa.author_order NULLS LAST, w.title;
$$;

CREATE OR REPLACE FUNCTION public.entity_works(p_entity_id TEXT)
RETURNS TABLE (
  work_id        UUID,
  title          TEXT,
  url            TEXT,
  review_status  TEXT,
  author_name    TEXT,
  author_slug    TEXT,
  rebuttal_count INT,
  interest_count INT
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT ON (w.id)
         w.id, w.title, w.url, w.review_status,
         r.name, r.slug,
         (SELECT count(*)::INT FROM public.rebuttals rb
           WHERE rb.work_id = w.id AND rb.status = 'verified'),
         (SELECT COALESCE(ic.interest_count,0) FROM public.interest_counts ic
           WHERE ic.subject_type = 'work' AND ic.subject_id = w.id::TEXT)
    FROM public.works w
    JOIN public.work_authors wa ON wa.work_id = w.id
    JOIN public.researchers r   ON r.id = wa.researcher_id
    JOIN public.affiliations a  ON a.researcher_id = r.id AND a.entity_id = p_entity_id
   ORDER BY w.id, wa.author_order NULLS LAST;
$$;

REVOKE ALL ON FUNCTION public.researcher_works(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.entity_works(TEXT)     FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.researcher_works(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.entity_works(TEXT)     TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
-- Not "is the flag set" but "does it actually work for a signed-out
-- visitor": this becomes the anon role and calls both functions for real.
-- If either still fails, this whole file rolls back and the functions stay
-- as they were, which is the correct outcome for a fix that does not fix.
SET LOCAL ROLE anon;

SELECT 'anon can list a researcher''s works' AS check,
       count(*) AS rows_returned
  FROM public.researcher_works(
         (SELECT wa.researcher_id FROM public.work_authors wa LIMIT 1));

SELECT 'anon can list an institution''s works' AS check,
       count(*) AS rows_returned
  FROM public.entity_works(
         (SELECT a.entity_id FROM public.affiliations a LIMIT 1));

RESET ROLE;

SELECT 'both functions are definer now' AS check, proname, prosecdef AS should_be_true
  FROM pg_proc
 WHERE proname IN ('researcher_works','entity_works')
 ORDER BY proname;

SELECT 'anon still cannot read rebuttals directly' AS check,
       has_table_privilege('anon','public.rebuttals','SELECT') AS should_be_false;
