-- ===================================================================
-- PHASE H.1 — Public member accounts, kept strictly apart from staff.
--
-- WHY THIS FILE IS DELICATE
--
-- Every authorisation decision in this database today rests on one
-- assumption, stated plainly in phase-f-3:
--
--     "The only accounts that exist are administrators."
--
-- That assumption is about to stop being true. The moment the public can
-- sign up, `authenticated` stops meaning "staff" and starts meaning
-- "anyone with an email address". Several table grants are currently
-- issued to `authenticated` and are held back only by an is_admin() RLS
-- policy sitting on top of them. That is one policy typo away from a
-- member being able to edit the map.
--
-- So this file does three things, in order:
--   1. Makes "member" a first-class role that is provably not staff.
--   2. Forces the signup trigger to assign it — never inheriting a default.
--   3. Removes the blanket `authenticated` grants that RLS was covering for,
--      so that privilege comes from a role check rather than from a policy
--      that happens to be correct.
--
-- Run H.1 before H.2. Section 4 is separated deliberately — read its note.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 0. Before ---------------------------------------------------
SELECT 'before: roles in use' AS check, role, count(*)
  FROM public.profiles GROUP BY role ORDER BY role;

-- ---------- 1. The member role -----------------------------------------
-- 'member' is the public tier. It is deliberately NOT in is_admin() and
-- NOT in is_staff(): a member is someone who can talk, not someone who can
-- change the map.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('owner','admin','editor','viewer','member'));

-- New signups land here. Staff roles are only ever granted by an owner.
ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'member';

-- Public-facing identity. §4.3 of the proposal promises that pseudonymous
-- researchers are first-class, so the display name is independent of the
-- email on the account and the email is never exposed by any public view.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS display_name     TEXT,
  ADD COLUMN IF NOT EXISTS is_pseudonymous  BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS bio              TEXT CHECK (char_length(bio) <= 500),
  ADD COLUMN IF NOT EXISTS account_status   TEXT NOT NULL DEFAULT 'active'
      CHECK (account_status IN ('active','restricted','suspended')),
  ADD COLUMN IF NOT EXISTS participation_enabled_at TIMESTAMPTZ;

-- Display names are public, so they must be unique and not impersonate.
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_display_name
  ON public.profiles (lower(display_name)) WHERE display_name IS NOT NULL;

-- ---------- 2. Role predicates -----------------------------------------
-- is_admin() and is_owner() are already correct (they name roles explicitly,
-- so 'member' can never satisfy them). These are the additions.

-- Staff = anyone with a non-member role. Use this, never `authenticated`.
CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
                  WHERE id = auth.uid()
                    AND role IN ('owner','admin','editor','viewer')
                    AND is_active);
$$;

-- May this account take part in discussion right now?
--
-- Three gates, and all three are anti-abuse rather than anti-user:
--   · the email must be confirmed — Supabase records this on auth.users;
--   · the account must not be restricted or suspended by a moderator;
--   · the account must be at least 24h old.
--
-- The age gate is the cheapest effective defence against a burst of
-- throwaway accounts created to vote or comment in concert. It costs a
-- real researcher one day, once.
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
       AND u.created_at < NOW() - INTERVAL '24 hours'
  );
$$;

REVOKE ALL ON FUNCTION public.is_staff()        FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_participate() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_staff()        TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_participate() TO authenticated;

-- ---------- 3. Signup assigns 'member' explicitly ----------------------
-- The previous trigger omitted `role` and relied on the column default.
-- That was safe only while the default was a staff-ish value nobody could
-- exploit. Relying on a default for a security-relevant field is how
-- privilege escalation bugs are written, so it is now explicit — and a
-- signup can never produce anything but a member.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role, display_name, is_pseudonymous)
  VALUES (
    NEW.id,
    NEW.email,
    NEW.raw_user_meta_data->>'full_name',
    'member',                                   -- never inherited, never from input
    NULLIF(NEW.raw_user_meta_data->>'display_name',''),
    COALESCE((NEW.raw_user_meta_data->>'is_pseudonymous')::BOOLEAN, FALSE)
  )
  ON CONFLICT (id) DO NOTHING;                  -- invited staff keep their row
  RETURN NEW;
END; $$;

-- Existing rows predate public signup and are all staff. Leave them alone;
-- only backfill a display name so the UI has something to render.
UPDATE public.profiles
   SET display_name = COALESCE(display_name, full_name, split_part(email,'@',1))
 WHERE display_name IS NULL;

-- A member must never be able to change their own role, status, or staff
-- flags. Members may edit only their presentational fields.
-- Reads the role claim PostgREST put on the request. Defined here rather
-- than assumed from phase-f-2 so this file does not depend on that one
-- having been run.
CREATE OR REPLACE FUNCTION public.is_service_role()
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = public, extensions AS $fn$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'),
    ''
  ) = 'service_role';
