-- ===================================================================
-- PHASE H.8 — Take back what Supabase's default privileges handed out.
--
-- Requires H.2, H.4, H.5, H.7.
--
-- WHAT WENT WRONG
--
-- H.2 and H.4 each ended with a careful, minimal GRANT block — SELECT here,
-- SELECT+INSERT there. Those blocks were never the whole story. A standard
-- Supabase project carries
--
--     ALTER DEFAULT PRIVILEGES IN SCHEMA public
--       GRANT ALL ON TABLES TO anon, authenticated, service_role;
--
-- so every table those migrations CREATED was born with full CRUD for both
-- roles before the GRANT lines ran. The grants did not restrict anything;
-- they were additions to a set that was already complete. Measured:
--
--   works, work_authors, comments, rebuttals,
--   interest_votes, citations, entity_domains
--       authenticated: SELECT INSERT UPDATE DELETE
--       anon:          INSERT
--
-- IS IT EXPLOITABLE TODAY? No. RLS is enabled on all seven and every
-- INSERT policy is written TO authenticated, so an anonymous caller is
-- refused by policy. But "refused by policy" is the whole problem: this is
-- the same shape as the profiles finding, on seven tables at once, and it
-- includes entity_domains — the table that decides who gets a
-- "verified at MIT" badge.
--
-- Nothing in the application writes to works, work_authors, citations or
-- entity_domains; those are seeded and curated through SQL. So the grants
-- below are what the app actually needs, not a guess.
-- ===================================================================
SET search_path = public, extensions;

-- ---------- 0. Before ---------------------------------------------------
SELECT 'before' AS check, t.table_name,
       has_table_privilege('authenticated','public.'||t.table_name,'INSERT') AS auth_ins,
       has_table_privilege('anon','public.'||t.table_name,'INSERT')          AS anon_ins
  FROM (VALUES ('works'),('work_authors'),('comments'),('rebuttals'),
               ('interest_votes'),('citations'),('entity_domains')) AS t(table_name)
 ORDER BY t.table_name;

-- ---------- 1. Reset to nothing ----------------------------------------
REVOKE ALL ON public.works          FROM anon, authenticated;
REVOKE ALL ON public.work_authors   FROM anon, authenticated;
REVOKE ALL ON public.comments       FROM anon, authenticated;
REVOKE ALL ON public.rebuttals      FROM anon, authenticated;
REVOKE ALL ON public.interest_votes FROM anon, authenticated;
REVOKE ALL ON public.citations      FROM anon, authenticated;
REVOKE ALL ON public.entity_domains FROM anon, authenticated;

-- ---------- 2. Grant back exactly what is used -------------------------

-- Papers and authorship are public to read and are written only by
-- migrations, so nobody holding a browser key writes here.
GRANT SELECT ON public.works        TO anon, authenticated;
GRANT SELECT ON public.work_authors TO anon, authenticated;

-- Comments: members post and edit their own. anon does NOT get SELECT —
-- the public reads through list_comments(), which is SECURITY DEFINER and
-- returns a display name without touching the rest of the profile.
GRANT SELECT, INSERT, UPDATE ON public.comments TO authenticated;

-- Rebuttals: members propose, staff verify through review_rebuttal().
-- Deliberately no UPDATE — the queue moves only through that function, so
-- verified_by and verified_at can never be set by the submitter.
GRANT SELECT, INSERT ON public.rebuttals TO authenticated;

-- Votes: a member adds and withdraws their own. anon reads the totals from
-- the interest_counts view, which runs with its owner's rights and so needs
-- no privilege on this table — which is what keeps the voter list private.
GRANT SELECT, INSERT, DELETE ON public.interest_votes TO authenticated;

-- Citations: same shape as rebuttals.
GRANT SELECT ON public.citations TO anon;
GRANT SELECT, INSERT ON public.citations TO authenticated;

-- Institutional domains decide who gets a verified badge. H.4 granted
-- INSERT/UPDATE/DELETE to authenticated and relied on an is_owner() policy
-- to hold it. Nothing in the application writes here — domains are seeded
-- by an owner running SQL — so the write grant buys nothing and puts the
-- badge table one policy away from self-service verification.
GRANT SELECT ON public.entity_domains TO anon, authenticated;

-- ---------- 3. Stop it happening to the next table ---------------------
-- Applies only to tables created AFTER this runs, by the role that runs it.
-- A future migration that needs anon or authenticated access must now say so
-- explicitly — which is the point.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;

NOTIFY pgrst, 'reload schema';

-- ---------- Verification ------------------------------------------------
SELECT 'after' AS check, t.table_name,
       has_table_privilege('anon','public.'||t.table_name,'SELECT')          AS anon_sel,
       has_table_privilege('anon','public.'||t.table_name,'INSERT')          AS anon_ins,
       has_table_privilege('authenticated','public.'||t.table_name,'INSERT') AS auth_ins,
       has_table_privilege('authenticated','public.'||t.table_name,'UPDATE') AS auth_upd,
       has_table_privilege('authenticated','public.'||t.table_name,'DELETE') AS auth_del
  FROM (VALUES ('works'),('work_authors'),('comments'),('rebuttals'),
               ('interest_votes'),('citations'),('entity_domains')) AS t(table_name)
 ORDER BY t.table_name;

-- The single most important line in this file.
SELECT 'anon can write nowhere' AS check,
       NOT bool_or(has_table_privilege('anon','public.'||t.table_name,'INSERT'))
         AS should_be_true
  FROM (VALUES ('works'),('work_authors'),('comments'),('rebuttals'),
               ('interest_votes'),('citations'),('entity_domains')) AS t(table_name);

-- Nobody but a definer function may move a rebuttal's status.
SELECT 'rebuttal queue moves only through review_rebuttal()' AS check,
       NOT has_table_privilege('authenticated','public.rebuttals','UPDATE') AS should_be_true;

-- The badge table is read-only to every browser key.
SELECT 'domains are not self-service' AS check,
       NOT has_table_privilege('authenticated','public.entity_domains','INSERT') AS should_be_true;

-- Public reads that must keep working.
SELECT 'anon still reads papers' AS check,
       has_table_privilege('anon','public.works','SELECT') AS should_be_true;
SELECT 'anon still reads vote totals' AS check,
       has_table_privilege('anon','public.interest_counts','SELECT') AS should_be_true;
