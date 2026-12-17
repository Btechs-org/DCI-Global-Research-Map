-- Phase L.10 — make the publications readable.
--
-- 866 works are on the map and 11 of them have a link. WorksSection.tsx
-- renders the title as a hyperlink only when works.url is set, so 855
-- titles are plain text: a list of papers you cannot open. There is also
-- nothing to expand, because public.works has no abstract column at all.
--
-- Both gaps are fillable from what is already here. 774 works have a DOI,
-- and a DOI is a link by definition. 677 have an abstract sitting in
-- research_staging.openalex_works, which was fetched, classified on, and
-- then left behind at import because the destination table had nowhere to
-- put it.

-- ---------------------------------------------------------------------
-- 1. A DOI is a link
-- ---------------------------------------------------------------------
-- doi.org resolves to the publisher's record, which is the citable
-- location even when the full text sits behind it. Stored rather than
-- built in the client so that a work with a real landing page or an
-- open-access PDF can have url overwritten later without the UI needing
-- to know which kind of link it is holding.
UPDATE public.works
   SET url = 'https://doi.org/' || btrim(doi),
       updated_at = now()
 WHERE url IS NULL
   AND NULLIF(btrim(COALESCE(doi, '')), '') IS NOT NULL;

-- ---------------------------------------------------------------------
-- 2. Somewhere to put the abstract
-- ---------------------------------------------------------------------
ALTER TABLE public.works ADD COLUMN IF NOT EXISTS abstract text;

COMMENT ON COLUMN public.works.abstract IS
  'Abstract as published, from OpenAlex. Reconstructed from its inverted index at fetch time and capped at 4000 characters there. Null is common and means not available, not empty.';

-- Where several versions of one title were merged, the longest abstract
-- wins: an extended version usually carries the fuller one, and a
-- conference abstract is often a truncation of the journal one.
UPDATE public.works w
   SET abstract = src.abstract,
       updated_at = now()
  FROM (
    SELECT iw.work_id,
           (array_agg(ow.abstract ORDER BY length(ow.abstract) DESC))[1] AS abstract
      FROM research_staging.imported_works iw
      JOIN research_staging.openalex_works ow USING (openalex_id)
     WHERE NULLIF(btrim(COALESCE(ow.abstract, '')), '') IS NOT NULL
     GROUP BY iw.work_id
  ) src
 WHERE w.id = src.work_id
   AND w.abstract IS NULL;

-- ---------------------------------------------------------------------
-- 3. Return it to the pages
-- ---------------------------------------------------------------------
-- A function's OUT columns cannot be changed by CREATE OR REPLACE, so
-- these are dropped and recreated. DROP takes the grants with it, so anon
-- and authenticated are re-granted below — without that the publication
-- lists would simply come back empty for everybody who is not signed in,
-- which is most visitors.
--
-- venue and published_on go along with the abstract: a publication list
-- that cannot say where or when something was published is a list of
-- titles. Only the year is meaningful — published_on holds January 1st
-- because OpenAlex supplies a year and the column is a date.
DROP FUNCTION IF EXISTS public.researcher_works(uuid);

CREATE FUNCTION public.researcher_works(p_researcher_id uuid)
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
   ORDER BY wa.author_order NULLS LAST, w.title;
$function$;

GRANT EXECUTE ON FUNCTION public.researcher_works(uuid) TO anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.entity_works(text);

CREATE FUNCTION public.entity_works(p_entity_id text)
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
   ORDER BY w.id, wa.author_order NULLS LAST;
$function$;

GRANT EXECUTE ON FUNCTION public.entity_works(text) TO anon, authenticated, service_role;

SELECT
  (SELECT count(*) FROM public.works)                            AS works,
  (SELECT count(*) FROM public.works WHERE url IS NOT NULL)      AS with_link,
  (SELECT count(*) FROM public.works WHERE abstract IS NOT NULL) AS with_abstract,
  (SELECT count(*) FROM public.works
    WHERE url IS NULL AND abstract IS NULL)                       AS neither;
