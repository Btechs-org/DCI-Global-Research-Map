-- Phase J.5 — record what kind of record a work actually is.
--
-- Two things in the first run's output are not relevance problems and
-- cannot be fixed by relevance rules.
--
-- "Cryptocurrencies and Blockchain Technology" and "Data Privacy
-- Management, Cryptocurrencies and Blockchain Technology" are LNCS
-- proceedings volumes — front matter for a conference, with an editor
-- list and no content. They are not papers and no rule should be bent to
-- accommodate them. OpenAlex already says so, in `type` and the legacy
-- `is_paratext` flag, and we were discarding both.
--
-- "RETRACTED: Cryptocurrencies as a financial asset: A systematic
-- analysis" is worse: a retracted paper currently counts toward a
-- researcher's in-scope total exactly like a sound one. OpenAlex carries
-- `is_retracted`. A map that puts someone on it partly on the strength of
-- retracted work is a map with a credibility problem, and it would be
-- found by a reader rather than by us.
--
-- Nullable on purpose: the 204 works already staged predate this and will
-- read NULL until refetched, and NULL here means "not recorded", which is
-- a different claim from false.
ALTER TABLE research_staging.openalex_works
  ADD COLUMN IF NOT EXISTS work_type    text,
  ADD COLUMN IF NOT EXISTS is_retracted boolean,
  ADD COLUMN IF NOT EXISTS is_paratext  boolean;

COMMENT ON COLUMN research_staging.openalex_works.work_type IS
  'OpenAlex work.type verbatim (article, book-chapter, paratext, editorial, ...). Recorded before any skip rule is written, so the rule can be based on what the corpus actually contains.';
COMMENT ON COLUMN research_staging.openalex_works.is_retracted IS
  'OpenAlex work.is_retracted. Excluded from in-scope counts: retracted work must not earn anyone a place on the map.';
COMMENT ON COLUMN research_staging.openalex_works.is_paratext IS
  'OpenAlex work.is_paratext. Front matter, editor lists and proceedings volumes rather than research.';

-- Manual adjudications must survive a rules re-run. Without this, the
-- next reclassification silently overwrites every judgement call a human
-- made, and nothing in the output would say it had happened.
COMMENT ON COLUMN research_staging.openalex_works.scope_method IS
  'rule = decided by scope-rules.ts and safe to recompute. manual = adjudicated by hand; reclassify-works.ts must leave it alone unless --override-manual is passed.';
