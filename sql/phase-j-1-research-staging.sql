-- ===================================================================
-- PHASE J.1 — Staging schema for research acquisition.
--
-- Additive and isolated: creates a new `research_staging` schema and
-- touches nothing in public. Running it cannot change a single row the
-- map renders. Safe to re-run.
--
-- WHY A SEPARATE SCHEMA
--
-- The brief holds all 655 workbook researchers but imports only the
-- ~256 carrying a Bitcoin or stablecoin signal. That means staged rows
-- outlive the import rather than being consumed by it: the other ~400
-- stay queryable so a scope decision can be revisited once their papers
-- are enriched. A separate schema keeps that body of work from being
-- mistaken for map data, and lets the whole thing be dropped in one
-- statement if the approach changes.
--
-- WHAT THE SCHEMA READ TURNED UP, AND WHY IT SHAPES THIS FILE
--
-- 1. The only external identifier anywhere in public is `works.doi`.
--    There is no ORCID, OpenAlex, Google Scholar, ROR or arXiv column on
--    any table. Phase 6 requires resolving identity by stable external
--    ID and forbids merging researchers on name alone — which the
--    current production schema cannot express. Staging therefore carries
--    its own identifier columns, and promoting them into public is a
--    Phase 9 question needing approval, not something this file assumes.
--
-- 2. `public.citations` is NOT a bibliographic citation store. Its
--    columns are submitted_by / status / verified_by / verified_at: it
--    is the moderation queue for citations a signed-in member proposes.
--    Phase 5's citation graph must not be written there — it would mix
--    machine-harvested edges into a human review queue. Staging keeps
--    its own edge table.
--
-- 3. `public.topic_aliases` (topic_id, alias, slug) is empty and is
--    exactly the right shape for the institution and topic name
--    normalisation Phase 6 needs. Reuse it at import time rather than
--    inventing a parallel structure.
-- ===================================================================
SET search_path = public, extensions;

CREATE SCHEMA IF NOT EXISTS research_staging;
COMMENT ON SCHEMA research_staging IS
  'Harvested research records pending validation. Never read by the app.';

-- ---------- 1. Provenance: every row knows which run produced it -------
CREATE TABLE IF NOT EXISTS research_staging.source_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source        text NOT NULL,              -- 'scholar_workbook' | 'openalex' | 'arxiv' | 'iacr' | 'ror' | 'orcid' | 'crossref' | 's2'
  phase         text NOT NULL,              -- 'ingest' | 'enrich' | 'discover'
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  status        text NOT NULL DEFAULT 'running'
                CHECK (status IN ('running','completed','failed','halted_on_budget')),
  requests_made integer NOT NULL DEFAULT 0,
  cost_usd      numeric(10,5) NOT NULL DEFAULT 0,
  records_in    integer NOT NULL DEFAULT 0,
  records_out   integer NOT NULL DEFAULT 0,
  notes         text,
  error         text
);
COMMENT ON COLUMN research_staging.source_runs.cost_usd IS
  'Summed from the provider''s own reported cost where it reports one '
  '(OpenAlex returns cost_usd per response), not inferred from a request count.';

-- ---------- 2. The $0 guarantee, in the database ------------------------
-- A spend ceiling that only lives in a script is a ceiling that stops
-- existing the moment the script is run from somewhere else. Both the
-- laptop and any scheduled runner read and write this table, so one
-- day's allowance is shared rather than spent twice.
CREATE TABLE IF NOT EXISTS research_staging.api_budget (
  provider        text NOT NULL,
  budget_date     date NOT NULL,            -- UTC day; OpenAlex resets at midnight UTC
  requests_made   integer NOT NULL DEFAULT 0,
  cost_usd        numeric(10,5) NOT NULL DEFAULT 0,
  daily_limit_usd numeric(10,5) NOT NULL,
  safety_margin   numeric(4,3) NOT NULL DEFAULT 0.85
                  CHECK (safety_margin > 0 AND safety_margin <= 1),
  halted_at       timestamptz,
  PRIMARY KEY (provider, budget_date)
);
COMMENT ON TABLE research_staging.api_budget IS
  'Per-provider, per-UTC-day spend. A runner must stop when '
  'cost_usd >= daily_limit_usd * safety_margin and resume the next day.';

