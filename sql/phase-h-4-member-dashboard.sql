-- ===================================================================
-- RUN ORDER: this file MUST come after H.1 and H.2.
--
-- It redefines two functions they create:
--   can_participate()          — adds the verified-affiliation fast path
--   enforce_contribution_rate() — adds the citations cap
--
-- Applied out of order it either fails on a missing table or silently
-- reverts H.2's version of the rate limiter.
-- ===================================================================
-- ===================================================================
-- PHASE H.4 — Member dashboard, institutional-domain verification, citations.
--
-- Requires H.1 (member role, can_participate) and H.2 (works, comments).
--
-- The model is Google Scholar's: anyone can hold an account, but an account
-- confirmed at a known institutional email domain gets a visible "verified
-- at <institution>" badge and a faster path to participation. It does NOT
-- get more authority — a verified member still cannot touch the map. What
-- it gets is a stronger *personhood* signal, which is exactly the check the
-- 26 August call asked for and CAPTCHA cannot provide.
--
-- Three things a member can now do that they could not before:
--   1. See their own submissions and their review status.
--   2. Carry a verified institutional affiliation on their public profile.
--   3. Assert that one work cites another, for staff to confirm.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 1. Submissions belong to an account (optionally) -----------
-- Anonymous submission stays possible; the column is nullable. When the
-- /api/submissions route sees a valid session it sets this server-side —
-- the value is never accepted from the request body.
ALTER TABLE public.submissions
  ADD COLUMN IF NOT EXISTS submitted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_submissions_submitted_by
  ON public.submissions(submitted_by, created_at DESC) WHERE submitted_by IS NOT NULL;

-- Members read their own submissions through a projection, never the raw
-- table: submitter_ip, review notes and other submitters' rows stay hidden.
CREATE OR REPLACE FUNCTION public.my_submissions()
RETURNS TABLE (
  id               UUID,
  submission_type  TEXT,
  name             TEXT,
  status           TEXT,
  created_at       TIMESTAMPTZ,
  reviewed_at      TIMESTAMPTZ,
  published_slug   TEXT
) LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT s.id, s.submission_type, s.name, s.status, s.created_at, s.reviewed_at,
         COALESCE(e.slug, r.slug) AS published_slug
    FROM public.submissions s
    LEFT JOIN public.entities    e ON e.id = s.published_entity_id
    LEFT JOIN public.researchers r ON r.id = s.published_researcher_id
   WHERE s.submitted_by = auth.uid()
   ORDER BY s.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.my_submissions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_submissions() TO authenticated;

