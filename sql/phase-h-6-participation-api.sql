-- ===================================================================
-- PHASE H.6 — The read API the participation UI needs.
--
-- Requires H.2 and H.5.
--
-- Votes need nothing here: the client reads counts from interest_counts
-- (granted to anon) and its own votes straight from interest_votes, which
-- RLS already scopes to the signed-in member. Inserting and deleting a vote
-- is likewise a plain table call under RLS.
--
-- These three functions exist because the client CANNOT get them safely on
-- its own:
--
--   list_comments   joining an author's display name needs profiles, and a
--                   member may only read its own profile row. Reading it
--                   here, as definer, exposes the display name and nothing
--                   else — never an email, a role, or an account status.
--   *_works         works have to be counted against rebuttals and votes,
--                   which is three joins the browser should not be doing
--                   once the dataset is bigger than a demo.
--   work_rebuttals  a rebuttal may point at an external URL or at another
--                   work on the map; resolving that fork belongs in one
--                   place, not in every component that renders one.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. Comments, with an author name ---------------------------
CREATE OR REPLACE FUNCTION public.list_comments(
  p_subject_type TEXT,
  p_subject_id   TEXT
)
RETURNS TABLE (
  id            UUID,
  body          TEXT,
  relationship  TEXT,
  relationship_detail TEXT,
  created_at    TIMESTAMPTZ,
  author_name   TEXT,
  author_is_pseudonymous BOOLEAN,
  is_mine       BOOLEAN
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id,
         c.body,
         c.relationship::TEXT,
         c.relationship_detail,
         c.created_at,
         COALESCE(p.display_name, 'Member'),
         p.is_pseudonymous,
         (c.author_id = auth.uid())
    FROM public.comments c
    JOIN public.profiles p ON p.id = c.author_id
   WHERE c.subject_type = p_subject_type::public.subject_kind
     AND c.subject_id   = p_subject_id
     -- The world sees visible comments; an author also sees their own after
     -- moderation, so being hidden is never silent.
     AND (c.state = 'visible' OR c.author_id = auth.uid() OR public.is_admin())
   ORDER BY c.created_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.list_comments(TEXT, TEXT) TO anon, authenticated;

-- ---------- 2. Works for a researcher ----------------------------------
CREATE OR REPLACE FUNCTION public.researcher_works(p_researcher_id UUID)
RETURNS TABLE (
  work_id        UUID,
  title          TEXT,
  url            TEXT,
  review_status  TEXT,
  rebuttal_count INT,
  interest_count INT
) LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT w.id, w.title, w.url, w.review_status,
         (SELECT count(*)::INT FROM public.rebuttals rb
           WHERE rb.work_id = w.id AND rb.status = 'verified'),
         (SELECT COALESCE(ic.interest_count,0) FROM public.interest_counts ic
           WHERE ic.subject_type = 'work' AND ic.subject_id = w.id::TEXT)
    FROM public.works w
    JOIN public.work_authors wa ON wa.work_id = w.id
   WHERE wa.researcher_id = p_researcher_id
   ORDER BY wa.author_order NULLS LAST, w.title;
$$;

GRANT EXECUTE ON FUNCTION public.researcher_works(UUID) TO anon, authenticated;

-- ---------- 3. Works for an institution --------------------------------
-- Institutions deliberately have no works of their own: an institution's
-- output is the output of the people affiliated with it, and a separate
-- field would immediately start disagreeing with the researchers listed on
-- the same page.
CREATE OR REPLACE FUNCTION public.entity_works(p_entity_id TEXT)
RETURNS TABLE (
  work_id        UUID,
  title          TEXT,
  url            TEXT,
  review_status  TEXT,
  author_name    TEXT,
  author_slug    TEXT,
  rebuttal_count INT,
  interest_count INT
) LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT DISTINCT ON (w.id)
         w.id, w.title, w.url, w.review_status,
         r.name, r.slug,
         (SELECT count(*)::INT FROM public.rebuttals rb
           WHERE rb.work_id = w.id AND rb.status = 'verified'),
         (SELECT COALESCE(ic.interest_count,0) FROM public.interest_counts ic
           WHERE ic.subject_type = 'work' AND ic.subject_id = w.id::TEXT)
    FROM public.works w
    JOIN public.work_authors wa ON wa.work_id = w.id
    JOIN public.researchers r   ON r.id = wa.researcher_id
    JOIN public.affiliations a  ON a.researcher_id = r.id AND a.entity_id = p_entity_id
   ORDER BY w.id, wa.author_order NULLS LAST;
$$;

GRANT EXECUTE ON FUNCTION public.entity_works(TEXT) TO anon, authenticated;

-- ---------- 4. Rebuttals on a work -------------------------------------
-- Only verified ones are returned to the public. The submitter sees their
-- own pending row so that submitting does not feel like shouting into a void.
CREATE OR REPLACE FUNCTION public.work_rebuttals(p_work_id UUID)
RETURNS TABLE (
  id             UUID,
  response_title TEXT,
  response_url   TEXT,
  response_venue TEXT,
  response_kind  TEXT,
  published_on   DATE,
  status         TEXT,
  on_map_work_id UUID,
  is_mine        BOOLEAN
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT rb.id,
         -- An on-map response carries the mapped work's own title and link,
         -- so the two paths render identically downstream.
         COALESCE(w2.title, rb.response_title),
         COALESCE(w2.url,   rb.response_url),
         rb.response_venue,
         rb.response_kind,
         rb.published_on,
         rb.status,
         rb.response_work_id,
         (rb.submitted_by = auth.uid())
    FROM public.rebuttals rb
    LEFT JOIN public.works w2 ON w2.id = rb.response_work_id
   WHERE rb.work_id = p_work_id
     AND (rb.status = 'verified' OR rb.submitted_by = auth.uid() OR public.is_admin())
   ORDER BY rb.created_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.work_rebuttals(UUID) TO anon, authenticated;

-- ---------- 5. Search works, for picking an on-map response ------------
CREATE OR REPLACE FUNCTION public.search_works(p_query TEXT, p_limit INT DEFAULT 10)
RETURNS TABLE (work_id UUID, title TEXT, url TEXT) LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  SELECT w.id, w.title, w.url
    FROM public.works w
   WHERE p_query IS NOT NULL AND btrim(p_query) <> ''
     AND w.title ILIKE '%' || btrim(p_query) || '%'
   ORDER BY similarity(w.title, btrim(p_query)) DESC, w.title
   LIMIT LEAST(COALESCE(p_limit,10), 25);
$$;

GRANT EXECUTE ON FUNCTION public.search_works(TEXT, INT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'functions created' AS check, proname
  FROM pg_proc
 WHERE proname IN ('list_comments','researcher_works','entity_works','work_rebuttals','search_works')
 ORDER BY proname;

SELECT 'list_comments leaks no email' AS check,
       NOT EXISTS (
         SELECT 1 FROM pg_proc
          WHERE proname = 'list_comments' AND prosrc ILIKE '%email%'
       ) AS should_be_true;

SELECT 'a researcher with works' AS check, r.name, count(*) AS works
  FROM public.researchers r
  JOIN public.work_authors wa ON wa.researcher_id = r.id
 GROUP BY r.id, r.name ORDER BY count(*) DESC LIMIT 5;
