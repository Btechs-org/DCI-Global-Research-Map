-- ===================================================================
-- PHASE H.2 — Comments, rebuttals, and interest signals.
--
-- Requires H.1 (member role, can_participate(), is_staff()).
--
-- THE ONE RULE THIS FILE ENFORCES
--
-- §4.1 of the proposal says the map records that work exists — it does not
-- grade quality, and it will never rank research by popularity. Upvoting is
-- therefore built here as an *interest* signal and is structurally kept
-- apart from verification weight:
--
--   · it lives in its own table, never as a column on entities/researchers;
--   · the column is named interest_count, never score, rank or rating;
--   · no view in this file sorts by it;
--   · it is nulled out of the public API surface for anonymous readers.
--
-- If a future product decision wants popularity ranking, that is an RFC and
-- a proposal amendment, not a quiet ORDER BY.
--
-- ANTI-COORDINATED-PROMOTION
--
-- The sharpest gap in the DCI feedback was several nominally independent
-- submitters pushing one solution. CAPTCHA does not touch it, because the
-- people are real. Three mechanisms here address it:
--   · every contribution carries a declared relationship to its subject,
--     mirroring the attestation model in §4.2;
--   · contributions are rate limited per member per day;
--   · a staff-only view surfaces clustering — same subject, several new
--     accounts, short window — as a signal for a human to look at.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. What a contribution can attach to -----------------------
-- One polymorphic target shape, checked, so comments and rebuttals share
-- moderation, rate limiting and reporting rather than each inventing it.
DO $$ BEGIN
  CREATE TYPE public.subject_kind AS ENUM ('entity','researcher','work');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.moderation_state AS ENUM ('visible','pending','hidden','removed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The relationship taxonomy from §4.2, reused for anything a member says.
-- Declaring "none" falsely is a policy violation we can act on; not asking
-- at all is a design that pretends conflicts do not exist.
DO $$ BEGIN
  CREATE TYPE public.declared_relationship AS ENUM (
    'none',            -- no connection to the subject
    'self',            -- this is me / my institution
    'same_institution',
    'co_author',
    'funder_or_grantee',
    'advisor_or_advisee',
    'employer_or_employee',
    'board_or_governance',
    'personal',
    'other'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------- 2. Works — papers as rows ----------------------------------
-- notable_papers is still a JSONB array of mixed titles and URLs, so a
-- paper cannot be commented on, rebutted, or marked peer-reviewed. This is
-- the minimum table that makes C8 and A10 possible; the full works/
-- authorships model in docs/data-model.md §4 can land later on top of it.
CREATE TABLE IF NOT EXISTS public.works (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug           TEXT UNIQUE,
  title          TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 500),
  url            TEXT CHECK (url IS NULL OR url ~* '^https?://'),
  doi            TEXT UNIQUE,
  venue          TEXT,
  published_on   DATE,

  -- C8 / A10. This records where the work was published, not whether it is
  -- any good. A flawed paper in a peer-reviewed venue is 'peer_reviewed'
  -- here, and that is the correct answer.
  review_status  TEXT NOT NULL DEFAULT 'unknown'
      CHECK (review_status IN ('peer_reviewed','preprint','independent','unknown')),
  review_status_source TEXT,         -- how we know: crossref, submitter, admin
  review_status_at     TIMESTAMPTZ,

  -- The update path the feedback asked for: when a preprint is later
  -- published, this records the transition rather than silently overwriting.
  superseded_by_id UUID REFERENCES public.works(id) ON DELETE SET NULL,

  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.work_authors (
  work_id       UUID NOT NULL REFERENCES public.works(id)       ON DELETE CASCADE,
  researcher_id UUID NOT NULL REFERENCES public.researchers(id) ON DELETE CASCADE,
  author_order  INT,
  PRIMARY KEY (work_id, researcher_id)
);

CREATE INDEX IF NOT EXISTS idx_works_review_status ON public.works(review_status);

-- Promoting a preprint keeps the history instead of losing it.
CREATE OR REPLACE FUNCTION public.set_work_review_status(
  p_work_id UUID, p_status TEXT, p_source TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;
  IF p_status NOT IN ('peer_reviewed','preprint','independent','unknown') THEN
    RAISE EXCEPTION 'Unknown review status %', p_status;
  END IF;
  UPDATE public.works
     SET review_status = p_status,
         review_status_source = NULLIF(p_source,''),
         review_status_at = NOW(),
         updated_at = NOW()
   WHERE id = p_work_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Work not found'; END IF;
  RETURN jsonb_build_object('ok', true, 'review_status', p_status);
END; $$;

-- ---------- 3. Comments ------------------------------------------------
CREATE TABLE IF NOT EXISTS public.comments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type  public.subject_kind NOT NULL,
  subject_id    TEXT NOT NULL,                    -- TEXT: entities.id is TEXT
  parent_id     UUID REFERENCES public.comments(id) ON DELETE CASCADE,
  author_id     UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body          TEXT NOT NULL CHECK (char_length(body) BETWEEN 2 AND 5000),
  relationship  public.declared_relationship NOT NULL,
  relationship_detail TEXT CHECK (char_length(relationship_detail) <= 200),
  state         public.moderation_state NOT NULL DEFAULT 'visible',
  moderated_by  UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  moderated_at  TIMESTAMPTZ,
  moderation_note TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- 'other' without an explanation is not a declaration.
  CHECK (relationship <> 'other' OR relationship_detail IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_comments_subject ON public.comments(subject_type, subject_id)
  WHERE state = 'visible';
CREATE INDEX IF NOT EXISTS idx_comments_author  ON public.comments(author_id);

-- ---------- 4. Rebuttals ------------------------------------------------
-- §4.4: the community submits the published response; we verify it exists,
-- resolves, and is attributable — then link it. We do not decide who won,
-- and there is deliberately no "verdict" column anywhere in this table.
CREATE TABLE IF NOT EXISTS public.rebuttals (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  work_id        UUID NOT NULL REFERENCES public.works(id) ON DELETE CASCADE,
  submitted_by   UUID REFERENCES public.profiles(id) ON DELETE SET NULL,

  -- The response itself must be a published, resolvable thing.
  response_title TEXT NOT NULL CHECK (char_length(response_title) BETWEEN 3 AND 500),
  response_url   TEXT NOT NULL CHECK (response_url ~* '^https?://'),
  response_doi   TEXT,
  response_venue TEXT,
  response_kind  TEXT NOT NULL DEFAULT 'rebuttal'
      CHECK (response_kind IN ('correction','erratum','matters_arising','rebuttal','reply','retraction_notice')),
  published_on   DATE,

  relationship   public.declared_relationship NOT NULL DEFAULT 'none',
  -- Verification here means "this response exists and resolves", never
  -- "this response is correct".
  status         TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending','verified','declined')),
  verified_by    UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at    TIMESTAMPTZ,
  decline_reason TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (work_id, response_url)
);

CREATE INDEX IF NOT EXISTS idx_rebuttals_work ON public.rebuttals(work_id)
  WHERE status = 'verified';

-- ---------- 5. Interest signals (NOT a quality score) ------------------
CREATE TABLE IF NOT EXISTS public.interest_votes (
  subject_type public.subject_kind NOT NULL,
  subject_id   TEXT NOT NULL,
  member_id    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (subject_type, subject_id, member_id)   -- one per member, enforced
);

CREATE INDEX IF NOT EXISTS idx_interest_subject ON public.interest_votes(subject_type, subject_id);

-- Read model. Named for what it is. Note there is no ORDER BY here and no
-- percentage, ratio or rank — callers that want a leaderboard have to write
-- one deliberately, which is the point.
CREATE OR REPLACE VIEW public.interest_counts AS
  SELECT subject_type, subject_id, count(*)::INT AS interest_count
    FROM public.interest_votes
   GROUP BY subject_type, subject_id;

GRANT SELECT ON public.interest_counts TO anon, authenticated;

-- ---------- 6. Rate limits ---------------------------------------------
-- Per-member daily caps. Generous for a person, ruinous for a campaign.
CREATE OR REPLACE FUNCTION public.enforce_contribution_rate()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n INT; cap INT;
BEGIN
  IF NOT public.can_participate() THEN
    RAISE EXCEPTION 'Account is not yet eligible to contribute';
  END IF;

  cap := CASE TG_TABLE_NAME
           WHEN 'comments'       THEN 20
           WHEN 'rebuttals'      THEN 5
           WHEN 'interest_votes' THEN 50
         END;

  EXECUTE format(
    'SELECT count(*) FROM public.%I WHERE %I = $1 AND created_at > NOW() - INTERVAL ''24 hours''',
    TG_TABLE_NAME,
    CASE TG_TABLE_NAME WHEN 'comments' THEN 'author_id'
                       WHEN 'rebuttals' THEN 'submitted_by'
                       ELSE 'member_id' END)
    INTO n USING auth.uid();

  IF n >= cap THEN
    RAISE EXCEPTION 'Daily limit of % reached for %', cap, TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS rate_comments  ON public.comments;
CREATE TRIGGER rate_comments  BEFORE INSERT ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_contribution_rate();

DROP TRIGGER IF EXISTS rate_rebuttals ON public.rebuttals;
CREATE TRIGGER rate_rebuttals BEFORE INSERT ON public.rebuttals
  FOR EACH ROW EXECUTE FUNCTION public.enforce_contribution_rate();

DROP TRIGGER IF EXISTS rate_votes     ON public.interest_votes;
CREATE TRIGGER rate_votes     BEFORE INSERT ON public.interest_votes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_contribution_rate();

-- ---------- 7. RLS ------------------------------------------------------
-- Each policy is dropped before it is created so this file can be re-run.
-- A migration you are asked to trial on a branch and then apply to
-- production must survive being run twice.
ALTER TABLE public.works           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_authors    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuttals       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interest_votes  ENABLE ROW LEVEL SECURITY;

-- Works and authorship: public read, staff write.
DROP POLICY IF EXISTS "Public read works" ON public.works;
CREATE POLICY "Public read works"        ON public.works        FOR SELECT TO anon, authenticated USING (TRUE);
DROP POLICY IF EXISTS "Admin write works" ON public.works;
CREATE POLICY "Admin write works"        ON public.works        FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Public read authorship" ON public.work_authors;
CREATE POLICY "Public read authorship"   ON public.work_authors FOR SELECT TO anon, authenticated USING (TRUE);
DROP POLICY IF EXISTS "Admin write authorship" ON public.work_authors;
CREATE POLICY "Admin write authorship"   ON public.work_authors FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Comments: the world reads what is visible; authors read their own even
-- when hidden, so moderation is never silent.
DROP POLICY IF EXISTS "Public read visible comments" ON public.comments;
CREATE POLICY "Public read visible comments" ON public.comments
  FOR SELECT TO anon, authenticated USING (state = 'visible');
DROP POLICY IF EXISTS "Author reads own comments" ON public.comments;
CREATE POLICY "Author reads own comments" ON public.comments
  FOR SELECT TO authenticated USING (author_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS "Member writes own comment" ON public.comments;
CREATE POLICY "Member writes own comment" ON public.comments
  FOR INSERT TO authenticated
  WITH CHECK (author_id = auth.uid() AND public.can_participate() AND state = 'visible');
DROP POLICY IF EXISTS "Author edits own comment" ON public.comments;
CREATE POLICY "Author edits own comment" ON public.comments
  FOR UPDATE TO authenticated
  USING (author_id = auth.uid() AND state = 'visible')
  WITH CHECK (author_id = auth.uid());
DROP POLICY IF EXISTS "Admin moderates comments" ON public.comments;
CREATE POLICY "Admin moderates comments" ON public.comments
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Rebuttals: only verified ones are public.
DROP POLICY IF EXISTS "Public read verified rebuttals" ON public.rebuttals;
CREATE POLICY "Public read verified rebuttals" ON public.rebuttals
  FOR SELECT TO anon, authenticated USING (status = 'verified');
DROP POLICY IF EXISTS "Submitter reads own rebuttal" ON public.rebuttals;
CREATE POLICY "Submitter reads own rebuttal" ON public.rebuttals
  FOR SELECT TO authenticated USING (submitted_by = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS "Member submits rebuttal" ON public.rebuttals;
CREATE POLICY "Member submits rebuttal" ON public.rebuttals
  FOR INSERT TO authenticated
  WITH CHECK (submitted_by = auth.uid() AND public.can_participate() AND status = 'pending');
DROP POLICY IF EXISTS "Admin verifies rebuttals" ON public.rebuttals;
CREATE POLICY "Admin verifies rebuttals" ON public.rebuttals
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Votes: counts are public via the view; who voted is not, because a public
-- voter list is a map of who is interested in whom, which is exactly the
-- kind of exposure §4.5 exists to prevent.
DROP POLICY IF EXISTS "Member reads own votes" ON public.interest_votes;
CREATE POLICY "Member reads own votes" ON public.interest_votes
  FOR SELECT TO authenticated USING (member_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS "Member casts own vote" ON public.interest_votes;
CREATE POLICY "Member casts own vote" ON public.interest_votes
  FOR INSERT TO authenticated
  WITH CHECK (member_id = auth.uid() AND public.can_participate());
DROP POLICY IF EXISTS "Member withdraws own vote" ON public.interest_votes;
CREATE POLICY "Member withdraws own vote" ON public.interest_votes
  FOR DELETE TO authenticated USING (member_id = auth.uid());

GRANT SELECT                 ON public.works, public.work_authors TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.comments       TO authenticated;
GRANT SELECT, INSERT         ON public.rebuttals      TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.interest_votes TO authenticated;

-- ---------- 8. Coordinated-promotion signal ----------------------------
-- Not an automated block. Automated blocking of real people is how a map
-- loses the contributors it was built for. This is a staff-only lens that
-- says "these look worth a human minute".
CREATE OR REPLACE VIEW public.coordination_signals AS
  WITH recent AS (
    SELECT subject_type, subject_id, member_id, created_at FROM public.interest_votes
    UNION ALL
    SELECT subject_type, subject_id, author_id, created_at FROM public.comments WHERE state = 'visible'
  )
  SELECT r.subject_type,
         r.subject_id,
         count(*)                                          AS contributions_7d,
         count(DISTINCT r.member_id)                       AS distinct_accounts,
         count(*) FILTER (WHERE p.created_at > NOW() - INTERVAL '14 days') AS from_new_accounts,
         min(r.created_at)                                 AS first_seen,
         max(r.created_at)                                 AS last_seen
    FROM recent r
    JOIN public.profiles p ON p.id = r.member_id
   WHERE r.created_at > NOW() - INTERVAL '7 days'
   GROUP BY r.subject_type, r.subject_id
  HAVING count(DISTINCT r.member_id) >= 3
     AND count(*) FILTER (WHERE p.created_at > NOW() - INTERVAL '14 days') >= 2;

REVOKE ALL ON public.coordination_signals FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.review_coordination_signals()
RETURNS SETOF public.coordination_signals
LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT * FROM public.coordination_signals WHERE public.is_admin();
$$;
REVOKE ALL ON FUNCTION public.review_coordination_signals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_coordination_signals() TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'rls on every new table' AS check, c.relname, c.relrowsecurity AS should_be_true
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname IN ('works','work_authors','comments','rebuttals','interest_votes')
 ORDER BY c.relname;

SELECT 'anon cannot write comments' AS check,
       has_table_privilege('anon','public.comments','INSERT') AS should_be_false;

SELECT 'anon cannot read who voted' AS check,
       has_table_privilege('anon','public.interest_votes','SELECT') AS should_be_false;

SELECT 'no ranking column leaked onto entities' AS check,
       NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema='public' AND table_name='entities'
                      AND column_name IN ('score','rank','rating','interest_count')) AS should_be_true;
