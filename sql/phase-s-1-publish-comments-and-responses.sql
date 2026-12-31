-- Phase S-1: let the publisher read every public comment and every verified
-- response to a paper in one request each.
--
-- A visitor can already read these, but only one profile or one paper at a
-- time (list_comments, work_rebuttals). The publisher that writes the public
-- files (script/publish-data.ts) needs them all at once. These two functions
-- return what a visitor already gets, for every subject, and nothing more:
-- no member ids, nothing hidden, pending or declined, and nothing attached to
-- a paper that is held back.
--
-- Run in the Supabase SQL editor. Safe to run more than once.
-- To undo: drop function public.published_comments(); drop function public.published_rebuttals();

begin;

create or replace function public.published_comments()
returns table (
  id uuid, subject_type text, subject_id text, body text, relationship text,
  relationship_detail text, created_at timestamptz, author_name text, author_is_pseudonymous boolean
)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.subject_type::text, c.subject_id, c.body, c.relationship::text,
         c.relationship_detail, c.created_at,
         coalesce(p.display_name, 'Member'), p.is_pseudonymous
    from public.comments c
    join public.profiles p on p.id = c.author_id
   where c.state = 'visible'
     and (c.subject_type <> 'work' or exists (
           select 1 from public.works w
            where w.id::text = c.subject_id and w.visibility = 'public'))
$$;

-- A response that points at another paper on the map shows that paper's title
-- and link, as work_rebuttals does, unless that paper is held back: then the
-- title and link the member typed are used and the paper is not named.
create or replace function public.published_rebuttals()
returns table (
  id uuid, work_id uuid, response_title text, response_url text, response_venue text,
  response_kind text, published_on date, status text, on_map_work_id uuid, created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select rb.id, rb.work_id,
         coalesce(w2.title, rb.response_title), coalesce(w2.url, rb.response_url),
         rb.response_venue, rb.response_kind, rb.published_on, rb.status, w2.id, rb.created_at
    from public.rebuttals rb
    join public.works w on w.id = rb.work_id and w.visibility = 'public'
    left join public.works w2 on w2.id = rb.response_work_id and w2.visibility = 'public'
   where rb.status = 'verified'
$$;

revoke all on function public.published_comments() from public;
revoke all on function public.published_rebuttals() from public;
grant execute on function public.published_comments() to anon, authenticated;
grant execute on function public.published_rebuttals() to anon, authenticated;

-- So the API sees the two new functions at once.
notify pgrst, 'reload schema';

commit;
