-- Phase J.7 — route human attention to the calls that carry the weight.
--
-- Share of career is the wrong ELIGIBILITY rule and the right REVIEW
-- signal. Rejecting someone for a low in-scope share punishes the eminent:
-- Wattenhofer has 46 in-scope works out of 1,173. But a researcher whose 7
-- in-scope papers sit beside 114 deferred ones is on the map because of
-- seven individual calls, and those are exactly the calls worth a human's
-- eyes. Bouri's seven turned out to be six errors and an editorial.
--
-- A view rather than a column: it is derived, it will be redefined as the
-- rules change, and nothing should be able to drift out of sync with the
-- counts it is computed from.
CREATE OR REPLACE VIEW research_staging.researcher_precision_review AS
SELECT
  r.scholar_id,
  r.name,
  r.in_scope_works,
  r.deferred_works,
  r.latest_in_scope_year,
  r.eligible,
  r.eligibility_reason,
  ROUND(r.in_scope_works::numeric
        / NULLIF(r.in_scope_works + r.deferred_works, 0), 3) AS in_scope_share,
  CASE
    WHEN NOT COALESCE(r.eligible, false) THEN 'not eligible, nothing to review'
    WHEN r.in_scope_works + r.deferred_works < 10 THEN 'small corpus, read all of it'
    WHEN r.in_scope_works::numeric
         / NULLIF(r.in_scope_works + r.deferred_works, 0) < 0.25
      THEN 'LOW SHARE: eligibility rests on few calls among many, read them'
    ELSE 'clear'
  END AS review_verdict
FROM research_staging.scholar_researchers r
WHERE r.works_fetched_at IS NOT NULL;

COMMENT ON VIEW research_staging.researcher_precision_review IS
  'Routes human attention to the researchers whose eligibility depends on a handful of relevance calls. Not an eligibility rule: a low in-scope share is normal for prolific researchers and says only that the few in-scope calls carry all the weight.';
