-- ===================================================================
-- PHASE J.2 — Record how an author identity was decided, not just what
-- it was decided to be.
--
-- Additive, staging only, safe to re-run.
--
-- The brief forbids merging researchers on matching names alone. Honouring
-- that needs two things the J.1 tables cannot hold: a confidence score, and
-- the candidates that were rejected. Without the rejects, a wrong match is
-- unreviewable — you can see the answer but not the question, so the only
-- way to check it is to redo the search and spend the budget again.
-- ===================================================================
SET search_path = public, extensions;

ALTER TABLE research_staging.scholar_researchers
  ADD COLUMN IF NOT EXISTS identity_confidence numeric(3,2)
    CHECK (identity_confidence IS NULL OR identity_confidence BETWEEN 0 AND 1),
  ADD COLUMN IF NOT EXISTS identity_candidates jsonb,
  ADD COLUMN IF NOT EXISTS identity_decided_at timestamptz,
  ADD COLUMN IF NOT EXISTS enrich_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS enrich_error text;

COMMENT ON COLUMN research_staging.scholar_researchers.identity_candidates IS
  'Every candidate the matcher scored, winner and losers, with the component '
  'scores. This is what makes a questionable match reviewable without '
  're-querying the provider.';

CREATE INDEX IF NOT EXISTS scholar_researchers_unresolved_idx
  ON research_staging.scholar_researchers (scope_status, identity_confidence)
  WHERE openalex_author_id IS NULL;

REVOKE ALL ON research_staging.scholar_researchers FROM anon, authenticated;

SELECT 'identity columns present' AS check, count(*) AS n
  FROM information_schema.columns
 WHERE table_schema='research_staging' AND table_name='scholar_researchers'
   AND column_name IN ('identity_confidence','identity_candidates',
                       'identity_decided_at','enrich_attempts','enrich_error');

SELECT 'anon/authenticated grants (must be 0)' AS check, count(*) AS n
  FROM information_schema.role_table_grants
 WHERE table_schema='research_staging' AND grantee IN ('anon','authenticated');
