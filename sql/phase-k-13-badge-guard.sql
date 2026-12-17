-- Phase K.13 — stop members awarding themselves an affiliation badge.
--
-- NOT APPLIED. Blocked by this session's permission rules; run it yourself.
--
-- public.profiles has an "Update own profile" policy allowing a member to
-- update their own row, and guard_profile_self_edit() blocks the fields
-- that would be privilege escalation: role, is_active, account_status, id
-- and email. It does NOT block verified_entity_id.
--
-- So a member can set their own institutional affiliation badge through
-- PostgREST with a single update — claiming to be verified at MIT, say —
-- and the profile, the dashboard and anywhere else the badge is shown
-- will display it. That is impersonation with a tick next to it.
--
-- The badge is a claim about somebody else's institution. It is set by
-- handle_email_confirmed() when a confirmed address matches a domain in
-- entity_domains, and it should never be settable by the person it
-- describes. (entity_domains is empty today, so no badge has ever been
-- awarded legitimately — which is exactly why nobody has noticed.)
--
-- The whole function is reproduced because a CREATE OR REPLACE needs the
-- complete body. Only the final IF is new; everything above it, comments
-- included, is the existing definition unchanged.
CREATE OR REPLACE FUNCTION public.guard_profile_self_edit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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

  -- NEW: the affiliation badge is set by email confirmation, never by hand.
  IF NEW.verified_entity_id      IS DISTINCT FROM OLD.verified_entity_id
  OR NEW.affiliation_verified_at IS DISTINCT FROM OLD.affiliation_verified_at THEN
    RAISE EXCEPTION 'The institutional affiliation badge is set by email confirmation, not by hand';
  END IF;

  RETURN NEW;
END; $function$;
