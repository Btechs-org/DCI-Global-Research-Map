-- ===================================================================
-- PHASE J.4 — Eligibility by substantive body of work, and somewhere to
-- put the works it is measured from.
--
-- Additive, staging only, safe to re-run.
--
-- WHY THE SHARE RULE WAS ABANDONED
--
-- J.3 recorded "mostly in-scope": a majority of a researcher's work. Two
-- measurements against full OpenAlex records killed it:
--
--   Roger Wattenhofer (ETH Zurich)   75 in-scope of 1,173   6.4%
--   Rainer Böhme (Innsbruck)         ~25 in-scope of 216    ~12%
--
-- Wattenhofer's in-scope papers include "Information propagation in the
-- Bitcoin network" and "Bitcoin Transaction Malleability and MtGox".
-- Böhme is among the most cited researchers in Bitcoin security economics.
-- Both fail a majority test, and they fail BECAUSE they are eminent: a long
-- career spans many topics, so in-scope work is always a minority of
-- lifetime output. The researchers a share rule admits are those with short
-- or narrow records.
--
-- The rule inverted its own purpose. It was meant to exclude people whose
-- Bitcoin work is incidental; it excluded those for whom it is foundational.
--
-- This was invisible while the only evidence was the workbook's five
-- captured papers, which are selected for being on-topic. It is why
-- scope_basis exists.
--
-- THE RULE NOW (decided by Pauloes, 2026-11-04)
--
--   Eligible = at least 3 in-scope works, at least one of them from the
--   last 8 years. An absolute body of work, not a proportion. Recency
--   keeps the map from filling with people who left the field a decade ago.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. Works as OpenAlex reports them ---------------------------
-- Separate from scholar_papers, which holds what the workbook claimed. A
-- work the workbook never mentioned is not a workbook paper, and conflating
-- the two would lose which source said what.
CREATE TABLE IF NOT EXISTS research_staging.openalex_works (
  openalex_id      text PRIMARY KEY,
  title            text NOT NULL,
  title_norm       text NOT NULL,
  abstract         text,
  publication_year integer,
  doi              text,
  venue            text,
  cited_by_count   integer,
  topics           jsonb,
  concepts         jsonb,
  -- Relevance, decided per work and never inherited from a person.
  scope_kind       text REFERENCES research_staging.scope_kinds(id),
  scope_confidence numeric(3,2) CHECK (scope_confidence IS NULL OR scope_confidence BETWEEN 0 AND 1),
  scope_evidence   text,
  scope_method     text,        -- 'rule' | 'topics' | 'claude'
  scope_decided_at timestamptz,
  first_seen_run   uuid REFERENCES research_staging.source_runs(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS openalex_works_scope_idx ON research_staging.openalex_works (scope_kind);
CREATE INDEX IF NOT EXISTS openalex_works_year_idx  ON research_staging.openalex_works (publication_year);
CREATE INDEX IF NOT EXISTS openalex_works_title_idx ON research_staging.openalex_works (title_norm);

-- One work has many authors in this set; one author has many works.
CREATE TABLE IF NOT EXISTS research_staging.openalex_authorships (
  openalex_id  text NOT NULL REFERENCES research_staging.openalex_works(openalex_id) ON DELETE CASCADE,
  scholar_id   text NOT NULL REFERENCES research_staging.scholar_researchers(scholar_id) ON DELETE CASCADE,
  author_position text,
  PRIMARY KEY (openalex_id, scholar_id)
);

-- ---------- 2. Eligibility, recorded with its reasoning -----------------
ALTER TABLE research_staging.scholar_researchers
  ADD COLUMN IF NOT EXISTS works_fetched_at      timestamptz,
  ADD COLUMN IF NOT EXISTS in_scope_works        integer,
  ADD COLUMN IF NOT EXISTS latest_in_scope_year  integer,
  ADD COLUMN IF NOT EXISTS deferred_works        integer,
  ADD COLUMN IF NOT EXISTS eligible              boolean,
  ADD COLUMN IF NOT EXISTS eligibility_reason    text;

COMMENT ON COLUMN research_staging.scholar_researchers.eligibility_reason IS
  'Why this researcher passed or failed in words, e.g. "7 in-scope works, '
  'most recent 2024" or "2 in-scope works, needs 3". Readable without '
  'recomputing the rule.';

-- The share columns from J.3 stay, unused, as the record of a rule that was
-- tried and found to invert. Dropping them would erase the evidence.
COMMENT ON COLUMN research_staging.scholar_researchers.in_scope_share IS
  'SUPERSEDED. The share-of-career rule excluded Wattenhofer at 6.4% and '
  'Böhme at 12%. Kept for reference; eligibility now uses in_scope_works.';

-- ---------- 3. Say what scope_status actually is ------------------------
-- It is the keyword triage that ordered the enrichment queue, not a scope
-- decision — the pass whose top "core_bitcoin" paper was Hyperledger
-- Fabric. Leaving a column called scope_status holding something that is
-- not the scope is how someone trusts it in three months.
ALTER TABLE research_staging.scholar_researchers
  RENAME COLUMN scope_status TO triage_bucket;
ALTER TABLE research_staging.scholar_papers
  RENAME COLUMN scope_status TO triage_bucket;

COMMENT ON COLUMN research_staging.scholar_researchers.triage_bucket IS
  'Keyword triage over the workbook''s own label strings, used only to '
  'order the enrichment queue. NOT a relevance decision — see scope_kind '
  'on the works for that.';

-- ---------- 4. Review surface -------------------------------------------
DROP VIEW IF EXISTS research_staging.researcher_scope_review;
CREATE VIEW research_staging.researcher_scope_review AS
SELECT r.scholar_id, r.name, r.country_raw, r.affiliation_raw,
       r.openalex_author_id, r.identity_confidence,
       r.in_scope_works, r.latest_in_scope_year, r.deferred_works,
       r.eligible, r.eligibility_reason, r.import_status,
       r.in_scope_works >= 3
         AND r.latest_in_scope_year >= EXTRACT(YEAR FROM now())::int - 8 AS passes_rule
  FROM research_staging.scholar_researchers r
 WHERE r.works_fetched_at IS NOT NULL;

REVOKE ALL ON ALL TABLES IN SCHEMA research_staging FROM anon, authenticated;
ALTER TABLE research_staging.openalex_works       ENABLE ROW LEVEL SECURITY;
ALTER TABLE research_staging.openalex_authorships ENABLE ROW LEVEL SECURITY;

-- ---------- Verification ------------------------------------------------
SELECT 'works + authorship tables' AS check, count(*) AS n
  FROM information_schema.tables
 WHERE table_schema='research_staging'
   AND table_name IN ('openalex_works','openalex_authorships');

SELECT 'scope_status renamed away' AS check,
       count(*) FILTER (WHERE column_name='scope_status') AS should_be_zero,
       count(*) FILTER (WHERE column_name='triage_bucket') AS should_be_two
  FROM information_schema.columns
 WHERE table_schema='research_staging'
   AND table_name IN ('scholar_researchers','scholar_papers');

SELECT 'anon/authenticated grants (must be 0)' AS check, count(*) AS n
  FROM information_schema.role_table_grants
 WHERE table_schema='research_staging' AND grantee IN ('anon','authenticated');
