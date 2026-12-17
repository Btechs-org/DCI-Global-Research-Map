-- Phase L.4 — tell "no institution recorded" apart from "lookup failed".
--
-- researcher_placement.status collapsed two different problems into
-- no_institution: a workbook row that never had an institution id, and an
-- id we asked OpenAlex about and got nothing back for. The first is a gap
-- in the source data and needs a human. The second is a fetch to retry,
-- and reporting it as a fact about the researcher is how a transport
-- failure gets mistaken for a finding — the same mistake the fetch script
-- guards against with "API returned no works for this author - unverified,
-- not a relevance verdict".
--
-- A CHECK cannot be altered in place, so it is dropped and replaced. Both
-- statements run together, leaving no window in which the column is
-- unconstrained.

ALTER TABLE research_staging.researcher_placement
  DROP CONSTRAINT IF EXISTS researcher_placement_status_check;

ALTER TABLE research_staging.researcher_placement
  ADD CONSTRAINT researcher_placement_status_check
  CHECK (status IN (
    'placed',
    'weak_match',
    'name_mismatch',
    'no_geo',
    'no_institution',
    'lookup_failed'
  ));
