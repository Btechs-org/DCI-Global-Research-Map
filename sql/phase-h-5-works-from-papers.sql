-- ===================================================================
-- PHASE H.5 — Papers become rows, so they can be rebutted.
--
-- Requires H.2 (works, work_authors, rebuttals).
--
-- WHY THIS EXISTS
--
-- H.2 created `works` and pointed rebuttals at it:
--
--     rebuttals.work_id UUID NOT NULL REFERENCES public.works(id)
--
-- and then never put anything in it. Papers still live as a JSONB array of
-- {title, url} on researchers.notable_papers, which means there is no row a
-- rebuttal can attach to and the feature cannot be built at all.
--
-- This migrates them. It is ADDITIVE: notable_papers is left exactly as it
-- is and every existing reader keeps working. works becomes a second,
-- richer view of the same data, and new features build on that.
--
-- A win beyond rebuttals: a co-authored paper is currently stored once per
-- author, so the same work appears two or three times across the site. Here
-- it collapses into one work with several work_authors rows.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 0. Before ---------------------------------------------------
SELECT 'before' AS check,
       (SELECT count(*) FROM public.works)                                  AS works_rows,
       (SELECT COALESCE(sum(jsonb_array_length(COALESCE(notable_papers,'[]'::jsonb))),0)
          FROM public.researchers)                                          AS paper_entries;

-- ---------- 1. Identity for a paper ------------------------------------
-- Title is the only thing every entry reliably has — many have no URL and
-- none have a DOI yet. Normalised title is therefore the dedupe key, which
-- is also what collapses the per-author duplicates.
--
-- Two genuinely different papers sharing an exact title would merge. At 30-odd
-- papers that is not a real risk, and when DOIs arrive they become the key.
CREATE UNIQUE INDEX IF NOT EXISTS idx_works_title_key
  ON public.works (lower(btrim(title)));

-- ---------- 2. Papers -> works -----------------------------------------
WITH expanded AS (
  SELECT r.id                                            AS researcher_id,
         btrim(p.value->>'title')                        AS title,
         NULLIF(btrim(COALESCE(p.value->>'url','')), '') AS url,
         p.ord                                           AS author_order
    FROM public.researchers r
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers,'[]'::jsonb))
         WITH ORDINALITY AS p(value, ord)
   WHERE btrim(COALESCE(p.value->>'title','')) <> ''
     AND char_length(btrim(p.value->>'title')) BETWEEN 3 AND 500
)
INSERT INTO public.works (title, url, review_status, review_status_source, review_status_at)
SELECT DISTINCT ON (lower(btrim(e.title)))
       e.title,
       e.url,
       'unknown',                       -- C8 is a separate editorial pass
       'migrated from notable_papers',
       NOW()
  FROM expanded e
 -- Prefer the copy that carries a link when the same title appears twice.
 ORDER BY lower(btrim(e.title)), (e.url IS NOT NULL) DESC, e.url
ON CONFLICT (lower(btrim(title))) DO NOTHING;

-- ---------- 3. Authorship ----------------------------------------------
WITH expanded AS (
  SELECT r.id AS researcher_id,
         btrim(p.value->>'title') AS title,
         p.ord AS author_order
    FROM public.researchers r
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers,'[]'::jsonb))
         WITH ORDINALITY AS p(value, ord)
   WHERE btrim(COALESCE(p.value->>'title','')) <> ''
     AND char_length(btrim(p.value->>'title')) BETWEEN 3 AND 500
)
INSERT INTO public.work_authors (work_id, researcher_id, author_order)
SELECT w.id, e.researcher_id, min(e.author_order)::INT
  FROM expanded e
  JOIN public.works w ON lower(btrim(w.title)) = lower(btrim(e.title))
 GROUP BY w.id, e.researcher_id
ON CONFLICT (work_id, researcher_id) DO NOTHING;

-- ---------- 4. A rebuttal may point at a work on the map ---------------
-- The response was external-only: title + url. It should also be able to be
-- something already mapped here, so a reply published by another researcher
-- on this site links to that record rather than duplicating it.
ALTER TABLE public.rebuttals
  ADD COLUMN IF NOT EXISTS response_work_id UUID REFERENCES public.works(id) ON DELETE SET NULL;

-- With an on-map target the URL is redundant, so it stops being mandatory —
-- but a rebuttal must still resolve to *something*.
ALTER TABLE public.rebuttals ALTER COLUMN response_url DROP NOT NULL;

ALTER TABLE public.rebuttals DROP CONSTRAINT IF EXISTS rebuttal_resolves_somewhere;
ALTER TABLE public.rebuttals ADD CONSTRAINT rebuttal_resolves_somewhere
  CHECK (response_url IS NOT NULL OR response_work_id IS NOT NULL);

-- A work cannot rebut itself.
ALTER TABLE public.rebuttals DROP CONSTRAINT IF EXISTS rebuttal_not_self;
ALTER TABLE public.rebuttals ADD CONSTRAINT rebuttal_not_self
  CHECK (response_work_id IS NULL OR response_work_id <> work_id);

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'after' AS check,
       (SELECT count(*) FROM public.works)        AS works_rows,
       (SELECT count(*) FROM public.work_authors) AS authorship_rows;

SELECT 'co-authored works (were duplicated before)' AS check,
       w.title, count(*) AS authors
  FROM public.work_authors wa
  JOIN public.works w ON w.id = wa.work_id
 GROUP BY w.id, w.title HAVING count(*) > 1
 ORDER BY count(*) DESC;

SELECT 'works carrying a link' AS check,
       count(*) FILTER (WHERE url IS NOT NULL) AS linked,
       count(*) FILTER (WHERE url IS NULL)     AS unlinked
  FROM public.works;

SELECT 'every paper title became a work' AS check,
       NOT EXISTS (
         SELECT 1
           FROM public.researchers r
           CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers,'[]'::jsonb)) p
          WHERE btrim(COALESCE(p.value->>'title','')) <> ''
            AND char_length(btrim(p.value->>'title')) BETWEEN 3 AND 500
            AND NOT EXISTS (SELECT 1 FROM public.works w
                             WHERE lower(btrim(w.title)) = lower(btrim(p.value->>'title')))
       ) AS should_be_true;
