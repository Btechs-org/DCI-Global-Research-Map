-- Phase M.5 — make the gate unbypassable.
--
-- The audit cleaned up 434 publications. It changed nothing about how the
-- next one gets in. fetch-openalex-works.ts writes to staging with the old
-- keyword classifier's verdict, import-to-map.ts reads map_candidates, and
-- neither consults the relevance policy. Run the fetcher tomorrow and the
-- drift returns, because the thing that caused it is still the thing that
-- decides.
--
-- The chokepoint is map_candidates. Everything downstream derives from it:
-- work_import_plan selects from it, import_work() refuses anything the
-- plan does not list, and the import script only ever reads the plan. So
-- requiring a relevance verdict there closes every path into public.works
-- that runs through import.
--
-- Contributor submissions are a different path and are deliberately
-- untouched: publish_work_submission() is gated on is_owner() and a human
-- reading the submission, which is a stronger check than any classifier.

-- ---------------------------------------------------------------------
-- 1. A work is a candidate only if the policy verified it
-- ---------------------------------------------------------------------
-- Column list unchanged so work_import_plan continues to resolve against
-- it; only the predicate is new. COALESCE(reviewed_status, proposed_status)
-- throughout, so a human decision admits a paper the classifier was unsure
-- about — and so a reviewer's rejection is not overridden by a re-run.
CREATE OR REPLACE VIEW research_staging.map_candidates AS
SELECT w.openalex_id, w.title, w.doi, w.publication_year, w.venue,
       w.cited_by_count, w.scope_kind, k.label AS scope_label,
       w.scope_confidence, w.scope_evidence, w.scope_method, w.abstract
  FROM research_staging.openalex_works w
  JOIN research_staging.scope_kinds k ON k.id = w.scope_kind
  JOIN research_staging.relevance_audit a ON a.openalex_id = w.openalex_id
 WHERE k.disposition = 'in_scope'
   AND COALESCE(w.is_retracted, false) = false
   AND COALESCE(w.is_paratext,  false) = false
   AND COALESCE(a.reviewed_status, a.proposed_status) IN
       ('verified_bitcoin', 'verified_stablecoin', 'qualified_adjacent');

COMMENT ON VIEW research_staging.map_candidates IS
  'Works eligible for import: in an in-scope category, not retracted or paratext, AND carrying a relevance verdict of verified_bitcoin, verified_stablecoin or qualified_adjacent. A work with no audit row is not a candidate — absence of a verdict is not a pass.';

