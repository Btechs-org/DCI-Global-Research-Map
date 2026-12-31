-- Phase T-1: a database role of its own for the publisher.
--
-- The publisher (script/publish-data.ts) writes the public map to files. Until
-- now it read the database with the public key, as any visitor can. This gives
-- it an identity of its own, `publisher`, so that visitors' access can later be
-- taken away without stopping it.
--
-- The role may read the tables, views and functions the publisher uses and
-- nothing else. It cannot write, cannot sign in, and cannot read members,
-- submissions, comments, votes or held-back papers. It is a member of `anon`
-- only so that the access rules already written for visitors apply to it.
--
-- Nothing changes for visitors, members or admins. The role does nothing until
-- a key is made for it: npm run -s publisher:key
--
-- Run in the Supabase SQL editor. Safe to run more than once.
-- To undo: revoke publisher from authenticator; (cuts every key off at once)

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'publisher') then
    create role publisher nologin;
  end if;
end $$;

-- The API signs in as `authenticator` and switches to the role a key names.
grant publisher to authenticator;
grant anon to publisher;
grant usage on schema public to publisher;

grant select on
  public.places, public.place_regions, public.entities, public.researchers, public.affiliations,
  public.works, public.work_authors, public.interest_counts, public.activity_public,
  public.contributor_types, public.research_categories, public.activities,
  -- read by search_contributors() and contributor_facets()
  public.contributors, public.topics
to publisher;

grant execute on function
  public.search_contributors(text, text, text, text, text[], text[], text[]),
  public.contributor_facets(),
  public.place_ids_for(text),
  public.published_comments(),
  public.published_rebuttals(),
  -- an access rule on public.topics calls this; for the publisher it answers false
  public.is_admin()
to publisher;

commit;