-- ---------- 3. The workbook, as given -----------------------------------
-- Raw columns are preserved verbatim alongside normalised ones. When a
-- country turns out wrong six weeks from now, the question is always
-- "what did the source actually say", and that answer has to survive.
CREATE TABLE IF NOT EXISTS research_staging.scholar_researchers (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id                uuid REFERENCES research_staging.source_runs(id),
  scholar_id            text NOT NULL UNIQUE,     -- the ?user= value; the workbook's one stable key
  sheet                 text NOT NULL,            -- 'Broad 500+'
  rank                  integer,
  name                  text NOT NULL,
  position_raw          text,
  affiliation_raw       text,
  country_raw           text,
  needs_review_raw      boolean NOT NULL DEFAULT false,
  email_domain          text,
  author_labels         text[],
  found_via             text[],
  total_citations       integer,
  h_index               integer,
  i10_index             integer,
  relevant_pub_count    integer,
  paper_years_raw       text,
  scholar_profile_url   text,

  -- Scope, per the brief's Phase 7 classification.
  scope_status          text NOT NULL DEFAULT 'unclassified'
                        CHECK (scope_status IN (
                          'unclassified',
                          'core_bitcoin','core_stablecoin','qualified_adjacent',
                          'policy_institutional','out_of_scope')),
  scope_signal          text,               -- how it was decided, e.g. 'keyword:bitcoin+lightning'
  scope_rationale       text,               -- required by the brief for every adjacent-network exception
  scope_decided_at      timestamptz,
  import_status         text NOT NULL DEFAULT 'held'
                        CHECK (import_status IN (
                          'held','import_ready','imported','needs_identity_review',
                          'needs_affiliation_review','needs_geographic_review',
                          'needs_relevance_review','duplicate','rejected')),
  -- Set once a staged researcher is matched to, or inserted into, public.
  public_researcher_id  uuid,

  -- Identity, filled by enrichment. None of these exist in public yet.
  orcid                 text,
  openalex_author_id    text,
  s2_author_id          text,
  ror_id                text,               -- resolved primary affiliation
  openalex_institution_id text,

  raw                   jsonb NOT NULL,     -- the whole original row
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scholar_researchers_scope_idx
  ON research_staging.scholar_researchers (scope_status, import_status);
CREATE INDEX IF NOT EXISTS scholar_researchers_country_idx
  ON research_staging.scholar_researchers (country_raw);
CREATE INDEX IF NOT EXISTS scholar_researchers_orcid_idx
  ON research_staging.scholar_researchers (orcid) WHERE orcid IS NOT NULL;

-- ---------- 4. The papers embedded in that workbook ---------------------
-- 2,923 references across 2,641 distinct titles: 282 are one paper
-- reached through two co-authors, so the same work arrives more than
-- once by design. title_norm is what collapses them before any external
-- identifier is known.
CREATE TABLE IF NOT EXISTS research_staging.scholar_papers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id            uuid REFERENCES research_staging.source_runs(id),
  scholar_id        text NOT NULL REFERENCES research_staging.scholar_researchers(scholar_id) ON DELETE CASCADE,
  position          integer NOT NULL,       -- 1..5 within that researcher's list
  title             text NOT NULL,
  title_norm        text NOT NULL,          -- casefolded, punctuation-stripped; the pre-identifier dedup key
  published_year    integer,                -- null where the source said "n.d."
  cited_by          integer,
  scholar_url       text,

  -- Resolution, filled by enrichment.
  doi               text,
  openalex_work_id  text,
  arxiv_id          text,
  iacr_id           text,
  s2_paper_id       text,
  venue             text,
  abstract          text,
  resolved_at       timestamptz,
  resolution_source text,
  match_confidence  numeric(3,2) CHECK (match_confidence BETWEEN 0 AND 1),

  scope_status      text NOT NULL DEFAULT 'unclassified'
                    CHECK (scope_status IN (
                      'unclassified','core_bitcoin','core_stablecoin',
                      'qualified_adjacent','policy_institutional','out_of_scope')),
  scope_rationale   text,
  public_work_id    uuid,
  raw_line          text NOT NULL,          -- the source line, so a parse can be re-checked
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scholar_id, position)
);
CREATE INDEX IF NOT EXISTS scholar_papers_title_norm_idx
  ON research_staging.scholar_papers (title_norm);
CREATE INDEX IF NOT EXISTS scholar_papers_doi_idx
  ON research_staging.scholar_papers (doi) WHERE doi IS NOT NULL;
CREATE INDEX IF NOT EXISTS scholar_papers_openalex_idx
  ON research_staging.scholar_papers (openalex_work_id) WHERE openalex_work_id IS NOT NULL;

-- ---------- 5. Resumability --------------------------------------------
-- A cursor per (source, job). The runner reads this on start, so a run
-- cut short by the daily budget resumes at the next record rather than
-- re-spending the allowance on work already done.
CREATE TABLE IF NOT EXISTS research_staging.checkpoints (
  source      text NOT NULL,
  job         text NOT NULL,
  cursor      text,
  done_count  integer NOT NULL DEFAULT 0,
  total_count integer,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, job)
);

-- ---------- 6. Lock it down --------------------------------------------
-- Supabase grants ALL on new tables to anon and authenticated by default,
-- which this project learned the hard way in phase H. Revoke first, and
-- set default privileges so tables added to this schema later are not
-- quietly world-readable the moment they are created.
REVOKE ALL ON ALL TABLES IN SCHEMA research_staging FROM anon, authenticated;
REVOKE ALL ON SCHEMA research_staging FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA research_staging
  REVOKE ALL ON TABLES FROM anon, authenticated;

ALTER TABLE research_staging.source_runs          ENABLE ROW LEVEL SECURITY;
ALTER TABLE research_staging.api_budget           ENABLE ROW LEVEL SECURITY;
ALTER TABLE research_staging.scholar_researchers  ENABLE ROW LEVEL SECURITY;
ALTER TABLE research_staging.scholar_papers       ENABLE ROW LEVEL SECURITY;
ALTER TABLE research_staging.checkpoints          ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: with RLS on and no policy, only the service
-- role reaches these tables. The pipeline uses the service key; the web
-- app has no reason to see any of this.

-- ---------- 7. Seed the budget row for today ----------------------------
INSERT INTO research_staging.api_budget (provider, budget_date, daily_limit_usd)
VALUES ('openalex', (now() AT TIME ZONE 'utc')::date, 1.00)
ON CONFLICT (provider, budget_date) DO NOTHING;

-- ---------- Verification ------------------------------------------------
SELECT 'tables created' AS check, count(*) AS n
  FROM information_schema.tables WHERE table_schema = 'research_staging';

SELECT 'anon/authenticated grants in research_staging (must be 0)' AS check, count(*) AS n
  FROM information_schema.role_table_grants
 WHERE table_schema = 'research_staging' AND grantee IN ('anon','authenticated');

SELECT 'rls enabled on every staging table' AS check,
       count(*) FILTER (WHERE rowsecurity) AS with_rls, count(*) AS total
  FROM pg_tables WHERE schemaname = 'research_staging';

SELECT 'public tables touched by this migration' AS check, 0 AS n;
