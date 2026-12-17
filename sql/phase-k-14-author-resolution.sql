-- Phase K.14 — let a reviewer turn a typed author name into a researcher.
--
-- Work submissions carry two author arrays. work_author_ids holds people
-- the contributor picked off the map; work_author_names holds the ones
-- they typed because nobody matched. work_authors.researcher_id is NOT
-- NULL, so a typed name cannot be published as-is — and
-- publish_work_submission() refuses while any name is unresolved.
--
-- Until now there was no way to resolve one, which meant a paper with any
-- off-map author could be approved but never published. This is the
-- missing half.
--
-- Why a function rather than a plain insert from the review screen:
--
--   * researchers.slug is NOT NULL with no default, and the convention is
--     public.unique_slug('researchers', name, id). A slug built in the
--     browser would drift from every other slug in the table.
--   * The same name gets typed on two different papers. Looking for an
--     existing researcher first stops the second reviewer creating a
--     duplicate person.
--
-- Admins already hold ALL on public.researchers ("Admin write
-- researchers"), so this grants no new reach — it makes the one correct
-- way to do it the easy way.

CREATE OR REPLACE FUNCTION public.create_researcher_for_authorship(
  p_name        text,
  p_affiliation text DEFAULT NULL,
  p_country     text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_name text := btrim(coalesce(p_name, ''));
  v_id   uuid;
  v_slug text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an administrator may add a researcher';
  END IF;

  IF char_length(v_name) < 2 THEN
    RAISE EXCEPTION 'A researcher needs a name';
  END IF;
  IF char_length(v_name) > 200 THEN
    RAISE EXCEPTION 'That name is too long to be a name';
  END IF;

  -- Reuse an existing person before inventing a second one. duplicate_of_id
  -- is excluded so a name already marked as a duplicate does not become the
  -- canonical match.
  SELECT id, slug INTO v_id, v_slug
    FROM public.researchers
   WHERE lower(name) = lower(v_name)
     AND duplicate_of_id IS NULL
   ORDER BY created_at
   LIMIT 1;

  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true, 'created', false, 'id', v_id, 'slug', v_slug, 'name', v_name);
  END IF;

  -- The slug is computed before the insert because the column is NOT NULL.
  -- unique_slug() ignores the row whose id it is given, so passing the id
  -- this row is about to get is safe.
  v_id := gen_random_uuid();

  INSERT INTO public.researchers (id, name, slug, current_affiliation, country, needs_review)
  VALUES (
    v_id,
    v_name,
    public.unique_slug('researchers', v_name, v_id::text),
    NULLIF(btrim(coalesce(p_affiliation, '')), ''),
    NULLIF(btrim(coalesce(p_country, '')), ''),
    -- A person created from an author line has a name and nothing else:
    -- no country, no coordinates, so no pin. needs_review is what the
    -- Researchers tab counts and badges, so this puts them in front of an
    -- admin instead of leaving them invisible.
    true
  )
  RETURNING slug INTO v_slug;

  RETURN jsonb_build_object(
    'ok', true, 'created', true, 'id', v_id, 'slug', v_slug, 'name', v_name);
END; $function$;

COMMENT ON FUNCTION public.create_researcher_for_authorship(text, text, text) IS
  'Resolve a typed author name on a work submission into a researchers row. Returns the existing person when the name already matches one, otherwise creates a minimal record flagged needs_review. Admin only.';

REVOKE ALL ON FUNCTION public.create_researcher_for_authorship(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_researcher_for_authorship(text, text, text) TO authenticated;

-- ---------------------------------------------------------------------
-- Let a reviewer clear a wrong DOI
-- ---------------------------------------------------------------------
-- publish_work_submission() reads every field as "payload value, else the
-- submitted value", which is right for a title or a venue: an empty box
-- means "unchanged". For the DOI it is wrong, and quietly so.
--
-- The DOI is the paper's identity. The function looks for an existing
-- works row with the same DOI and, on a hit, attaches the authors to THAT
-- row instead of inserting a new one. So a contributor who pastes a DOI
-- belonging to a different paper does not merely add a bad field — the
-- submission is absorbed into an unrelated work, crediting its authors
-- with somebody else's paper.
--
-- A reviewer who spots that clears the box. Under the old reading, the
-- cleared box fell back to the submitted DOI and the merge happened
-- anyway, with no way to say "this paper has no DOI".
--
-- The fix distinguishes a key that is absent from a key that is present
-- and empty. The review screen always sends work_doi, so empty now means
-- cleared. Anything that omits the key keeps the old behaviour.
--
-- Everything else in this function is the existing definition, unchanged.
CREATE OR REPLACE FUNCTION public.publish_work_submission(p_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s         public.submissions;
  v_work_id UUID;
  v_slug    TEXT;
  v_doi     TEXT;
  v_authors UUID[];
  v_unresolved TEXT[];
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'Only the owner can publish to the map';
  END IF;

  SELECT * INTO s FROM public.submissions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Submission not found'; END IF;
  IF s.submission_type <> 'work' THEN
    RAISE EXCEPTION 'Submission % is a %, not a publication', p_id, s.submission_type;
  END IF;
  IF s.status NOT IN ('pending','recommended') THEN
    RAISE EXCEPTION 'Submission is already %', s.status;
  END IF;

  v_authors := CASE WHEN p_payload ? 'work_author_ids'
    THEN COALESCE((SELECT array_agg(x::uuid) FROM jsonb_array_elements_text(p_payload->'work_author_ids') x), '{}')
    ELSE s.work_author_ids END;
  v_unresolved := s.work_author_names;

  IF COALESCE(array_length(v_unresolved,1),0) > 0 AND NOT (p_payload ? 'work_author_ids') THEN
    RAISE EXCEPTION 'This paper lists % author(s) who are not on the map yet. Match them to researchers, add them, or drop them, then publish.',
      array_length(v_unresolved,1);
  END IF;

  IF COALESCE(array_length(v_authors,1),0) = 0 THEN
    RAISE EXCEPTION 'A paper cannot be published with no authors credited.';
  END IF;

  -- CHANGED: an explicit empty work_doi now means "no DOI", not "keep the
  -- submitted one". See the note above.
  v_doi := NULLIF(lower(btrim(regexp_replace(
             CASE WHEN p_payload ? 'work_doi'
                  THEN COALESCE(p_payload->>'work_doi', '')
                  ELSE COALESCE(s.work_doi, '') END,
             '^\s*https?://(dx\.)?doi\.org/', '', 'i'))), '');

  IF v_doi IS NOT NULL THEN
    SELECT id, slug INTO v_work_id, v_slug FROM public.works WHERE lower(doi) = v_doi;
  END IF;

  IF v_work_id IS NULL THEN
    INSERT INTO public.works (title, url, doi, venue, published_on, review_status)
    VALUES (
      COALESCE(NULLIF(p_payload->>'name',''), s.name),
      NULLIF(COALESCE(NULLIF(p_payload->>'work_url',''), s.work_url), ''),
      v_doi,
      COALESCE(NULLIF(p_payload->>'work_venue',''), s.work_venue),
      COALESCE(NULLIF(p_payload->>'work_published_on','')::date, s.work_published_on),
      COALESCE(NULLIF(p_payload->>'review_status',''), 'unknown')
    ) RETURNING id INTO v_work_id;

    UPDATE public.works
       SET slug = public.unique_slug('works', title, v_work_id::text)
     WHERE id = v_work_id
     RETURNING slug INTO v_slug;
  END IF;

  INSERT INTO public.work_authors (work_id, researcher_id, author_order)
    SELECT v_work_id, x, ord
      FROM unnest(v_authors) WITH ORDINALITY AS t(x, ord)
  ON CONFLICT DO NOTHING;

  UPDATE public.submissions
     SET status='approved', reviewed_by=auth.uid(), reviewed_at=NOW(),
         published_work_id=v_work_id, review_note=NULLIF(p_payload->>'review_note','')
   WHERE id = p_id;

  RETURN jsonb_build_object('ok', true, 'type', 'work', 'id', v_work_id, 'slug', v_slug);
END; $function$;