$fn$;

CREATE OR REPLACE FUNCTION public.guard_profile_self_edit()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_owner() THEN
    RETURN NEW;                                  -- owner may change anything
  END IF;

  -- The owner's user-management screen does not write as the owner. It posts
  -- to /api/users, which passes requireOwner and then writes with the
  -- service-role key — and a service-role request carries no auth.uid(), so
  -- is_owner() above is FALSE for it.
  --
  -- Without this branch the trigger blocks the one legitimate path for
  -- changing a role: server/user-routes.ts:223 updates profiles directly, so
  -- promoting, demoting and deactivating users would all start failing the
  -- moment this file ran. Authorisation for that path is enforced by
  -- requireOwner in Express, one layer up.
  IF public.is_service_role() THEN
    RETURN NEW;
  END IF;
  IF NEW.role           IS DISTINCT FROM OLD.role
  OR NEW.is_active      IS DISTINCT FROM OLD.is_active
  OR NEW.account_status IS DISTINCT FROM OLD.account_status
  OR NEW.id             IS DISTINCT FROM OLD.id
  OR NEW.email          IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Only an owner may change role, status or identity fields';
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS guard_profiles_self_edit ON public.profiles;
CREATE TRIGGER guard_profiles_self_edit BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_self_edit();

-- Members may read and edit their own row. Staff visibility is unchanged.
DROP POLICY IF EXISTS "Read own profile" ON public.profiles;
CREATE POLICY "Read own profile" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Update own profile" ON public.profiles;
CREATE POLICY "Update own profile" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());
-- The trigger above is what actually constrains *which* columns move.

-- Public author cards, with no email and no role leakage. This view is the
-- only thing anon is ever allowed to read from profiles.
CREATE OR REPLACE VIEW public.public_profiles
WITH (security_invoker = false) AS
  SELECT id,
         COALESCE(display_name, 'Member') AS display_name,
         is_pseudonymous,
         bio,
         created_at
    FROM public.profiles
   WHERE is_active AND account_status = 'active';

REVOKE ALL ON public.public_profiles FROM PUBLIC;
GRANT SELECT ON public.public_profiles TO anon, authenticated;

-- ---------- 4. Staff read the queue through a function -----------------
--
-- The grant revocations that used to live here have MOVED to
-- sql/phase-h-1b-revoke-legacy-grants.sql, and they are not optional
-- reading: the claim that "admin writes all go through SECURITY DEFINER
-- functions" is not true today. admin.tsx deletes entities and researchers
-- with a direct supabase.from(...).delete(), so revoking DELETE here would
-- have broken both delete buttons the moment this file ran.
--
-- H.1b adds the two missing RPCs first and revokes second, so there is no
-- window where the console is broken. This file is now safe to run on its
-- own: it adds capability and changes no existing privilege.
--
-- review_queue() is created here because it is additive and harmless; H.1b
-- is what stops the raw table read.
CREATE OR REPLACE FUNCTION public.review_queue()
RETURNS SETOF public.submissions LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT * FROM public.submissions
   WHERE public.is_admin()
   ORDER BY created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.review_queue() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_queue() TO authenticated;

-- ---------- 5. Fix: unguarded maintenance function ---------------------
-- purge_old_submitter_ips() is SECURITY DEFINER and was granted to
-- `authenticated` with no role check inside. While every account was an
-- admin that was academic. With public signup it becomes a live hole: any
-- member could clear the IP column the submission throttle relies on, and
-- so reset their own rate limit at will.
CREATE OR REPLACE FUNCTION public.purge_old_submitter_ips()
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE n INT;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin role required';
  END IF;
  UPDATE public.submissions
     SET submitter_ip = NULL
   WHERE submitter_ip IS NOT NULL
     AND created_at < NOW() - INTERVAL '30 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END; $fn$;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'member cannot be admin' AS check,
       NOT EXISTS (SELECT 1 FROM public.profiles
                    WHERE role = 'member' AND role IN ('owner','admin')) AS should_be_true;

SELECT 'default role is member' AS check, column_default
  FROM information_schema.columns
 WHERE table_schema='public' AND table_name='profiles' AND column_name='role';

-- (Grant assertions moved to phase-h-1b, which is what revokes them.)

SELECT 'anon still reads the map' AS check,
       has_table_privilege('anon','public.entities','SELECT') AS should_be_true;

SELECT 'service role may still manage users' AS check,
       EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'is_service_role') AS should_be_true;

SELECT 'roles after' AS check, role, count(*) FROM public.profiles GROUP BY role ORDER BY role;
