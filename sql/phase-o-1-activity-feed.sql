-- Phase O.1 - post changes to the map's data to the DCI Map Committee channel.
--
-- The GitHub Action in .github/workflows/buzz-activity.yml announces code
-- releases. This announces the data: researchers and institutions added or
-- removed, and publications put on the map or held back for review. Those
-- changes happen in the database (imports, the admin review queue, audits),
-- not in a release, so they are recorded here.
--
-- How it works:
--   1. Triggers on researchers, entities and works write one row per change
--      to activity.outbox. Nothing is sent from inside the trigger, so an
--      import or an approval never waits on, or fails because of, Buzz.
--   2. Every 15 minutes pg_cron runs activity.post_digest(). Once nothing new
--      has arrived for 10 minutes (so a running import is reported once, not
--      in pieces), it writes one summary and posts it to the Buzz webhook
--      with pg_net, then marks those rows posted.
--   3. Changes that cancel out inside one digest (added then removed, or put
--      on the map then held back) are reported as their final state.
--
-- The webhook URL and secret live in Supabase Vault, never in this file:
--   buzz_activity_webhook_url, buzz_activity_webhook_secret.
-- Until both exist the digest does nothing and the outbox simply fills.
--
-- History is not replayed: only changes after this migration are reported.
-- The activity schema is not exposed to the API and has no grants to anon
-- or authenticated.

create extension if not exists pg_net;
create extension if not exists pg_cron;

create schema if not exists activity;
revoke all on schema activity from public;

create table if not exists activity.outbox (
  id          bigint generated always as identity primary key,
  happened_at timestamptz not null default now(),
  kind        text not null check (kind in (
                'researcher_added', 'researcher_removed',
                'institution_added', 'institution_removed',
                'work_published', 'work_held_back')),
  subject_id  text not null,
  label       text not null,
  posted_at   timestamptz,
  request_id  bigint
);
create index if not exists outbox_unposted on activity.outbox (id) where posted_at is null;
revoke all on activity.outbox from public;

comment on table activity.outbox is
  'One row per change to the public map data, waiting to be summarised into the DCI Map Committee channel on Buzz. posted_at is set when a digest containing it was sent; request_id is the pg_net request.';

-- ------------------------------------------------------------------ triggers

create or replace function activity.record_researcher() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.duplicate_of_id is null then
    insert into activity.outbox (kind, subject_id, label)
    values ('researcher_added', new.id::text, new.name);
  elsif tg_op = 'DELETE' and old.duplicate_of_id is null then
    insert into activity.outbox (kind, subject_id, label)
    values ('researcher_removed', old.id::text, old.name);
  end if;
  return null;
end $$;

create or replace function activity.record_entity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.duplicate_of_id is null then
    insert into activity.outbox (kind, subject_id, label)
    values ('institution_added', new.id, new.name);
  elsif tg_op = 'DELETE' and old.duplicate_of_id is null then
    insert into activity.outbox (kind, subject_id, label)
    values ('institution_removed', old.id, old.name);
  end if;
  return null;
end $$;

-- A publication counts as on the map when visibility = 'public'.
create or replace function activity.record_work() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.visibility = 'public' then
      insert into activity.outbox (kind, subject_id, label)
      values ('work_published', new.id::text, new.title);
    end if;
  elsif tg_op = 'UPDATE' and new.visibility is distinct from old.visibility then
    if new.visibility = 'public' then
      insert into activity.outbox (kind, subject_id, label)
      values ('work_published', new.id::text, new.title);
    elsif old.visibility = 'public' then
      insert into activity.outbox (kind, subject_id, label)
      values ('work_held_back', new.id::text, new.title);
    end if;
  end if;
  return null;
end $$;

revoke all on function activity.record_researcher() from public;
revoke all on function activity.record_entity() from public;
revoke all on function activity.record_work() from public;

drop trigger if exists zz_activity_researchers on public.researchers;
create trigger zz_activity_researchers
  after insert or delete on public.researchers
  for each row execute function activity.record_researcher();

drop trigger if exists zz_activity_entities on public.entities;
create trigger zz_activity_entities
  after insert or delete on public.entities
  for each row execute function activity.record_entity();

drop trigger if exists zz_activity_works on public.works;
create trigger zz_activity_works
  after insert or update of visibility on public.works
  for each row execute function activity.record_work();

-- ------------------------------------------------------------------ digest

