-- ===================================================================
-- PHASE H.1b — Close the direct table grants that RLS was covering for.
--
-- Split out of phase-h-1 deliberately. H.1 only ADDS capability and can be
-- run with no operational risk. This file CHANGES existing privilege, and
-- is the only part of the member-accounts work that can break the admin
-- console. Run it separately, after H.1, and after you have confirmed the
-- console still works.
--
-- WHY THE GRANTS ARE A PROBLEM
--
-- entities, researchers, topics, places, place_regions and submissions all
-- grant write access to `authenticated`, held back only by an is_admin()
-- RLS policy sitting on top. That is safe exactly as long as every policy
-- stays correct forever. It was academic while every account was staff; the
-- day the public can sign up, `authenticated` means "anyone with an email
-- address" and the only thing between a member and the map is a predicate.
--
-- WHY §1 OF THIS FILE EXISTS
--
-- The original version of this migration asserted that revoking was safe
-- because "admin writes all go through SECURITY DEFINER functions". That is
-- not true. Two admin operations write straight to the table:
--
--   client/src/pages/admin.tsx:87   supabase.from('entities').delete()
--   client/src/pages/admin.tsx:107  supabase.from('researchers').delete()
--
-- Revoking DELETE without replacing those would have broken both delete
-- buttons — and a revoked DELETE does not raise loudly, it removes zero
-- rows and reports success, so it would have looked like the button simply
-- stopped working for no reason.
--
-- So the RPCs are created FIRST, in the same file, before anything is taken
-- away. There is no window in which the console is missing a capability.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 0. Before ---------------------------------------------------
SELECT 'before: authenticated grants' AS check, table_name, privilege_type
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public'
   AND grantee = 'authenticated'
   AND table_name IN ('entities','researchers','topics','places','place_regions','submissions')
 ORDER BY table_name, privilege_type;

-- ---------- 1. Replace the two direct writes with guarded RPCs ---------
-- Same authority as today (is_admin), so this changes who can delete
-- nothing at all. A de-risking migration should not also quietly move a
-- permission boundary; if deletes should become owner-only, that is its own
-- decision and its own file.
CREATE OR REPLACE FUNCTION public.delete_entity(p_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE v_name TEXT;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  SELECT name INTO v_name FROM public.entities WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No entity with id %', p_id;
  END IF;

  DELETE FROM public.entities WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'name', v_name);
END; $fn$;

CREATE OR REPLACE FUNCTION public.delete_researcher(p_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE v_name TEXT;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin role required'; END IF;

  SELECT name INTO v_name FROM public.researchers WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No researcher with id %', p_id;
  END IF;

  DELETE FROM public.researchers WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'name', v_name);
END; $fn$;

REVOKE ALL ON FUNCTION public.delete_entity(TEXT)     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_researcher(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_entity(TEXT)     TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_researcher(UUID) TO authenticated;

-- ---------- 2. Now take the direct access away -------------------------
REVOKE INSERT, UPDATE, DELETE ON public.entities       FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.researchers    FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.topics         FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.places         FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.place_regions  FROM authenticated;
REVOKE SELECT, UPDATE         ON public.submissions    FROM authenticated;

-- Added after checking the live grants rather than the migration files: this
-- database has a DELETE grant on submissions that no code path uses (the app
-- denies through deny_submission(), it never deletes a row). RLS gates it
-- today, but it is the same unnecessary-grant shape as the rest of this file.
REVOKE DELETE                 ON public.submissions    FROM authenticated;

-- ---------- 2b. The grant that actually matters --------------------------
--
-- Found by reading the live database rather than the migration files.
--
-- The original finding claimed entities/researchers/topics/places were
-- writable by `authenticated` and held back only by RLS. On THIS database
-- that was never true — all five are read-only and the revokes above are
-- no-ops. The table that really is wide open is the one nobody checked:
--
--   profiles: SELECT ✓  INSERT ✓  UPDATE ✓  DELETE ✓
--
-- profiles is the privilege table. `role` lives there. Today a member is
-- stopped by the "Update own profile" policy and by guard_profile_self_edit(),
-- so this is not currently exploitable — but it is precisely the
-- one-policy-deep shape the whole exercise was meant to remove, sitting on
-- the one table where a mistake means privilege escalation.
--
-- UPDATE stays: members legitimately edit their own display_name, bio and
-- pseudonym flag, and the trigger constrains which columns can move.
-- INSERT and DELETE go: rows are created by handle_new_user() (SECURITY
-- DEFINER, unaffected) and by /api/users with the service-role key (a
-- different role, also unaffected). Nothing signed in as a member has any
-- business creating or destroying a profile row.
REVOKE INSERT, DELETE         ON public.profiles       FROM authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'authenticated lost direct entity write' AS check,
       has_table_privilege('authenticated','public.entities','INSERT') AS should_be_false;

SELECT 'authenticated lost direct delete' AS check,
       has_table_privilege('authenticated','public.researchers','DELETE') AS should_be_false;

SELECT 'authenticated cannot read queue directly' AS check,
       has_table_privilege('authenticated','public.submissions','SELECT') AS should_be_false;

SELECT 'member cannot create or destroy profiles' AS check,
       has_table_privilege('authenticated','public.profiles','INSERT') AS insert_should_be_false,
       has_table_privilege('authenticated','public.profiles','DELETE') AS delete_should_be_false,
       has_table_privilege('authenticated','public.profiles','UPDATE') AS update_should_be_TRUE;

SELECT 'replacement RPCs exist' AS check, proname
  FROM pg_proc WHERE proname IN ('delete_entity','delete_researcher','review_queue')
 ORDER BY proname;

SELECT 'anon cannot call the delete RPCs' AS check,
       has_function_privilege('anon','public.delete_entity(text)','EXECUTE') AS should_be_false;

SELECT 'anon still reads the map' AS check,
       has_table_privilege('anon','public.entities','SELECT') AS should_be_true;

-- ---------- Rollback ----------------------------------------------------
-- If an admin screen breaks, restore the grant for that one table and open
-- an issue rather than reverting the whole file:
--
--   GRANT INSERT, UPDATE, DELETE ON public.entities      TO authenticated;
--   GRANT INSERT, UPDATE, DELETE ON public.researchers   TO authenticated;
--   GRANT INSERT, UPDATE, DELETE ON public.topics        TO authenticated;
--   GRANT INSERT, UPDATE, DELETE ON public.places        TO authenticated;
--   GRANT INSERT, UPDATE, DELETE ON public.place_regions TO authenticated;
--   GRANT SELECT, UPDATE         ON public.submissions   TO authenticated;
--
-- The RPCs in §1 are additive and can stay either way.