-- ---------- 2. Institutional email domains ------------------------------
-- Staff-curated. This table is the entire trust boundary for the badge:
-- a domain that is not in it verifies nobody, and nothing a user submits
-- can add a row. Free-mail providers simply never appear here.
CREATE TABLE IF NOT EXISTS public.entity_domains (
  domain      TEXT PRIMARY KEY CHECK (domain = lower(domain) AND domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  entity_id   TEXT NOT NULL REFERENCES public.entities(id) ON DELETE CASCADE,
  added_by    UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_entity_domains_entity ON public.entity_domains(entity_id);

ALTER TABLE public.entity_domains ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read domains" ON public.entity_domains;
CREATE POLICY "Public read domains" ON public.entity_domains
  FOR SELECT TO anon, authenticated USING (TRUE);
-- Owner only. Whoever controls this table controls who gets a verified badge,
-- which is more sensitive than ordinary content editing.
DROP POLICY IF EXISTS "Owner manages domains" ON public.entity_domains;
CREATE POLICY "Owner manages domains" ON public.entity_domains
  FOR ALL TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner());
GRANT SELECT ON public.entity_domains TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.entity_domains TO authenticated;  -- RLS + is_owner() gate it

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS verified_entity_id       TEXT REFERENCES public.entities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS affiliation_verified_at  TIMESTAMPTZ;

-- Suffix match on dot boundaries, longest domain wins:
--   alice@cs.mit.edu  ->  mit.edu      (matches)
--   bob@notmit.edu    ->  mit.edu      (does NOT match)
CREATE OR REPLACE FUNCTION public.entity_for_email(p_email TEXT)
RETURNS TEXT LANGUAGE sql STABLE SET search_path = public AS $$
  WITH dom AS (SELECT lower(split_part(coalesce(p_email,''), '@', 2)) AS d)
  SELECT ed.entity_id
    FROM public.entity_domains ed, dom
   WHERE dom.d <> ''
     AND (dom.d = ed.domain OR dom.d LIKE '%.' || ed.domain)
   ORDER BY length(ed.domain) DESC
   LIMIT 1;
$$;

-- Fires when Supabase confirms the email (email_confirmed_at NULL -> set).
-- Verification is tied to *confirmation*, not to what someone typed at
-- signup — an unconfirmed @mit.edu address proves nothing.
CREATE OR REPLACE FUNCTION public.handle_email_confirmed()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_entity TEXT;
BEGIN
  IF OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL THEN
    v_entity := public.entity_for_email(NEW.email);
    IF v_entity IS NOT NULL THEN
      UPDATE public.profiles
         SET verified_entity_id = v_entity, affiliation_verified_at = NOW()
       WHERE id = NEW.id;
    END IF;
  END IF;
  -- An email change drops the badge until the new address is confirmed.
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.profiles
       SET verified_entity_id = NULL, affiliation_verified_at = NULL
     WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS on_auth_email_confirmed ON auth.users;
CREATE TRIGGER on_auth_email_confirmed AFTER UPDATE OF email_confirmed_at, email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_email_confirmed();

-- One-off: accounts confirmed before this trigger existed, and any run
-- after a domain is added to the table. Owner only.
CREATE OR REPLACE FUNCTION public.backfill_affiliations()
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE n INT;
BEGIN
  IF NOT public.is_owner() THEN RAISE EXCEPTION 'Owner role required'; END IF;
  UPDATE public.profiles p
     SET verified_entity_id = public.entity_for_email(u.email),
         affiliation_verified_at = NOW()
    FROM auth.users u
   WHERE u.id = p.id
     AND u.email_confirmed_at IS NOT NULL
     AND p.verified_entity_id IS NULL
     AND public.entity_for_email(u.email) IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END; $$;
REVOKE ALL ON FUNCTION public.backfill_affiliations() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backfill_affiliations() TO authenticated;

-- A verified institutional address is a stronger personhood signal than a
-- day of account age, so it satisfies the age gate. Everything else in
-- can_participate() still applies.
CREATE OR REPLACE FUNCTION public.can_participate()
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER SET search_path = public, auth STABLE AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles p
      JOIN auth.users u ON u.id = p.id
     WHERE p.id = auth.uid()
       AND p.is_active
       AND p.account_status = 'active'
       AND u.email_confirmed_at IS NOT NULL
       AND (p.verified_entity_id IS NOT NULL OR u.created_at < NOW() - INTERVAL '24 hours')
  );
$$;

-- Public badge, no email. Replaces the H.1 view.
CREATE OR REPLACE VIEW public.public_profiles
WITH (security_invoker = false) AS
  SELECT p.id,
         COALESCE(p.display_name, 'Member') AS display_name,
         p.is_pseudonymous,
         p.bio,
         p.created_at,
         p.verified_entity_id,
         e.name AS verified_entity_name,
         e.slug AS verified_entity_slug
    FROM public.profiles p
    LEFT JOIN public.entities e ON e.id = p.verified_entity_id
   WHERE p.is_active AND p.account_status = 'active';
GRANT SELECT ON public.public_profiles TO anon, authenticated;

-- ---------- 3. Citations ------------------------------------------------
-- A member asserts "A cites B". Staff confirm it exists. As with rebuttals,
-- verification means the citation is real, not that either paper is right.
CREATE TABLE IF NOT EXISTS public.citations (
  citing_work_id UUID NOT NULL REFERENCES public.works(id) ON DELETE CASCADE,
  cited_work_id  UUID NOT NULL REFERENCES public.works(id) ON DELETE CASCADE,
  submitted_by   UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','declined')),
  verified_by    UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (citing_work_id, cited_work_id),
  CHECK (citing_work_id <> cited_work_id)
);
CREATE INDEX IF NOT EXISTS idx_citations_cited ON public.citations(cited_work_id) WHERE status = 'verified';

ALTER TABLE public.citations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read verified citations" ON public.citations;
CREATE POLICY "Public read verified citations" ON public.citations
  FOR SELECT TO anon, authenticated USING (status = 'verified');