-- ---------------------------------------------------------------------
-- 2. The same check inside import_work(), not only in front of it
-- ---------------------------------------------------------------------
-- import_work() is callable directly and SECURITY DEFINER. Relying on the
-- view alone means the gate holds only for callers who happen to go
-- through the plan, which is every caller today and no guarantee about
-- tomorrow. The whole function is reproduced because CREATE OR REPLACE
-- needs the complete body; only the verdict check is new.
CREATE OR REPLACE FUNCTION research_staging.import_work(p_openalex_id text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'research_staging', 'public'
AS $function$
DECLARE
  pl       record;
  v_work   uuid;
  v_doi    text;
  v_auth   int;
  v_status text;
BEGIN
  SELECT work_id INTO v_work
    FROM research_staging.imported_works WHERE openalex_id = p_openalex_id;
  IF v_work IS NOT NULL THEN RETURN v_work; END IF;

  /* NEW: the relevance gate. Checked before anything else, because a work
     that should not be on the map should not be deduplicated, slugged or
     credited either. A missing audit row fails: nothing reaches the map
     for want of having been looked at. */
  SELECT COALESCE(reviewed_status, proposed_status) INTO v_status
    FROM research_staging.relevance_audit WHERE openalex_id = p_openalex_id;

  IF v_status IS NULL THEN
    RAISE EXCEPTION '% has no relevance verdict. Run audit-relevance.ts before importing; an unassessed work is not an eligible one.', p_openalex_id;
  END IF;
  IF v_status NOT IN ('verified_bitcoin', 'verified_stablecoin', 'qualified_adjacent') THEN
    RAISE EXCEPTION '% is %, not verified. Only verified publications are imported; change reviewed_status if that verdict is wrong.', p_openalex_id, v_status;
  END IF;

  SELECT * INTO pl FROM research_staging.work_import_plan WHERE openalex_id = p_openalex_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not a map candidate: %', p_openalex_id; END IF;
  IF pl.action NOT IN ('insert', 'link_to_existing') THEN
    RAISE EXCEPTION '% is %, which the plan does not import', p_openalex_id, pl.action;
  END IF;
  IF pl.authors_ready = 0 THEN
    RAISE EXCEPTION '% has no author on the map', p_openalex_id;
  END IF;

  IF pl.action = 'link_to_existing' THEN
    v_work := pl.existing_work_id;
  ELSE
    v_doi := NULLIF(lower(btrim(regexp_replace(
               COALESCE(pl.doi, ''), '^\s*https?://(dx\.)?doi\.org/', '', 'i'))), '');
    v_work := gen_random_uuid();
    INSERT INTO public.works (id, title, slug, doi, venue, published_on, review_status)
    VALUES (
      v_work, btrim(pl.title),
      public.unique_slug('works', btrim(pl.title), v_work::text),
      v_doi, NULLIF(btrim(pl.venue), ''),
      CASE WHEN pl.publication_year IS NOT NULL
           THEN make_date(pl.publication_year, 1, 1) END,
      'unknown'
    );
  END IF;

  INSERT INTO research_staging.imported_works
    (openalex_id, work_id, scope_kind_at_import, is_primary, note)
  VALUES (p_openalex_id, v_work, pl.scope_kind, true, pl.action || ' / ' || v_status);

  INSERT INTO research_staging.imported_works
    (openalex_id, work_id, scope_kind_at_import, is_primary, note)
  SELECT s.openalex_id, v_work, s.scope_kind, false, 'merged into ' || p_openalex_id
    FROM research_staging.work_import_plan s
   WHERE lower(btrim(s.title)) = lower(btrim(pl.title))
     AND s.openalex_id <> p_openalex_id
     AND s.action = 'merge_into_primary'
  ON CONFLICT (openalex_id) DO NOTHING;

  INSERT INTO public.work_authors (work_id, researcher_id, author_order)
  SELECT DISTINCT v_work, ir.researcher_id,
         CASE a.author_position WHEN 'first' THEN 1 WHEN 'last' THEN 3 ELSE 2 END
    FROM research_staging.openalex_authorships a
    JOIN research_staging.imported_researchers ir USING (scholar_id)
   WHERE a.openalex_id IN (
           SELECT openalex_id FROM research_staging.imported_works WHERE work_id = v_work)
  ON CONFLICT DO NOTHING;

  SELECT count(*) INTO v_auth FROM public.work_authors WHERE work_id = v_work;
  IF v_auth = 0 THEN
    RAISE EXCEPTION 'Imported % but credited nobody; refusing to leave an unreachable work', p_openalex_id;
  END IF;

  RETURN v_work;
END; $function$;

REVOKE ALL ON FUNCTION research_staging.import_work(text) FROM PUBLIC;

-- ---------------------------------------------------------------------
-- 3. What CI checks
-- ---------------------------------------------------------------------
-- Every publicly visible work should either carry a verified verdict or be
-- one of the hand-curated originals that predate the pipeline. Anything
-- else is a work that got in without being assessed, which is the
-- regression this phase exists to prevent.
CREATE OR REPLACE VIEW research_staging.ingestion_gate_violations AS
SELECT w.id AS work_id, w.slug, w.title, w.visibility,
       iw.openalex_id,
       COALESCE(a.reviewed_status, a.proposed_status) AS relevance_status,
       CASE
         WHEN iw.openalex_id IS NULL THEN 'predates the pipeline; curated by hand'
         WHEN a.openalex_id IS NULL  THEN 'imported with no relevance verdict'
         ELSE 'public despite a non-verified verdict'
       END AS violation
  FROM public.works w
  LEFT JOIN research_staging.imported_works iw ON iw.work_id = w.id AND iw.is_primary
  LEFT JOIN research_staging.relevance_audit a ON a.openalex_id = iw.openalex_id
 WHERE w.visibility = 'public'
   AND (
     -- imported but never assessed
     (iw.openalex_id IS NOT NULL AND a.openalex_id IS NULL)
     -- or assessed and not verified
     OR (a.openalex_id IS NOT NULL
         AND COALESCE(a.reviewed_status, a.proposed_status) NOT IN
             ('verified_bitcoin', 'verified_stablecoin', 'qualified_adjacent'))
   );

COMMENT ON VIEW research_staging.ingestion_gate_violations IS
  'Public works that bypassed relevance validation. Should be empty. The hand-curated originals are excluded because they have no openalex_id to audit against, which is why the first branch of the CASE exists but never appears in the result.';

SELECT
  (SELECT count(*) FROM research_staging.map_candidates)                  AS candidates_now,
  (SELECT count(*) FROM research_staging.ingestion_gate_violations)        AS gate_violations,
  (SELECT count(*) FROM public.works WHERE visibility = 'public')          AS public_works;
