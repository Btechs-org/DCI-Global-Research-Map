-- ===================================================================
-- PHASE J.3 — The agreed scope vocabulary, and relevance as a property
-- of papers rather than of people.
--
-- Additive, staging only, safe to re-run.
--
-- WHY THIS REPLACES THE J.1 VOCABULARY
--
-- J.1 put scope_status on the researcher and let papers inherit it. The
-- staged data shows why that cannot work: the highest-cited paper under
-- core_bitcoin is "Hyperledger Fabric: a distributed operating system for
-- permissioned blockchains", which has nothing to do with Bitcoin. It is
-- there because a researcher we tagged core_bitcoin also wrote it.
-- Relevance is a property of the work. A researcher's standing is then a
-- summary of their papers, not the other way round.
--
-- The workbook also seeds its own noise. Its About sheet states that when
-- a researcher had fewer than two on-topic papers in their top 100, their
-- most-cited papers OVERALL are listed instead — which is how
-- "Teacher-student relationships and engagement" ended up staged as
-- research for a Bitcoin map. Those rows are data about the workbook's
-- fallback rule, not about this field.
--
-- SCOPE DECIDED BY PAULOES, 2026-11-04
--
--   IN       bitcoin_protocol, bitcoin_adoption, stablecoin,
--            cbdc, smart_contract_security
--   DEFERRED market_econometrics, enterprise_blockchain
--            — not imported, deliberately kept and queryable for a later
--              look rather than discarded
--   OUT      unrelated
--
-- Researcher test: "mostly in-scope only" — the majority of a
-- researcher's work must be in scope. Applied to their full publication
-- record after enrichment, NOT to the handful of papers the workbook
-- captured, which is a small and self-selecting sample.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. Scope vocabulary as data, not a CHECK constraint --------
-- A lookup table so the categories can be reasoned about in SQL — "show
-- me everything deferred" — and extended without a migration.
CREATE TABLE IF NOT EXISTS research_staging.scope_kinds (
  id          text PRIMARY KEY,
  disposition text NOT NULL CHECK (disposition IN ('in_scope','deferred','out_of_scope')),
  label       text NOT NULL,
  note        text,
  sort_order  integer NOT NULL DEFAULT 0
);

INSERT INTO research_staging.scope_kinds (id, disposition, label, note, sort_order) VALUES
  ('bitcoin_protocol','in_scope','Bitcoin protocol & security',
   'Privacy, deanonymisation, consensus, mining, Lightning, payment channels, wallets, Taproot.',10),
  ('bitcoin_adoption','in_scope','Bitcoin adoption & sovereignty',
   'Adoption, remittances, financial inclusion, merchant use, monetary sovereignty, state policy.',20),
  ('stablecoin','in_scope','Stablecoins',
   'Fiat- and crypto-backed stablecoins, payment networks, dollarisation, reserve and depeg risk.',30),
  ('cbdc','in_scope','Central bank digital currency',
   'Included by decision: state-issued digital currency is the central-bank response the brief tracks.',40),
  ('smart_contract_security','in_scope','Smart-contract & Ethereum security',
   'Included by decision: most stablecoins settle on Ethereum, so its security is stablecoin infrastructure.',50),
  ('market_econometrics','deferred','Crypto market econometrics',
   'Volatility, hedging, safe-haven, asset pricing. Often Bitcoin-titled but about price, not the system. Kept for review.',60),
  ('enterprise_blockchain','deferred','Permissioned & enterprise blockchain',
   'Hyperledger, supply chain, IoT, healthcare, identity. Kept for review rather than discarded.',70),
  ('unrelated','out_of_scope','Unrelated',
   'Includes the workbook''s own fallback rows: a researcher''s most-cited work when they had too few on-topic papers.',80)
ON CONFLICT (id) DO UPDATE
  SET disposition=EXCLUDED.disposition, label=EXCLUDED.label,
      note=EXCLUDED.note, sort_order=EXCLUDED.sort_order;

-- ---------- 2. Per-paper relevance ------------------------------------
ALTER TABLE research_staging.scholar_papers
  ADD COLUMN IF NOT EXISTS scope_kind text REFERENCES research_staging.scope_kinds(id),
  ADD COLUMN IF NOT EXISTS scope_confidence numeric(3,2)
    CHECK (scope_confidence IS NULL OR scope_confidence BETWEEN 0 AND 1),
  ADD COLUMN IF NOT EXISTS scope_evidence text,
  ADD COLUMN IF NOT EXISTS scope_method text,   -- 'openalex_topics' | 'claude' | 'rule'
  ADD COLUMN IF NOT EXISTS openalex_topics jsonb,
  ADD COLUMN IF NOT EXISTS is_workbook_fallback boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN research_staging.scholar_papers.scope_evidence IS
  'What the decision was made from — the matched topic, phrase or abstract '
  'sentence. A classification nobody can check is a classification nobody '
  'should trust.';

CREATE INDEX IF NOT EXISTS scholar_papers_scope_kind_idx
  ON research_staging.scholar_papers (scope_kind);

-- ---------- 3. Researcher standing, derived -----------------------------
ALTER TABLE research_staging.scholar_researchers
  ADD COLUMN IF NOT EXISTS works_total integer,
  ADD COLUMN IF NOT EXISTS works_in_scope integer,
  ADD COLUMN IF NOT EXISTS in_scope_share numeric(4,3),
  ADD COLUMN IF NOT EXISTS scope_basis text;  -- 'workbook_sample' | 'openalex_full'

COMMENT ON COLUMN research_staging.scholar_researchers.scope_basis IS
  'Which evidence the share was computed from. A majority of five '
  'workbook papers and a majority of a full OpenAlex record are not the '
  'same claim, and the import rule depends on which one it is.';

-- ---------- 4. A view for reviewing, so the rule stays visible ----------
CREATE OR REPLACE VIEW research_staging.researcher_scope_review AS
SELECT r.scholar_id, r.name, r.country_raw, r.affiliation_raw,
       r.works_total, r.works_in_scope, r.in_scope_share, r.scope_basis,
       r.import_status, r.identity_confidence,
       r.in_scope_share > 0.5 AS passes_majority_rule
  FROM research_staging.scholar_researchers r
 WHERE r.in_scope_share IS NOT NULL;

REVOKE ALL ON ALL TABLES IN SCHEMA research_staging FROM anon, authenticated;
ALTER TABLE research_staging.scope_kinds ENABLE ROW LEVEL SECURITY;

-- ---------- Verification ------------------------------------------------
SELECT disposition, count(*) AS kinds, string_agg(id, ', ' ORDER BY sort_order) AS members
  FROM research_staging.scope_kinds GROUP BY disposition ORDER BY disposition;

SELECT 'paper scope columns' AS check, count(*) AS n
  FROM information_schema.columns
 WHERE table_schema='research_staging' AND table_name='scholar_papers'
   AND column_name IN ('scope_kind','scope_confidence','scope_evidence','scope_method',
                       'openalex_topics','is_workbook_fallback');

SELECT 'anon/authenticated grants (must be 0)' AS check, count(*) AS n
  FROM information_schema.role_table_grants
 WHERE table_schema='research_staging' AND grantee IN ('anon','authenticated');
