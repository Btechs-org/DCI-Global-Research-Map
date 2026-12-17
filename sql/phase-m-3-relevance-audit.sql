-- Phase M.3 — the audit record, and a way to hide a work without losing it.
--
-- Nothing here changes what the public map shows. The audit writes to
-- research_staging only; `visibility` is added with a default of 'public'
-- so adding the column changes nothing by itself. Quarantining anything is
-- a separate, approved step.

-- ---------------------------------------------------------------------
-- 1. Quarantine as a flag, never a delete
-- ---------------------------------------------------------------------
ALTER TABLE public.works
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public';

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'works_visibility_check') THEN
    ALTER TABLE public.works
      ADD CONSTRAINT works_visibility_check CHECK (visibility IN ('public', 'quarantined'));
  END IF;
END $do$;

CREATE INDEX IF NOT EXISTS works_visibility_idx ON public.works (visibility)
  WHERE visibility <> 'public';

COMMENT ON COLUMN public.works.visibility IS
  'quarantined hides a work from public listings and counts. The row, its DOI, its authorship links and its import provenance all survive, so restoring it is one UPDATE. Nothing is deleted by the relevance remediation.';

-- ---------------------------------------------------------------------
-- 2. One audit row per publication
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS research_staging.relevance_audit (
  openalex_id text PRIMARY KEY
    REFERENCES research_staging.openalex_works(openalex_id) ON DELETE CASCADE,
  -- Null for a staged work that was never imported, which is why the audit
  -- is keyed on the staging id rather than on works.id.
  work_id uuid REFERENCES public.works(id) ON DELETE SET NULL,

  proposed_status text NOT NULL CHECK (proposed_status IN (
    'verified_bitcoin', 'verified_stablecoin', 'qualified_adjacent',
    'needs_review', 'out_of_scope', 'duplicate')),
  category          text CHECK (category IN ('A','B','C','D')),
  qualifying_topic  text,

  -- The brief's mandatory evidence fields. evidence_passage holds the
  -- sentence the decision rested on, not the term that matched: "blockchain
  -- + sharding" is what the previous classifier recorded and it is not
  -- evidence of anything.
  evidence_source  text NOT NULL CHECK (evidence_source IN ('title','abstract','full_text','none')),
  evidence_passage text,
  reason           text NOT NULL,
  confidence       numeric CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  wants_full_text  boolean NOT NULL DEFAULT false,

  -- Which version of the policy produced this, so a re-audit under revised
  -- criteria is comparable rather than destructive.
  policy_version text NOT NULL,

  -- What the old classifier said, kept beside the new verdict. Without
  -- this the report cannot show a reviewer how a false positive was
  -- justified the first time, which the brief asks for explicitly.
  prior_scope_kind     text,
  prior_scope_evidence text,

  assessed_at timestamptz NOT NULL DEFAULT now(),

  -- Human review. Set by a person; never written by the classifier, which
  -- is why a re-run must not clear them.
  reviewed_status text CHECK (reviewed_status IS NULL OR reviewed_status IN (
    'verified_bitcoin', 'verified_stablecoin', 'qualified_adjacent',
    'needs_review', 'out_of_scope', 'duplicate')),
  reviewed_by  text,
  reviewed_at  timestamptz,
  review_note  text,

  -- Set when public visibility was actually changed to match this verdict,
  -- so "decided" and "applied" are distinguishable and a partial
  -- application is visible rather than assumed.
  applied_at timestamptz
);

CREATE INDEX IF NOT EXISTS relevance_audit_status_idx ON research_staging.relevance_audit (proposed_status);
CREATE INDEX IF NOT EXISTS relevance_audit_live_idx   ON research_staging.relevance_audit (work_id)
  WHERE work_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS relevance_audit_pending_idx ON research_staging.relevance_audit (proposed_status)
  WHERE applied_at IS NULL;

COMMENT ON TABLE research_staging.relevance_audit IS
  'One row per publication: what the policy concluded, the sentence it concluded it from, and what the previous classifier had said. Writing a row changes nothing public; applied_at records when a verdict was acted on.';

-- ---------------------------------------------------------------------
-- 3. The record-level report
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW research_staging.relevance_audit_report AS
SELECT
  a.openalex_id,
  w.title,
  w.doi,
  w.publication_year,
  lw.slug                                AS map_slug,
  (a.work_id IS NOT NULL)                AS live_on_map,
  lw.visibility,

  a.prior_scope_kind,
  a.prior_scope_evidence,
  COALESCE(a.reviewed_status, a.proposed_status) AS effective_status,
  a.proposed_status,
  a.reviewed_status,
  a.category,
  a.qualifying_topic,
  a.evidence_source,
  a.evidence_passage,
  a.reason,
  a.confidence,
  a.wants_full_text,
  a.policy_version,
  a.applied_at,

  COALESCE(e.pdf_url, e.landing_page_url) AS readable_at,
  c.best_evidence_source,

  /* A verdict may not cite a source stronger than the evidence that
     exists. This flags the contradiction rather than trusting the
     classifier: a row claiming full_text where only a title was available
     is a fabricated citation, which the brief rules out. */
  (CASE a.evidence_source WHEN 'full_text' THEN 3 WHEN 'abstract' THEN 2 WHEN 'title' THEN 1 ELSE 0 END)
  > (CASE c.best_evidence_source WHEN 'full_text' THEN 3 WHEN 'abstract' THEN 2 ELSE 1 END)
    AS evidence_overclaimed,

  (SELECT count(*) FROM public.work_authors wa WHERE wa.work_id = a.work_id) AS credited_researchers

  FROM research_staging.relevance_audit a
  JOIN research_staging.openalex_works w USING (openalex_id)
  LEFT JOIN research_staging.work_evidence e USING (openalex_id)
  LEFT JOIN research_staging.work_evidence_coverage c USING (openalex_id)
  LEFT JOIN public.works lw ON lw.id = a.work_id;

COMMENT ON VIEW research_staging.relevance_audit_report IS
  'The reviewable record-level report. effective_status is a human decision where one exists and the policy verdict otherwise. evidence_overclaimed must be false for every row before any verdict is applied.';

-- ---------------------------------------------------------------------
-- 4. What a researcher would be left with
-- ---------------------------------------------------------------------
-- The brief: a researcher is not removed because one paper is out of
-- scope. This answers the question it says to ask afterwards — whether a
-- qualifying relationship remains — without acting on it.
CREATE OR REPLACE VIEW research_staging.researcher_relevance_impact AS
SELECT r.id AS researcher_id, r.name, r.slug,
       count(*)                                                        AS works_credited,
       count(*) FILTER (WHERE a.proposed_status IN
         ('verified_bitcoin','verified_stablecoin','qualified_adjacent')) AS works_verified,
       count(*) FILTER (WHERE a.proposed_status = 'needs_review')        AS works_in_review,
       count(*) FILTER (WHERE a.proposed_status = 'out_of_scope')        AS works_out_of_scope,
       (count(*) FILTER (WHERE a.proposed_status IN
         ('verified_bitcoin','verified_stablecoin','qualified_adjacent')) = 0) AS would_have_no_qualifying_work
  FROM public.researchers r
  JOIN public.work_authors wa ON wa.researcher_id = r.id
  LEFT JOIN research_staging.relevance_audit a ON a.work_id = wa.work_id
 GROUP BY r.id, r.name, r.slug;

COMMENT ON VIEW research_staging.researcher_relevance_impact IS
  'Per researcher, how their credited works fare under the audit. would_have_no_qualifying_work flags somebody whose entire contribution is out of scope or unreviewed — a question for a person, not a trigger for removal.';
