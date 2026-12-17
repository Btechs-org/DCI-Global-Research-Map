-- Phase K.12 — publishing a work submission. Applied.
--
-- publish_submission() branches `IF submission_type = 'entity' ... ELSE`,
-- where the ELSE is the researcher path. A work submission reaching it
-- would have been published as a PERSON: a paper turned into a researcher
-- row, quietly, with no error. That was waiting to happen the moment
-- anyone submitted a publication.
--
-- Two changes, in order of risk.
--
-- 1. A separate publish_work_submission(). Not a third branch inside
--    publish_submission, because adding one means replacing that whole
--    150-line function, and a transcription slip would break entity and
--    researcher publishing — which works today. A new function cannot.
--
-- 2. A guard in publish_submission so a work sent there is refused rather
--    than mis-published. That edit was applied by reading the function's
--    own source with pg_get_functiondef(), inserting the guard above a
--    verified anchor, and EXECUTEing the result, so the rest of the body
--    is the original text rather than anything retyped. The anchor is
--    checked first and the whole thing aborts if it is missing.
--
--    DO $do$
--    DECLARE src text; newsrc text; anchor text;
--    BEGIN
--      SELECT pg_get_functiondef(p.oid) INTO src FROM pg_proc p
--        JOIN pg_namespace n ON n.oid = p.pronamespace
--       WHERE n.nspname = 'public' AND p.proname = 'publish_submission';
--      IF position('publish_work_submission' in src) > 0 THEN RETURN; END IF;
--      anchor := '  IF s.submission_type = ''entity'' THEN';
--      IF position(anchor in src) = 0 THEN
--        RAISE EXCEPTION 'anchor not found; refusing to edit blind';
--      END IF;
--      newsrc := replace(src, anchor, '<guard>' || anchor);
--      EXECUTE newsrc;
--    END $do$;
--
-- Verified afterwards that the entity, researcher and affiliations
-- branches all survived.

CREATE OR REPLACE FUNCTION public.publish_work_submission(p_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  s            public.submissions;
  v_work_id    UUID;
  v_slug       TEXT;
  v_doi        TEXT;
  v_authors    UUID[];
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

  -- Refusing rather than publishing anyway. work_authors.researcher_id is
  -- NOT NULL, so an unresolved name cannot be stored — publishing would
  -- drop that author silently and the paper would appear miscredited with
  -- nobody any the wiser.
  IF COALESCE(array_length(v_unresolved,1),0) > 0 AND NOT (p_payload ? 'work_author_ids') THEN
    RAISE EXCEPTION 'This paper lists % author(s) who are not on the map yet. Match them to researchers, add them, or drop them, then publish.',
      array_length(v_unresolved,1);
  END IF;

  IF COALESCE(array_length(v_authors,1),0) = 0 THEN
    RAISE EXCEPTION 'A paper cannot be published with no authors credited.';
  END IF;

  -- works.doi is UNIQUE, and the same paper arrives written several ways:
  -- bare, as a doi.org link, in mixed case. Normalising first means a
  -- second submission of the same paper links to the existing row instead
  -- of failing on the unique index.
  v_doi := NULLIF(lower(btrim(regexp_replace(
             COALESCE(NULLIF(p_payload->>'work_doi',''), s.work_doi, ''),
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

    -- works has no slug trigger, unlike entities and researchers.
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

COMMENT ON FUNCTION public.publish_work_submission(uuid, jsonb) IS
  'Publishes an approved work submission into public.works and links work_authors. Separate from publish_submission because that function branches IF entity ELSE researcher, so a work passed to it would be published as a person. Refuses when author names are still unresolved, because publishing then would silently drop credited authors.';