-- The message for a set of outbox rows, or null when they net out to nothing.
create or replace function activity.compose(p_ids bigint[]) returns text
language sql stable security definer set search_path = '' as $$
  with ev as (
    select o.*, split_part(o.kind, '_', 1) as family
    from activity.outbox o where o.id = any(p_ids)
  ),
  net as (
    select family, subject_id,
           (array_agg(kind  order by id))[1]      as first_kind,
           (array_agg(kind  order by id desc))[1] as last_kind,
           (array_agg(label order by id desc))[1] as label
    from ev group by family, subject_id
  ),
  final as (
    select last_kind as kind, label from net
    where not (first_kind like '%\_added' and last_kind like '%\_removed')
  ),
  sections as (
    select kind, count(*) as n,
           string_agg(
             case when kind like 'work%' then '"' || left(label, 90) || case when length(label) > 90 then '...' else '' end || '"'
                  else label end,
             case when kind like 'work%' then '; ' else ', ' end
             order by label)
             filter (where rn <= 8) as names
    from (select kind, label, row_number() over (partition by kind order by label) as rn from final) f
    group by kind
  ),
  lines as (
    select case kind
             when 'researcher_added'    then 1
             when 'institution_added'   then 2
             when 'work_published'      then 3
             when 'work_held_back'      then 4
             when 'researcher_removed'  then 5
             when 'institution_removed' then 6 end as ord,
           case kind
             when 'researcher_added'    then 'Researchers added'
             when 'institution_added'   then 'Institutions added'
             when 'work_published'      then 'Publications added to the map'
             when 'work_held_back'      then 'Publications held back for review'
             when 'researcher_removed'  then 'Researchers removed'
             when 'institution_removed' then 'Institutions removed' end
           || ' (' || n || '): ' || names
           || case when n > 8 then ', and ' || (n - 8) || ' more' else '' end as line
    from sections
  )
  select case when count(*) = 0 then null else
    'The map''s data changed:' || chr(10)
    || string_agg('- ' || line, chr(10) order by ord) || chr(10) || chr(10)
    || 'See the map at https://dci-global-research-map.vercel.app'
  end
  from lines;
$$;

create or replace function activity.post_digest() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_url    text;
  v_secret text;
  v_ids    bigint[];
  v_msg    text;
  v_req    bigint;
begin
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'buzz_activity_webhook_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'buzz_activity_webhook_secret';
  if v_url is null or v_secret is null then
    return 'not configured: add buzz_activity_webhook_url and buzz_activity_webhook_secret to Vault';
  end if;

  -- Wait for a quiet spell so one import produces one message.
  if exists (select 1 from activity.outbox
             where posted_at is null and happened_at > now() - interval '10 minutes') then
    return 'waiting: changes are still arriving';
  end if;

  select array_agg(id order by id) into v_ids from activity.outbox where posted_at is null;
  if v_ids is null then
    return 'nothing to post';
  end if;

  v_msg := activity.compose(v_ids);
  if v_msg is not null then
    select net.http_post(
             url     := v_url,
             body    := jsonb_build_object('message', v_msg),
             headers := jsonb_build_object('Content-Type', 'application/json',
                                           'x-webhook-secret', v_secret),
             timeout_milliseconds := 10000)
      into v_req;
  end if;

  update activity.outbox set posted_at = now(), request_id = v_req where id = any(v_ids);
  return case when v_msg is null then 'changes cancelled out; nothing posted'
              else 'posted ' || array_length(v_ids, 1) || ' changes' end;
end $$;

revoke all on function activity.compose(bigint[]) from public;
revoke all on function activity.post_digest() from public;

-- Did the posts arrive? pg_net keeps responses for about six hours.
create or replace view activity.deliveries as
  select o.request_id, min(o.posted_at) as posted_at, count(*) as changes,
         r.status_code, r.error_msg
  from activity.outbox o
  left join net._http_response r on r.id = o.request_id
  where o.request_id is not null
  group by o.request_id, r.status_code, r.error_msg
  order by min(o.posted_at) desc;
revoke all on activity.deliveries from public;

-- ------------------------------------------------------------------ schedule

select cron.unschedule(jobid) from cron.job where jobname = 'buzz-activity-digest';
select cron.schedule('buzz-activity-digest', '*/15 * * * *', $cron$select activity.post_digest()$cron$);

-- ------------------------------------------------------------------ rollback
-- To turn the feed off without losing anything:
--   select cron.unschedule('buzz-activity-digest');
-- To remove it entirely:
--   select cron.unschedule('buzz-activity-digest');
--   drop trigger zz_activity_researchers on public.researchers;
--   drop trigger zz_activity_entities on public.entities;
--   drop trigger zz_activity_works on public.works;
--   drop schema activity cascade;
