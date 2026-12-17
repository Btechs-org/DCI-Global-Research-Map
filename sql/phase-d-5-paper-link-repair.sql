-- ===================================================================
-- PHASE D.5 — Undo the mis-pairings D.4 produced.
--
-- D.4 paired notable_papers with source_links by position, as specified.
-- Where a source link really was a link to that paper, it worked. Where it
-- was a profile or department page, a specific paper title now links to a
-- university front door — which is worse than no link, because it looks
-- deliberate.
--
-- Two patterns are mechanical enough to fix in SQL:
--
--   homepage  a paper URL with no path at all (https://www.cs.princeton.edu,
--             https://www.dsn.kastel.kit.edu/). Nothing that specific ever
--             lives at a bare domain. The title stays, the link goes back to
--             reference links.
--
--   profile   an entry titled "All Research" / "All Publications". Not a
--             paper at all — a Google Scholar or personal site link that was
--             sitting in the papers array. The whole entry moves to
--             reference links.
--
-- Everything else is a judgement call and is left alone, but every
-- researcher touched here is flagged needs_review so it surfaces in the
-- admin queue rather than being quietly forgotten.
--
-- notable_papers_legacy / source_links_legacy are untouched, so D.4 can
-- still be re-derived from the originals if this goes the wrong way.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. What is about to change, and why ----------------------
WITH classified AS (
  SELECT r.name, p.ord,
         p.value->>'title' AS title,
         p.value->>'url'   AS url,
         CASE
           WHEN btrim(p.value->>'title') ~* '^all\s+(research|publications?|papers?|work)$' THEN 'profile'
           WHEN (p.value->>'url') ~ '^https?://[^/]+/?$'                                     THEN 'homepage'
           ELSE 'keep'
         END AS verdict
    FROM public.researchers r
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers, '[]'::jsonb)) WITH ORDINALITY AS p(value, ord)
)
SELECT 'will change' AS check, verdict, name, left(title, 70) AS title, url
  FROM classified
 WHERE verdict <> 'keep'
 ORDER BY verdict, name, ord;

WITH classified AS (
  SELECT CASE
           WHEN btrim(p.value->>'title') ~* '^all\s+(research|publications?|papers?|work)$' THEN 'profile'
           WHEN (p.value->>'url') ~ '^https?://[^/]+/?$'                                     THEN 'homepage'
           ELSE 'keep'
         END AS verdict
    FROM public.researchers r
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers, '[]'::jsonb)) WITH ORDINALITY AS p(value, ord)
)
SELECT 'summary' AS check, verdict, count(*) FROM classified GROUP BY verdict ORDER BY verdict;

-- ---------- 2. Repair -------------------------------------------------
WITH classified AS (
  SELECT r.id, p.ord, p.value AS entry,
         p.value->>'title' AS title,
         p.value->>'url'   AS url,
         CASE
           WHEN btrim(p.value->>'title') ~* '^all\s+(research|publications?|papers?|work)$' THEN 'profile'
           WHEN (p.value->>'url') ~ '^https?://[^/]+/?$'                                     THEN 'homepage'
           ELSE 'keep'
         END AS verdict
    FROM public.researchers r
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers, '[]'::jsonb)) WITH ORDINALITY AS p(value, ord)
),
rebuilt AS (
  SELECT id,
         -- A 'homepage' keeps its title but loses the link; a 'profile'
         -- disappears from the papers list entirely.
         COALESCE(
           jsonb_agg(
             CASE WHEN verdict = 'homepage'
                  THEN jsonb_build_object('title', title, 'url', NULL)
                  ELSE entry END
             ORDER BY ord
           ) FILTER (WHERE verdict <> 'profile'),
           '[]'::jsonb) AS papers,
         COALESCE(
           array_agg(url ORDER BY ord) FILTER (WHERE verdict <> 'keep' AND url IS NOT NULL),
           '{}'::text[]) AS demoted,
         count(*) FILTER (WHERE verdict <> 'keep') AS touched
    FROM classified
   GROUP BY id
)
UPDATE public.researchers r
   SET notable_papers = rebuilt.papers,
       -- Demoted URLs are appended after any surviving reference links, and
       -- de-duplicated in case the same URL was already listed.
       source_links = (
         SELECT COALESCE(jsonb_agg(u ORDER BY n), '[]'::jsonb)
           FROM (
             SELECT u, min(n) AS n
               FROM (
                 SELECT value AS u, ord AS n
                   FROM jsonb_array_elements_text(COALESCE(r.source_links, '[]'::jsonb)) WITH ORDINALITY AS t(value, ord)
                 UNION ALL
                 SELECT d, 1000 + i
                   FROM unnest(rebuilt.demoted) WITH ORDINALITY AS z(d, i)
               ) merged
              GROUP BY u
           ) deduped
       ),
       -- Anything this script touched needs a human eye: the remaining link
       -- may still be attached to the wrong title.
       needs_review = TRUE
  FROM rebuilt
 WHERE r.id = rebuilt.id
   AND rebuilt.touched > 0;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ---------------------------------------------
SELECT 'papers now' AS check,
       count(*)                                        AS total,
       count(*) FILTER (WHERE p->>'url' IS NOT NULL)   AS linked,
       count(*) FILTER (WHERE p->>'url' IS NULL)       AS unlinked
  FROM public.researchers r
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers, '[]'::jsonb)) p;

SELECT 'no bare-domain links remain' AS check, count(*) AS should_be_zero
  FROM public.researchers r
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers, '[]'::jsonb)) p
 WHERE (p->>'url') ~ '^https?://[^/]+/?$';

SELECT 'no profile entries remain' AS check, count(*) AS should_be_zero
  FROM public.researchers r
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers, '[]'::jsonb)) p
 WHERE btrim(p->>'title') ~* '^all\s+(research|publications?|papers?|work)$';

SELECT 'reference links restored' AS check, r.name, jsonb_array_length(r.source_links) AS links
  FROM public.researchers r
 WHERE jsonb_array_length(COALESCE(r.source_links, '[]'::jsonb)) > 0
 ORDER BY r.name;

SELECT 'flagged for review' AS check, count(*) FROM public.researchers WHERE needs_review;

-- Everything still linked, so you can eyeball the survivors.
SELECT 'surviving links' AS check, r.name, left(p->>'title', 60) AS title, p->>'url' AS url
  FROM public.researchers r
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.notable_papers, '[]'::jsonb)) p
 WHERE p->>'url' IS NOT NULL
 ORDER BY r.name;
