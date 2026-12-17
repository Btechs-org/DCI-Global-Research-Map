-- Phase L.6 — place people by country, and import.
--
-- PART ONE fixes how placement is decided. Token overlap between the
-- workbook's affiliation string and OpenAlex's institution name was the
-- wrong test, and the output showed it: 42 researchers were held as
-- name_mismatch with an average overlap of 0.00, and reading them, most
-- were correctly placed.
--
--   "ECE, Technion"                     vs "Technion - Israel Institute of Technology"
--   "IMDEA Software Institute"          vs "Madrid Institute for Advanced Studies"
--   "INESC-ID"                          vs "Instituto de Engenharia de Sistemas..."
--   "KU Leuven"                         vs "IMEC"                 (IMEC is in Leuven)
--   "Professor of Information Security (UCL), Affiliate Faculty..." vs "University College London"
--
-- Acronyms against expansions, a lab against its host university, and a
-- workbook field that sometimes holds a job title rather than an
-- institution. No string metric separates those from the real errors:
--
--   "Universitat Zurich"                vs "Sogang University"    (Zurich vs Seoul)
--   "EPFL"                              vs "Hong Kong Polytechnic University"
--   "Australian Catholic University"    vs "Daffodil International University"
--
-- What does separate them is a field already in the workbook and not
-- being used: country_raw. If the institution is in the country the
-- workbook says the person is in, the coordinates are right whatever the
-- names look like. If it is in a different country, something is wrong
-- and a person should look.
--
-- The effect: 109 placed instead of 88, and — more to the point — 8
-- researchers leave the placed set who were about to be put on the map in
-- the wrong country on the strength of a high name overlap.

ALTER TABLE research_staging.researcher_placement
  DROP CONSTRAINT IF EXISTS researcher_placement_status_check;

ALTER TABLE research_staging.researcher_placement
  ADD CONSTRAINT researcher_placement_status_check
  CHECK (status IN (
    'placed',
    'country_conflict', -- institution is in a different country: review
    'weak_match',
    'name_mismatch',
    'no_geo',
    'no_institution',
    'lookup_failed'
  ));

UPDATE research_staging.researcher_placement p
   SET status = CASE
         WHEN g.latitude IS NULL OR g.longitude IS NULL              THEN 'no_geo'
         WHEN lower(btrim(g.country_name)) = lower(btrim(r.country_raw)) THEN 'placed'
         ELSE 'country_conflict'
       END,
       -- Coordinates are recorded even for a conflict, because the review
       -- needs to see where OpenAlex wanted to put the person. Nothing
       -- reaches the map on them: ready_to_import also requires 'placed'.
       city       = g.city,
       latitude   = g.latitude,
       longitude  = g.longitude,
       updated_at = now()
  FROM research_staging.scholar_researchers r,
       research_staging.institution_geo g
 WHERE p.scholar_id = r.scholar_id
   AND g.openalex_institution_id = p.openalex_institution_id
   -- A placement somebody decided by hand is never recomputed.
   AND p.decided_by IS NULL;

-- ---------------------------------------------------------------------
-- PART TWO — import
-- ---------------------------------------------------------------------
-- Both functions are idempotent: called twice for the same staging row
-- they return the same id and write nothing the second time. That is what
-- makes a half-finished run safe to repeat, which matters because the
-- alternative is reasoning about where it stopped.

