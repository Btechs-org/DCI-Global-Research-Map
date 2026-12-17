-- Phase M.1 — somewhere to put the evidence.
--
-- The relevance audit has to decide each publication on its own text, and
-- right now there is no text to decide on for 205 of the 842 imported
-- works: openalex_works.abstract is null, and nothing anywhere records
-- where the paper itself can be read.
--
-- That absence is why the original classifier could only ever match
-- keywords. It had a title, sometimes an abstract, and a regex. There was
-- no field in which a reason could be written, so no reason ever was —
-- scope_evidence holds the regex fragment that matched ("blockchain +
-- sharding"), which is a note about a string comparison and not evidence
-- that a paper concerns Bitcoin.
--
-- Two tables, kept apart on purpose, the same split as institution_geo and
-- researcher_placement:
--
--   work_evidence     what was retrieved. A cache of facts from OpenAlex.
--                     Safe to delete and refetch.
--   relevance_audit   what was decided and why. Survives a refetch.
--
-- relevance_audit is added in the next phase, once there is evidence to
-- audit. This phase only builds the retrieval side.

CREATE TABLE IF NOT EXISTS research_staging.work_evidence (
  openalex_id   text PRIMARY KEY
                  REFERENCES research_staging.openalex_works(openalex_id) ON DELETE CASCADE,

  -- Where the paper can actually be read, which is the part the audit
  -- needs and the import never captured. OpenAlex distinguishes the
  -- best open-access copy from the publisher's record; both are kept,
  -- because a landing page is citable and a PDF is readable and the audit
  -- wants whichever it can get.
  is_oa             boolean,
  oa_status         text,          -- gold, green, hybrid, bronze, closed
  pdf_url           text,
  landing_page_url  text,
  license           text,
  work_type         text,          -- article, preprint, book-chapter, …
  language          text,

  -- Set when the full text was actually retrieved and read, as opposed to
  -- merely locatable. Null means nobody has opened it.
  fulltext_chars    integer,
  fulltext_source   text,          -- which url the text came from

  fetched_at        timestamptz NOT NULL DEFAULT now(),
  -- A retrieval that failed is recorded rather than retried blindly, and
  -- is distinguishable from a paper that has no open copy. Conflating
  -- "we could not fetch it" with "it is not available" is how a transport
  -- failure becomes a finding.
  fetch_error       text
);

CREATE INDEX IF NOT EXISTS work_evidence_oa_idx   ON research_staging.work_evidence (is_oa);
CREATE INDEX IF NOT EXISTS work_evidence_err_idx  ON research_staging.work_evidence (fetch_error)
  WHERE fetch_error IS NOT NULL;

COMMENT ON TABLE research_staging.work_evidence IS
  'Retrieval results per publication: whether an open copy exists, where it is, and whether its full text has been read. Facts only; the audit verdict lives in relevance_audit. Deleting a row loses nothing but a refetch.';

COMMENT ON COLUMN research_staging.work_evidence.fulltext_chars IS
  'Length of the full text actually retrieved. Null means the paper was located but not opened, so an audit resting on title and abstract alone must say so rather than implying the full text was consulted.';

-- ---------------------------------------------------------------------
-- What the audit will have to work with
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW research_staging.work_evidence_coverage AS
SELECT
  w.openalex_id,
  w.title,
  w.doi,
  w.publication_year,
  w.scope_kind,
  w.scope_evidence,
  (iw.work_id IS NOT NULL)                              AS is_live_on_map,
  (NULLIF(btrim(COALESCE(w.abstract, '')), '') IS NOT NULL) AS has_abstract,
  e.is_oa,
  e.oa_status,
  COALESCE(e.pdf_url, e.landing_page_url)               AS readable_at,
  (e.fulltext_chars IS NOT NULL)                        AS fulltext_read,
  e.fetch_error,
  /* The strongest evidence available for this publication, which is what
     the audit must cite. Ordered deliberately: the brief's hierarchy is
     full text, then abstract, then title, and a verdict may never claim a
     stronger source than this column names. */
  CASE
    WHEN e.fulltext_chars IS NOT NULL                              THEN 'full_text'
    WHEN NULLIF(btrim(COALESCE(w.abstract, '')), '') IS NOT NULL    THEN 'abstract'
    ELSE 'title_only'
  END AS best_evidence_source
  FROM research_staging.openalex_works w
  LEFT JOIN research_staging.work_evidence e USING (openalex_id)
  LEFT JOIN research_staging.imported_works iw
         ON iw.openalex_id = w.openalex_id AND iw.is_primary;

COMMENT ON VIEW research_staging.work_evidence_coverage IS
  'Per publication, the best evidence available to the audit. best_evidence_source is a ceiling: a verdict citing full text for a row that reads title_only is a fabricated citation.';

SELECT
  count(*)                                                        AS staged_works,
  count(*) FILTER (WHERE is_live_on_map)                          AS live_on_map,
  count(*) FILTER (WHERE is_live_on_map AND best_evidence_source = 'title_only') AS live_title_only,
  count(*) FILTER (WHERE is_live_on_map AND has_abstract)         AS live_with_abstract,
  count(*) FILTER (WHERE is_live_on_map AND fulltext_read)        AS live_fulltext_read
  FROM research_staging.work_evidence_coverage;