DROP POLICY IF EXISTS "Submitter reads own citations" ON public.citations;
CREATE POLICY "Submitter reads own citations" ON public.citations
  FOR SELECT TO authenticated USING (submitted_by = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS "Member submits citation" ON public.citations;
CREATE POLICY "Member submits citation" ON public.citations
  FOR INSERT TO authenticated
  WITH CHECK (submitted_by = auth.uid() AND public.can_participate() AND status = 'pending');
DROP POLICY IF EXISTS "Admin verifies citations" ON public.citations;
CREATE POLICY "Admin verifies citations" ON public.citations
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
GRANT SELECT, INSERT ON public.citations TO authenticated;
GRANT SELECT ON public.citations TO anon;

-- Same daily cap as rebuttals.
CREATE OR REPLACE FUNCTION public.enforce_contribution_rate()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n INT; cap INT; col TEXT;
BEGIN
  IF NOT public.can_participate() THEN
    RAISE EXCEPTION 'Account is not yet eligible to contribute';
  END IF;
  cap := CASE TG_TABLE_NAME WHEN 'comments' THEN 20 WHEN 'rebuttals' THEN 5
                            WHEN 'citations' THEN 20 WHEN 'interest_votes' THEN 50 END;
  col := CASE TG_TABLE_NAME WHEN 'comments' THEN 'author_id'
                            WHEN 'rebuttals' THEN 'submitted_by'
                            WHEN 'citations' THEN 'submitted_by'
                            ELSE 'member_id' END;
  EXECUTE format('SELECT count(*) FROM public.%I WHERE %I = $1 AND created_at > NOW() - INTERVAL ''24 hours''',
                 TG_TABLE_NAME, col) INTO n USING auth.uid();
  IF n >= cap THEN RAISE EXCEPTION 'Daily limit of % reached for %', cap, TG_TABLE_NAME; END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS rate_citations ON public.citations;
CREATE TRIGGER rate_citations BEFORE INSERT ON public.citations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_contribution_rate();

-- Factual count of verified citation links present on the map. This is
-- bibliometric bookkeeping, not a quality score, and it is not the whole
-- literature — only the pairs someone has added and staff have confirmed.
CREATE OR REPLACE VIEW public.cited_by_counts AS
  SELECT cited_work_id AS work_id, count(*)::INT AS cited_by_on_map
    FROM public.citations WHERE status = 'verified'
   GROUP BY cited_work_id;
GRANT SELECT ON public.cited_by_counts TO anon, authenticated;

-- ---------- 4. The dashboard, in one round trip -------------------------
CREATE OR REPLACE FUNCTION public.my_dashboard()
RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public, auth STABLE AS $$
  SELECT jsonb_build_object(
    'profile', (
      SELECT jsonb_build_object(
        'id', p.id, 'display_name', p.display_name, 'is_pseudonymous', p.is_pseudonymous,
        'bio', p.bio, 'role', p.role, 'account_status', p.account_status,
        'email_confirmed', u.email_confirmed_at IS NOT NULL,
        'can_participate', public.can_participate(),
        'member_since', p.created_at,
        'verified_entity', CASE WHEN e.id IS NULL THEN NULL
                                ELSE jsonb_build_object('id', e.id, 'name', e.name, 'slug', e.slug) END
      )
      FROM public.profiles p
      JOIN auth.users u ON u.id = p.id
      LEFT JOIN public.entities e ON e.id = p.verified_entity_id
      WHERE p.id = auth.uid()
    ),
    'submissions', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM public.my_submissions() s), '[]'::jsonb),
    'counts', jsonb_build_object(
      'comments',  (SELECT count(*) FROM public.comments       WHERE author_id    = auth.uid() AND state <> 'removed'),
      'votes',     (SELECT count(*) FROM public.interest_votes WHERE member_id    = auth.uid()),
      'rebuttals', (SELECT count(*) FROM public.rebuttals      WHERE submitted_by = auth.uid()),
      'citations', (SELECT count(*) FROM public.citations      WHERE submitted_by = auth.uid())
    )
  );
$$;
REVOKE ALL ON FUNCTION public.my_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_dashboard() TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'suffix match'   AS check, public.entity_for_email('x@cs.example.edu') IS NULL AS no_domains_seeded_yet;
SELECT 'rls on new tables' AS check, c.relname, c.relrowsecurity AS should_be_true
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname='public' AND c.relname IN ('entity_domains','citations') ORDER BY 1;
SELECT 'anon cannot add a domain' AS check,
       has_table_privilege('anon','public.entity_domains','INSERT') AS should_be_false;
SELECT 'submitted_by exists' AS check,
       EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='submissions' AND column_name='submitted_by') AS should_be_true;