CREATE OR REPLACE FUNCTION research_staging.import_researcher(p_scholar_id text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'research_staging', 'public'
AS $function$
DECLARE
  r       record;
  pl      record;
  v_id    uuid;
  v_place uuid;
  v_affil text;
BEGIN
  SELECT researcher_id INTO v_id
    FROM research_staging.imported_researchers WHERE scholar_id = p_scholar_id;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  SELECT * INTO r FROM research_staging.scholar_researchers WHERE scholar_id = p_scholar_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not in staging: %', p_scholar_id; END IF;
  IF NOT COALESCE(r.eligible, false) THEN
    RAISE EXCEPTION '% is not eligible: %', r.name, COALESCE(r.eligibility_reason, 'no verdict');
  END IF;

  SELECT * INTO pl FROM research_staging.researcher_placement WHERE scholar_id = p_scholar_id;
  IF NOT FOUND OR pl.status <> 'placed' OR pl.latitude IS NULL OR pl.longitude IS NULL THEN
    /* Deliberately fatal rather than falling back to a country centroid.
       A centroid is how 22 researchers end up on one pin in central
       China, and once imported nobody can tell a real position from a
       placeholder. */
    RAISE EXCEPTION '% is not placed (%). Import never falls back to a country centroid.',
      r.name, COALESCE(pl.status, 'no placement row');
  END IF;

  SELECT id INTO v_place
    FROM public.places
   WHERE lower(btrim(name)) = lower(btrim(r.country_raw))
   LIMIT 1;

  /* Which affiliation string to show. The workbook decides whether
     somebody is included and which country they are in; for the label it
     is sometimes unusable — "Ph.D. student", or a sentence of job titles.
     So the workbook's string is used when it actually names the
     institution, and the verified institution name when it does not. The
     country already agrees in either case, which is what placed means. */
  v_affil := CASE
    WHEN COALESCE(pl.affiliation_overlap, 0) >= 0.6 THEN NULLIF(btrim(r.affiliation_raw), '')
    ELSE COALESCE(
      (SELECT NULLIF(btrim(g.display_name), '') FROM research_staging.institution_geo g
        WHERE g.openalex_institution_id = pl.openalex_institution_id),
      NULLIF(btrim(r.affiliation_raw), ''))
  END;

  v_id := gen_random_uuid();

  INSERT INTO public.researchers
    (id, name, slug, current_affiliation, country, city,
     latitude, longitude, place_id, needs_review, categories_confirmed)
  VALUES (
    v_id,
    btrim(r.name),
    public.unique_slug('researchers', btrim(r.name), v_id::text),
    v_affil,
    NULLIF(btrim(r.country_raw), ''),
    pl.city,
    pl.latitude,
    pl.longitude,
    v_place,
    -- Nothing is missing that needs_review exists to flag: there is a
    -- name, an affiliation, a country and a real position.
    false,
    -- But nobody has assigned research categories, and saying otherwise
    -- would hide them from the one screen that would fix it.
    false
  );

  INSERT INTO research_staging.imported_researchers (scholar_id, researcher_id, note)
  VALUES (p_scholar_id, v_id,
          format('%s, %s (overlap %s)', COALESCE(pl.city, '?'),
                 COALESCE(r.country_raw, '?'),
                 COALESCE(pl.affiliation_overlap::text, 'n/a')));

  RETURN v_id;
END; $function$;

CREATE OR REPLACE FUNCTION research_staging.import_work(p_openalex_id text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'research_staging', 'public'
AS $function$
DECLARE
  pl     record;
  v_work uuid;
  v_doi  text;
  v_auth int;
BEGIN
  SELECT work_id INTO v_work
    FROM research_staging.imported_works WHERE openalex_id = p_openalex_id;
  IF v_work IS NOT NULL THEN RETURN v_work; END IF;

  SELECT * INTO pl FROM research_staging.work_import_plan WHERE openalex_id = p_openalex_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not a map candidate: %', p_openalex_id; END IF;
  IF pl.action NOT IN ('insert', 'link_to_existing') THEN
    RAISE EXCEPTION '% is %, which the plan does not import', p_openalex_id, pl.action;
  END IF;
  IF pl.authors_ready = 0 THEN
    /* A work is reached through its authors on this map. With none of them
       present it would be live and unreachable: counted, and findable by
       nobody. */
    RAISE EXCEPTION '% has no author on the map', p_openalex_id;
  END IF;

  IF pl.action = 'link_to_existing' THEN
    v_work := pl.existing_work_id;
  ELSE
    -- Lowercased because works_doi_key is UNIQUE on the raw string, so two
    -- casings of one DOI are two rows.
    v_doi := NULLIF(lower(btrim(regexp_replace(
               COALESCE(pl.doi, ''), '^\s*https?://(dx\.)?doi\.org/', '', 'i'))), '');
    v_work := gen_random_uuid();
    INSERT INTO public.works (id, title, slug, doi, venue, published_on, review_status)
    VALUES (
      v_work,
      btrim(pl.title),
      public.unique_slug('works', btrim(pl.title), v_work::text),
      v_doi,
      NULLIF(btrim(pl.venue), ''),
      -- OpenAlex gives a year; works.published_on is a date. January 1st
      -- is a placeholder for a month and day nobody knows, not a claim.
      CASE WHEN pl.publication_year IS NOT NULL
           THEN make_date(pl.publication_year, 1, 1) END,
      'unknown'
    );
  END IF;

  INSERT INTO research_staging.imported_works
    (openalex_id, work_id, scope_kind_at_import, is_primary, note)
  VALUES (p_openalex_id, v_work, pl.scope_kind, true, pl.action);

  /* The other versions of this title. Recorded against the same work so a
     merge is visible, and so their authorships are picked up below: a
     preprint and its published version often credit the same people, and
     one of the two may be the only record carrying a workbook author. */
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
         -- OpenAlex records a categorical position, not an index. Ties are
         -- the honest representation: only first and last are known.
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

REVOKE ALL ON FUNCTION research_staging.import_researcher(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION research_staging.import_work(text) FROM PUBLIC;
