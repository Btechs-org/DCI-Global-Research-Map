-- Phase M.4 — act on the audit.
--
-- Quarantines every live publication the audit judged out_of_scope or
-- needs_review, and makes the public surfaces respect the flag. Both
-- halves are required: hiding without filtering changes nothing on
-- screen, and filtering without hiding changes nothing at all.
--
-- Decided: out_of_scope AND needs_review both come off the public map. A
-- publication is shown when there is a sentence of evidence behind it, and
-- not otherwise. 118-odd review-queue papers are genuine borderline work
-- rather than junk, and they return as each is resolved.
--
-- NOT touched: the 24 publications that predate the staging pipeline. They
-- have no audit row because the audit keys on an OpenAlex id they never
-- had, and they were curated by hand, which is its own evidence. They stay
-- public and are excluded from these counts.
--
-- TO REVERSE THE WHOLE THING:
--
--   UPDATE public.works SET visibility = 'public' WHERE visibility = 'quarantined';
--   UPDATE research_staging.relevance_audit SET applied_at = NULL;
--
-- Nothing is deleted here. Every row, DOI, abstract, authorship link and
-- import provenance record survives, which is why that reversal is two
-- statements rather than a re-import.
--
-- TO RESTORE ONE PUBLICATION after review:
--
--   UPDATE research_staging.relevance_audit
--      SET reviewed_status = 'verified_bitcoin', reviewed_by = 'you',
--          reviewed_at = now(), review_note = 'read the paper; it is about X'
--    WHERE openalex_id = '...';
--   -- then re-run this file: it reads COALESCE(reviewed_status, proposed_status).

-- ---------------------------------------------------------------------
-- 1. Teach the public surfaces about visibility
-- ---------------------------------------------------------------------
-- The three functions the researcher page, the institution page and search
-- read. The moderation functions are deliberately left alone: an
-- administrator reviewing a quarantined work needs to be able to see it.

CREATE OR REPLACE FUNCTION public.researcher_works(p_researcher_id uuid)
RETURNS TABLE(work_id uuid, title text, url text, review_status text,
              rebuttal_count integer, interest_count integer,
              abstract text, venue text, published_on date)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT w.id, w.title, w.url, w.review_status,
         (SELECT count(*)::INT FROM public.rebuttals rb
           WHERE rb.work_id = w.id AND rb.status = 'verified'),
         (SELECT COALESCE(ic.interest_count,0) FROM public.interest_counts ic
           WHERE ic.subject_type = 'work' AND ic.subject_id = w.id::TEXT),
         w.abstract, w.venue, w.published_on
    FROM public.works w
    JOIN public.work_authors wa ON wa.work_id = w.id
   WHERE wa.researcher_id = p_researcher_id
     AND w.visibility = 'public'
   ORDER BY wa.author_order NULLS LAST, w.title;
$function$;

GRANT EXECUTE ON FUNCTION public.researcher_works(uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.entity_works(p_entity_id text)
RETURNS TABLE(work_id uuid, title text, url text, review_status text,
              author_name text, author_slug text,
              rebuttal_count integer, interest_count integer,
              abstract text, venue text, published_on date)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT DISTINCT ON (w.id)
         w.id, w.title, w.url, w.review_status,
         r.name, r.slug,
         (SELECT count(*)::INT FROM public.rebuttals rb
           WHERE rb.work_id = w.id AND rb.status = 'verified'),
         (SELECT COALESCE(ic.interest_count,0) FROM public.interest_counts ic
           WHERE ic.subject_type = 'work' AND ic.subject_id = w.id::TEXT),
         w.abstract, w.venue, w.published_on
    FROM public.works w
    JOIN public.work_authors wa ON wa.work_id = w.id
    JOIN public.researchers r   ON r.id = wa.researcher_id
    JOIN public.affiliations a  ON a.researcher_id = r.id AND a.entity_id = p_entity_id
   WHERE w.visibility = 'public'
   ORDER BY w.id, wa.author_order NULLS LAST;
$function$;

GRANT EXECUTE ON FUNCTION public.entity_works(text) TO anon, authenticated, service_role;

-- The original definition with one line added, and the differences from
-- that original are worth naming because a rewrite from memory had all
-- four of them wrong: it is STABLE and deliberately NOT security definer,
-- so the caller's own permissions apply; it needs 'extensions' on the
-- search path for similarity(); it refuses an empty query rather than
-- returning the whole table; and it ranks by trigram similarity rather
-- than alphabetically. Only the visibility predicate is new.
CREATE OR REPLACE FUNCTION public.search_works(p_query text, p_limit integer DEFAULT 10)
RETURNS TABLE(work_id uuid, title text, url text)
LANGUAGE sql
STABLE
SET search_path TO 'public', 'extensions'
AS $function$
  SELECT w.id, w.title, w.url
    FROM public.works w
   WHERE p_query IS NOT NULL AND btrim(p_query) <> ''
     AND w.title ILIKE '%' || btrim(p_query) || '%'
     AND w.visibility = 'public'
   ORDER BY similarity(w.title, btrim(p_query)) DESC, w.title
   LIMIT LEAST(COALESCE(p_limit,10), 25);
$function$;

-- ---------------------------------------------------------------------
-- 2. Quarantine
-- ---------------------------------------------------------------------
-- COALESCE(reviewed_status, proposed_status): a person's decision outranks
-- the classifier, so re-running this file after a review restores what the
-- reviewer verified rather than re-hiding it.
WITH decided AS (
  SELECT a.openalex_id, a.work_id,
         COALESCE(a.reviewed_status, a.proposed_status) AS status
    FROM research_staging.relevance_audit a
   WHERE a.work_id IS NOT NULL
)
UPDATE public.works w
   SET visibility = CASE
         WHEN d.status IN ('out_of_scope', 'needs_review', 'duplicate') THEN 'quarantined'
         ELSE 'public'
       END,
       updated_at = now()
  FROM decided d
 WHERE w.id = d.work_id
   AND w.visibility <> CASE
         WHEN d.status IN ('out_of_scope', 'needs_review', 'duplicate') THEN 'quarantined'
         ELSE 'public'
       END;

UPDATE research_staging.relevance_audit a
   SET applied_at = now()
 WHERE a.work_id IS NOT NULL
   AND a.applied_at IS NULL;

-- ---------------------------------------------------------------------
-- 3. What the map now shows
-- ---------------------------------------------------------------------
SELECT
  (SELECT count(*) FROM public.works)                                     AS works_total,
  (SELECT count(*) FROM public.works WHERE visibility = 'public')         AS public_works,
  (SELECT count(*) FROM public.works WHERE visibility = 'quarantined')    AS quarantined,
  (SELECT count(*) FROM public.works w
    WHERE w.visibility = 'public'
      AND NOT EXISTS (SELECT 1 FROM research_staging.relevance_audit a WHERE a.work_id = w.id))
                                                                           AS public_but_unaudited,
  (SELECT count(*) FROM public.researchers)                               AS researchers_total,
  (SELECT count(DISTINCT wa.researcher_id) FROM public.work_authors wa
     JOIN public.works w ON w.id = wa.work_id AND w.visibility = 'public') AS researchers_with_public_work,
  (SELECT count(*) FROM public.work_authors)                              AS authorship_links_intact;
