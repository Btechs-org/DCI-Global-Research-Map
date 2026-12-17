-- Phase L.2 — put the eligible researchers somewhere real.
--
-- 212 researchers are eligible. The only geography the workbook carries is
-- a country name and an affiliation string, and the only coordinates in
-- this database are country centroids in public.places. Importing on
-- those would put 22 researchers on one point in central China, 20 on one
-- in Australia and 18 on one in the UK — 212 people across 199 distinct
-- institutions, rendered as 53 pins. The review screen already warns an
-- admin to "replace with the exact position so entries don't stack on one
-- pin"; this would do it 212 times by default.
--
-- OpenAlex institution records carry a city and coordinates, free, and 195
-- of the 212 already have an institution id recorded. So the geography can
-- be resolved without asking anyone to type anything.
--
-- Two tables, because they hold different kinds of thing:
--
--   institution_geo      facts retrieved from OpenAlex. A cache. Can be
--                        thrown away and refetched without losing a
--                        decision.
--   researcher_placement where we have decided a person goes, and on what
--                        evidence. Survives a refetch.
--
-- The separation matters because of the standing rule that the workbook's
-- affiliation wins over whatever OpenAlex believes. An institution id can
-- be wrong — OpenAlex records a last known institution, which for a
-- researcher who moved is the previous employer. So the overlap between
-- the workbook's affiliation string and the fetched institution name is
-- recorded per researcher, and a weak overlap is held for review rather
-- than quietly placing somebody at an institution they left.

CREATE TABLE IF NOT EXISTS research_staging.institution_geo (
  openalex_institution_id text PRIMARY KEY,
  display_name  text,
  country_code  text,
  country_name  text,
  city          text,
  region        text,
  latitude      double precision,
  longitude     double precision,
  ror           text,
  inst_type     text,
  fetched_at    timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE research_staging.institution_geo IS
  'Institution facts from OpenAlex, cached. Nothing here is a decision; researcher_placement holds those.';

CREATE TABLE IF NOT EXISTS research_staging.researcher_placement (
  scholar_id              text PRIMARY KEY
                            REFERENCES research_staging.scholar_researchers(scholar_id)
                            ON DELETE CASCADE,
  openalex_institution_id text REFERENCES research_staging.institution_geo(openalex_institution_id),

  -- Token overlap between the workbook's affiliation_raw and the fetched
  -- institution's display_name, 0..1. Recorded rather than thresholded
  -- away so a later change of mind can re-sort without refetching.
  affiliation_overlap numeric,

  status text NOT NULL CHECK (status IN (
    'placed',          -- institution found, name agrees, coordinates known
    'weak_match',      -- coordinates known but the names barely agree: review
    'name_mismatch',   -- names disagree: almost certainly a former employer
    'no_geo',          -- institution found, OpenAlex has no coordinates
    'no_institution',  -- no institution id in the workbook to look up
    'lookup_failed'    -- id asked about, nothing returned: retry, not a verdict
  )),

  -- Resolved position. Copied from institution_geo on placement so that a
  -- human correction here is not overwritten by the next refetch, which is
  -- the whole reason these are not just read through a join.
  city      text,
  latitude  double precision,
  longitude double precision,

  decided_by text,
  decided_at timestamptz,
  note       text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON COLUMN research_staging.researcher_placement.status IS
  'placed is the only status eligible for import. weak_match and name_mismatch exist because OpenAlex records a LAST KNOWN institution: for a researcher who has moved, trusting it would place them at a previous employer, and the workbook affiliation is the authority on where they are now.';

CREATE INDEX IF NOT EXISTS researcher_placement_status_idx
  ON research_staging.researcher_placement (status);

-- ---------------------------------------------------------------------
-- What an import would actually do
-- ---------------------------------------------------------------------
-- Read before importing anything. One row per eligible researcher, saying
-- whether they can be placed and what their body of in-scope work is.
CREATE OR REPLACE VIEW research_staging.researcher_import_preview AS
SELECT r.scholar_id,
       r.name,
       r.affiliation_raw,
       r.country_raw,
       r.in_scope_works,
       r.latest_in_scope_year,
       r.deferred_works,
       r.identity_confidence,
       COALESCE(p.status, 'not_yet_resolved') AS placement_status,
       p.affiliation_overlap,
       g.display_name AS openalex_institution,
       p.city, p.latitude, p.longitude,
       -- A researcher is importable when they are eligible on their works
       -- AND placeable on a map. Both, not either.
       (r.eligible AND p.status = 'placed'
        AND p.latitude IS NOT NULL AND p.longitude IS NOT NULL) AS ready_to_import,
       EXISTS (SELECT 1 FROM public.researchers pr
                WHERE lower(btrim(pr.name)) = lower(btrim(r.name))) AS already_on_map
  FROM research_staging.scholar_researchers r
  LEFT JOIN research_staging.researcher_placement p USING (scholar_id)
  LEFT JOIN research_staging.institution_geo g
         ON g.openalex_institution_id = p.openalex_institution_id
 WHERE r.eligible
 ORDER BY r.in_scope_works DESC NULLS LAST, r.name;

COMMENT ON VIEW research_staging.researcher_import_preview IS
  'The import queue, read-only. ready_to_import is false until a researcher is both eligible on their works and placed at known coordinates, so nothing lands on a country centroid by default. already_on_map flags a name that exists in public.researchers, since 25 are there from the original seed and must not be duplicated.';
