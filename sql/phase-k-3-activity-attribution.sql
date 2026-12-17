-- Phase K.3 — attribution and activity feeds.
--
-- PROPOSED. Not applied. Review before running.
--
-- Every contribution is already attributed: submissions.submitted_by,
-- comments.author_id and interest_votes.member_id all point at a profile.
-- What is missing is anywhere to SEE it. This adds two read surfaces and
-- no new write path, because a separate activity_events table would mean
-- every action writes twice and the two copies can disagree. Derived views
-- cannot drift from the thing they describe.
--
-- At present scale (4 submissions, 0 comments, 1 vote) a UNION ALL view is
-- free. If the feed ever gets slow the fix is a materialised view, not a
-- duplicated write path.

-- Every column in a UNION branch is cast explicitly. comments.subject_type
-- and interest_votes.subject_type are the enum subject_kind, not text, and
-- Postgres will not match an enum against the text in the first branch:
--   ERROR: UNION types text and subject_kind cannot be matched
-- The NULL placeholders are typed for the same reason -- an untyped NULL
-- takes its type from the first branch, which works until someone reorders
-- the branches.
--
-- ---------------------------------------------------------------------
-- How a contributor is named in public
-- ---------------------------------------------------------------------
-- profiles.is_pseudonymous already exists for exactly this. Email is never
-- a display name and never appears in either view: the brief requires that
-- contributor email stays out of public surfaces, and a public activity
-- feed is the easiest place in the whole application to leak one.
CREATE OR REPLACE FUNCTION public.public_display_name(p_profile_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
           NULLIF(p.display_name, ''),
           CASE WHEN p.is_pseudonymous THEN 'Anonymous contributor'
                ELSE NULLIF(p.full_name, '') END,
           'Contributor')
    FROM public.profiles p
   WHERE p.id = p_profile_id;
$function$;

-- ---------------------------------------------------------------------
-- Public feed — for the homepage
-- ---------------------------------------------------------------------
-- Only APPROVED submissions and VISIBLE comments appear. This is the part
-- worth being careful about: a feed built naively over submissions would
-- publish pending ones, which means unmoderated content on the homepage
-- and a public record of who submitted what before anyone reviewed it.
-- A denied submission must never appear anywhere public either.
CREATE OR REPLACE VIEW public.activity_public AS
  SELECT
    'submission_approved'::text                       AS kind,
    s.id::text                                        AS ref_id,
    s.submitted_by                                    AS actor_id,
    public.public_display_name(s.submitted_by)        AS actor_name,
    s.name                                            AS title,
    s.submission_type::text                           AS subtype,
    COALESCE(s.reviewed_at, s.updated_at)             AS occurred_at,
    -- The SLUG, not the id. /entity/:slug and /researcher/:slug are what
    -- the routes take; published_entity_id is an id, so linking to it
    -- produced a URL that resolves to nothing.
    COALESCE(e.slug, r.slug)                          AS target_id
  FROM public.submissions s
  LEFT JOIN public.entities    e ON e.id = s.published_entity_id
  LEFT JOIN public.researchers r ON r.id = s.published_researcher_id
  WHERE s.status = 'approved'
    AND s.submitted_by IS NOT NULL

  UNION ALL

  SELECT
    'comment'::text,
    c.id::text,
    c.author_id,
    public.public_display_name(c.author_id),
    NULL::text,
    c.subject_type::text,
    c.created_at,
    c.subject_id::text
  FROM public.comments c
  WHERE c.state = 'visible'
    AND c.author_id IS NOT NULL;

COMMENT ON VIEW public.activity_public IS
  'Homepage activity. Approved submissions and visible comments only: pending and denied submissions must never reach a public surface, and no email is exposed.';

GRANT SELECT ON public.activity_public TO anon, authenticated;

-- ---------------------------------------------------------------------
-- Private feed — for a contributor's own profile page
-- ---------------------------------------------------------------------
-- security_invoker so the caller's own RLS decides what they can see,
-- rather than this view deciding on their behalf. With the SELECT policy
-- from phase-k-1 in place, a contributor sees their own rows at every
-- status and an admin sees all of them. Nobody sees anybody else's.
CREATE OR REPLACE VIEW public.activity_mine
WITH (security_invoker = true) AS
  SELECT
    'submission'::text        AS kind,
    s.id::text                AS ref_id,
    s.submitted_by            AS actor_id,
    s.name                    AS title,
    s.submission_type::text   AS subtype,
    s.status::text            AS status,
    s.created_at              AS occurred_at,
    s.reviewed_at             AS reviewed_at,
    COALESCE(s.published_entity_id,
             s.published_researcher_id::text) AS target_id
  FROM public.submissions s

  UNION ALL

  SELECT
    'comment'::text, c.id::text, c.author_id, NULL::text, c.subject_type::text,
    c.state::text, c.created_at, c.moderated_at, c.subject_id::text
  FROM public.comments c

  UNION ALL

  SELECT
    'interest_vote'::text, v.subject_id::text, v.member_id, NULL::text, v.subject_type::text,
    NULL::text, v.created_at, NULL::timestamptz, v.subject_id::text
  FROM public.interest_votes v;

COMMENT ON VIEW public.activity_mine IS
  'A contributor''s own activity across submissions, comments and interest votes. security_invoker: the caller''s RLS does the filtering, so this view cannot over-share.';

GRANT SELECT ON public.activity_mine TO authenticated;
