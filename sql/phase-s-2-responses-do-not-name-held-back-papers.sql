-- Phase S-2: a response that points at a held-back paper no longer shows that
-- paper's title or link.
--
-- A member can answer a paper by pointing at another paper on the map.
-- work_rebuttals() then shows the other paper's own title and link. It did so
-- even when that paper was held back from the public, which named a paper
-- that nothing else on the site shows. Now it uses the title and link the
-- member typed and leaves the paper unnamed, as published_rebuttals() does.
--
-- Everything else about the function is unchanged. No responses exist yet, so
-- no page changes today.
--
-- Run in the Supabase SQL editor. Safe to run more than once.

begin;

create or replace function public.work_rebuttals(p_work_id uuid)
returns table (
  id uuid, response_title text, response_url text, response_venue text, response_kind text,
  published_on date, status text, on_map_work_id uuid, is_mine boolean
)
language sql stable security definer set search_path to 'public'
as $$
  SELECT rb.id,
         -- An on-map response carries the mapped work's own title and link,
         -- so the two paths render identically downstream.
         COALESCE(w2.title, rb.response_title),
         COALESCE(w2.url,   rb.response_url),
         rb.response_venue,
         rb.response_kind,
         rb.published_on,
         rb.status,
         w2.id,
         (rb.submitted_by = auth.uid())
    FROM public.rebuttals rb
    LEFT JOIN public.works w2 ON w2.id = rb.response_work_id AND w2.visibility = 'public'
   WHERE rb.work_id = p_work_id
     AND (rb.status = 'verified' OR rb.submitted_by = auth.uid() OR public.is_admin())
   ORDER BY rb.created_at DESC;
$$;

commit;
