-- Phase M.6 — let a person work the review queue.
--
-- 147 publications are quarantined pending review and the only way to
-- reach them is a SQL client. The brief asks for administrative review and
-- reversal; a queue nobody can open is neither. The 44 Bitcoin-originated
-- protocol papers in there are the most likely to be wrongly held, and
-- they will stay held until somebody can read them.
--
-- The browser cannot touch research_staging: no grants, and it should stay
-- that way — the audit table carries evidence passages and reviewer
-- identities. So two security-definer functions in public, both gated on
-- is_admin().

-- ---------------------------------------------------------------------
-- Reading the queue
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.relevance_review_queue(
  p_status text DEFAULT 'needs_review',
  p_limit  integer DEFAULT 100
)
RETURNS TABLE(
  openalex_id      text,
  work_id          uuid,
  slug             text,
  title            text,
  doi              text,
  publication_year integer,
  cited_by_count   integer,
  visibility       text,
  proposed_status  text,
  reviewed_status  text,
  category         text,
  qualifying_topic text,
  evidence_source  text,
  evidence_passage text,
  reason           text,
  confidence       numeric,
  readable_at      text,
  prior_scope_kind     text,
  prior_scope_evidence text,
  credited_researchers bigint,
  reviewed_by      text,
  reviewed_at      timestamptz,
  review_note      text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'research_staging'
AS $function$
  SELECT a.openalex_id, a.work_id, w.slug, ow.title, ow.doi, ow.publication_year,
         ow.cited_by_count, w.visibility,
         a.proposed_status, a.reviewed_status, a.category, a.qualifying_topic,
         a.evidence_source, a.evidence_passage, a.reason, a.confidence,
         COALESCE(e.pdf_url, e.landing_page_url),
         a.prior_scope_kind, a.prior_scope_evidence,
         (SELECT count(*) FROM public.work_authors wa WHERE wa.work_id = a.work_id),
         a.reviewed_by, a.reviewed_at, a.review_note
    FROM research_staging.relevance_audit a
    JOIN research_staging.openalex_works ow ON ow.openalex_id = a.openalex_id
    LEFT JOIN research_staging.work_evidence e ON e.openalex_id = a.openalex_id
    LEFT JOIN public.works w ON w.id = a.work_id
   WHERE public.is_admin()
     AND a.work_id IS NOT NULL
     AND COALESCE(a.reviewed_status, a.proposed_status) = p_status
   /* Most-cited first. If reviewer attention is finite — and it is, at 147
      papers — it should be spent where a wrong call costs the most. */
   ORDER BY ow.cited_by_count DESC NULLS LAST, ow.title
   LIMIT LEAST(COALESCE(p_limit, 100), 500);
$function$;

GRANT EXECUTE ON FUNCTION public.relevance_review_queue(text, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.relevance_review_counts()
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'research_staging'
AS $function$
  SELECT CASE WHEN public.is_admin() THEN
    COALESCE(jsonb_object_agg(s, n), '{}'::jsonb) ELSE '{}'::jsonb END
    FROM (
      SELECT COALESCE(reviewed_status, proposed_status) AS s, count(*) AS n
        FROM research_staging.relevance_audit
       WHERE work_id IS NOT NULL
       GROUP BY 1
    ) t;
$function$;

GRANT EXECUTE ON FUNCTION public.relevance_review_counts() TO authenticated;

-- ---------------------------------------------------------------------
-- Recording a decision
-- ---------------------------------------------------------------------
-- Writes the verdict AND applies it, in one transaction. The alternative
-- was to write reviewed_status and leave visibility to the next run of
-- phase-m-4, which would mean a reviewer presses a button and nothing
-- happens — and then presses it again.
CREATE OR REPLACE FUNCTION public.set_relevance_verdict(
  p_openalex_id text,
  p_status      text,
  p_note        text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'research_staging'
AS $function$
DECLARE
  v_work   uuid;
  v_vis    text;
  v_title  text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an administrator may change a relevance verdict';
  END IF;

  IF p_status NOT IN ('verified_bitcoin','verified_stablecoin','qualified_adjacent',
                      'needs_review','out_of_scope','duplicate') THEN
    RAISE EXCEPTION '% is not a relevance status', p_status;
  END IF;

  SELECT a.work_id, ow.title INTO v_work, v_title
    FROM research_staging.relevance_audit a
    JOIN research_staging.openalex_works ow ON ow.openalex_id = a.openalex_id
   WHERE a.openalex_id = p_openalex_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No audit record for %', p_openalex_id;
  END IF;

  /* A human decision, recorded as one. reviewed_by is the reviewer's id
     rather than a name because names change and ids do not; the page
     resolves it for display. */
  UPDATE research_staging.relevance_audit
     SET reviewed_status = p_status,
         reviewed_by     = COALESCE(auth.uid()::text, 'service_role'),
         reviewed_at     = now(),
         review_note     = NULLIF(btrim(COALESCE(p_note, '')), ''),
         applied_at      = now()
   WHERE openalex_id = p_openalex_id;

  v_vis := CASE
             WHEN p_status IN ('verified_bitcoin','verified_stablecoin','qualified_adjacent')
               THEN 'public'
             ELSE 'quarantined'
           END;

  IF v_work IS NOT NULL THEN
    UPDATE public.works
       SET visibility = v_vis, updated_at = now()
     WHERE id = v_work AND visibility <> v_vis;
  END IF;

  RETURN jsonb_build_object(
    'ok', true, 'openalex_id', p_openalex_id, 'title', v_title,
    'status', p_status, 'visibility', v_vis);
END; $function$;

REVOKE ALL ON FUNCTION public.set_relevance_verdict(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_relevance_verdict(text, text, text) TO authenticated;

SELECT COALESCE(jsonb_object_agg(s, n), '{}'::jsonb) AS queue
  FROM (SELECT COALESCE(reviewed_status, proposed_status) AS s, count(*) AS n
          FROM research_staging.relevance_audit WHERE work_id IS NOT NULL GROUP BY 1) t;
