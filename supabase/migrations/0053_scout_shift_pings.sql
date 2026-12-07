-- ============================================================
-- 0053_scout_shift_pings: a push when a scout's shift is about to start and
-- when it is over, counted in matches (ledger 0037). Needs 0030 (the shared
-- current match, public.scouting_now), 0024 (_push_one) and 0043 (the
-- reminder ledger, public.schedule_reminders_sent).
--
-- WHY. Mr. Pina's standing direction for scouting: "as automated as possible
-- with smooth overrides", one scout per robot every match. Plan it for me
-- already builds the shifts and the Now panel already knows the match on the
-- field; nothing told a scout their shift was coming unless they had the page
-- open. Research (docs/history/scout-shift-pings-0037.md): The Blue Alliance
-- sends "upcoming match" when match N-2 posts its score, and Nexus calls teams
-- at Now queuing and On deck, two matches out. So the start ping goes out 2
-- matches before a shift (a lead may set 1 to 4 per event), never by clock.
--
-- WHAT THIS DOES.
--   public.scouting_now gains: field_match / field_via / field_at (the match
--       on the field as the live feeds last saw it), ping_lead (1 to 4,
--       default 2), pings_on (default on), meet_at (where scouts sit, a short
--       note a lead types) and tba_key (the event's Blue Alliance key, so the
--       Nexus webhook can find the row). Still RLS on, no policy, no client
--       privilege: read and written only through the functions below.
--   public.scouting_pings_get(p_event)   anyone who may scout: the settings
--       and the last field match.
--   public.scouting_ping_settings_set(p_event, p_on, p_lead, p_meet_at)
--       scouting managers only (writeVia, so the connector has it): pings on
--       or off, the lead in matches, where to sit ('' clears it; null keeps).
--   public.scouting_field_seen(p_event, p_match, p_via, p_key)   any scout's
--       open Now panel reports the field match it sees (Nexus or The Blue
--       Alliance). Forward only for scouts. A non-manager may move it at
--       most 3 past the current match, unless nobody has reported for 15
--       minutes, so one student cannot fire everyone's pings early. A
--       scouting manager's report is taken as sent, forward or back: that is
--       the override when a bad report pushed the field too far (the panel's
--       "Move pings back" button). Only during the event (a day either side).
--   public.scouting_field_push(p_key, p_match, p_via)   service role only:
--       api/nexus-webhook.js, when Nexus pushes the field queue, with nobody's
--       browser open. Forward only.
--   public.scouting_shift_pings_run(p_now)   pg_cron only. For every event
--       running today with pings on and activity in the last 6 hours, the
--       current match is greatest(lead's number, field match) (the same rule
--       as shifts.effectiveNow). Each scout's assigned qualification matches
--       are split into shifts wherever the gap is wider than lead + 2. A
--       shift's start ping is due while the current match is from start -
--       lead to start; its end ping while it is end + 1 or end + 2. One push
--       each, ever (keys in schedule_reminders_sent), through _push_one with
--       category scout_shift (a member turns it off in Notifications), which
--       does nothing while push is not deployed. Returns how many it sent.
--       THE SAME TIMING IS src/scouting/shiftPings.js (the Now panel's in-app
--       notice); tests/scouting-shift-pings.test.js holds the numbers equal.
--   scouting_private.qual_number(text)   the qualification number in a match
--       key (2026cabl_qm12, qm12, Q12, 12), as shifts.matchNumber reads it.
--   cron 'scout-shift-pings'   every minute, where pg_cron exists.
--
-- TO UNDO: select cron.unschedule('scout-shift-pings'); drop function
-- public.scouting_shift_pings_run(timestamptz), public.scouting_field_push(text,
-- integer,text), public.scouting_field_seen(uuid,integer,text,text),
-- public.scouting_ping_settings_set(uuid,boolean,integer,text),
-- public.scouting_pings_get(uuid), scouting_private.qual_number(text); alter
-- table public.scouting_now drop column field_match, drop column field_via,
-- drop column field_at, drop column ping_lead, drop column pings_on, drop
-- column meet_at, drop column tba_key. Rows in schedule_reminders_sent keyed
-- 'scoutshift:%' may be deleted or left.
-- ============================================================

do $prereq$
begin
  if to_regclass('public.scouting_now') is null then raise exception '0053 needs 0030_scouting_shifts_super.sql applied first'; end if;
  if to_regprocedure('public._push_one(uuid,text,text,text,text,text,text)') is null then raise exception '0053 needs 0024_feedback_inbox.sql applied first'; end if;
  if to_regclass('public.schedule_reminders_sent') is null then raise exception '0053 needs 0043_my_schedule.sql applied first'; end if;
end
$prereq$;

alter table public.scouting_now add column if not exists field_match integer check (field_match between 1 and 999);
alter table public.scouting_now add column if not exists field_via text check (field_via in ('nexus', 'tba'));
alter table public.scouting_now add column if not exists field_at timestamptz;
alter table public.scouting_now add column if not exists ping_lead integer not null default 2 check (ping_lead between 1 and 4);
alter table public.scouting_now add column if not exists pings_on boolean not null default true;
alter table public.scouting_now add column if not exists meet_at text check (length(meet_at) between 1 and 120);
alter table public.scouting_now add column if not exists tba_key text check (tba_key ~ '^20[0-9]{2}[a-z0-9]{1,16}$');
create index if not exists scouting_now_tba_key_idx on public.scouting_now (tba_key) where tba_key is not null;
-- 0030 already revoked every client privilege; said again because a column
-- added to a table keeps whatever table grant exists.
revoke all on table public.scouting_now from public, anon, authenticated;

-- shifts.matchNumber in SQL: the key forms provenance.canonicalMatchKey accepts.
create or replace function scouting_private.qual_number(p_key text)
returns integer language sql immutable set search_path = pg_catalog as $fn$
  select (regexp_match(lower(btrim(coalesce(p_key, ''))), '^(?:[0-9]{4}[a-z0-9]+_qm|qm|q)?\s*0*([1-9][0-9]{0,2})$'))[1]::integer
$fn$;
revoke all on function scouting_private.qual_number(text) from public, anon, authenticated;
grant execute on function scouting_private.qual_number(text) to service_role;

create or replace function scouting_private.pings_json(r public.scouting_now)
returns jsonb language sql stable set search_path = pg_catalog as $fn$
  select jsonb_build_object('event_id', r.event_id, 'field_match', r.field_match, 'field_via', r.field_via, 'field_at', r.field_at,
    'ping_lead', coalesce(r.ping_lead, 2), 'pings_on', coalesce(r.pings_on, true), 'meet_at', r.meet_at, 'tba_key', r.tba_key)
$fn$;
revoke all on function scouting_private.pings_json(public.scouting_now) from public, anon, authenticated;

-- Does: Read an event's scouting shift ping settings and the last field match the app saw.
create or replace function public.scouting_pings_get(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog as $fn$
declare r public.scouting_now;
begin
 if not scouting_private.caller_access() then raise exception using errcode='42501',message='Scouting is available to approved student and staff accounts.'; end if;
 select * into r from public.scouting_now where event_id = p_event;
 if not found then return jsonb_build_object('event_id', p_event, 'field_match', null, 'field_via', null, 'field_at', null, 'ping_lead', 2, 'pings_on', true, 'meet_at', null, 'tba_key', null); end if;
 return scouting_private.pings_json(r);
end
$fn$;

-- Does: Turn scouting shift pings on or off for an event, set how many matches ahead they go out, and where scouts sit.
create or replace function public.scouting_ping_settings_set(p_event uuid, p_on boolean default null, p_lead integer default null, p_meet_at text default null)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog as $fn$
declare r public.scouting_now; v_meet text := nullif(btrim(p_meet_at), '');
begin
 if not scouting_private.can_manage(p_event) then raise exception using errcode='42501',message='Only scouting managers can change shift pings.'; end if;
 if not exists(select 1 from public.events where id=p_event and kind in ('competition','training')) then raise exception using errcode='22023',message='Choose a competition or training event.'; end if;
 if p_on is null and p_lead is null and p_meet_at is null then raise exception using errcode='22023',message='Change something: on or off, the lead, or where scouts sit.'; end if;
 if p_lead is not null and p_lead not between 1 and 4 then raise exception using errcode='22023',message='Pings go out 1 to 4 matches ahead.'; end if;
 if v_meet is not null and length(v_meet) > 120 then raise exception using errcode='22023',message='Where scouts sit is 120 characters at most.'; end if;
 insert into public.scouting_now(event_id, pings_on, ping_lead, meet_at)
  values (p_event, coalesce(p_on, true), coalesce(p_lead, 2), v_meet)
 on conflict (event_id) do update set
  pings_on = coalesce(p_on, scouting_now.pings_on),
  ping_lead = coalesce(p_lead, scouting_now.ping_lead),
  meet_at = case when p_meet_at is null then scouting_now.meet_at else v_meet end
 returning * into r;
 return scouting_private.pings_json(r);
end
$fn$;

-- Does: Report the qualification match on the field (from Nexus or The Blue Alliance) so scouts' shift pings follow it; a scouting lead's report also moves it back after a bad one.
create or replace function public.scouting_field_seen(p_event uuid, p_match integer, p_via text, p_key text default null)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog as $fn$
declare r public.scouting_now; v_cur integer; v_manager boolean;
begin
 if not scouting_private.caller_access() then raise exception using errcode='42501',message='Scouting is available to approved student and staff accounts.'; end if;
 if not exists(select 1 from public.events where id=p_event and kind in ('competition','training')
                and now() between starts_at - interval '1 day' and coalesce(ends_at, starts_at) + interval '1 day') then
  raise exception using errcode='22023',message='The field match is reported only while the event is on.';
 end if;
 if p_match is null or p_match not between 1 and 999 then raise exception using errcode='22023',message='A match number is 1 to 999.'; end if;
 if p_via is null or p_via not in ('nexus','tba') then raise exception using errcode='22023',message='The field match comes from Nexus or The Blue Alliance.'; end if;
 if p_key is not null and p_key !~ '^20[0-9]{2}[a-z0-9]{1,16}$' then raise exception using errcode='22023',message='That is not a Blue Alliance event key.'; end if;
 v_manager := scouting_private.can_manage(p_event);
 insert into public.scouting_now(event_id) values (p_event) on conflict (event_id) do nothing;
 select * into r from public.scouting_now where event_id = p_event for update;
 if r.tba_key is null or (v_manager and p_key is not null) then r.tba_key := coalesce(p_key, r.tba_key); end if;
 v_cur := greatest(r.match_number, coalesce(r.field_match, 0));
 if p_match > coalesce(r.field_match, 0) or v_manager then
  if not v_manager and v_cur > 0 and p_match > v_cur + 3 and coalesce(r.field_at, '-infinity') > now() - interval '15 minutes' then
   raise exception using errcode='22023',message='That is more than 3 matches past the field. A scouting lead can move it.';
  end if;
  r.field_match := p_match; r.field_via := p_via; r.field_at := now();
 end if;
 update public.scouting_now set field_match = r.field_match, field_via = r.field_via, field_at = r.field_at, tba_key = r.tba_key
  where event_id = p_event returning * into r;
 return scouting_private.pings_json(r);
end
$fn$;

create or replace function public.scouting_field_push(p_key text, p_match integer, p_via text default 'nexus')
returns integer language plpgsql volatile security definer set search_path = pg_catalog as $fn$
declare n integer;
begin
 if p_key is null or p_key !~ '^20[0-9]{2}[a-z0-9]{1,16}$' or p_match is null or p_match not between 1 and 999 or p_via not in ('nexus','tba') then return 0; end if;
 update public.scouting_now n0 set field_match = p_match, field_via = p_via, field_at = now()
  where n0.tba_key = p_key and coalesce(n0.field_match, 0) < p_match
    and exists(select 1 from public.events e where e.id = n0.event_id and now() between e.starts_at - interval '1 day' and coalesce(e.ends_at, e.starts_at) + interval '1 day');
 get diagnostics n = row_count;
 return n;
end
$fn$;

create or replace function public.scouting_shift_pings_run(p_now timestamptz default now())
returns integer language plpgsql volatile security definer set search_path = pg_catalog as $fn$
declare v_n integer := 0; ev record; s record; v_title text; v_body text; v_away integer;
begin
 for ev in
  select n0.event_id, greatest(n0.match_number, coalesce(n0.field_match, 0)) as cur, n0.ping_lead as lead, n0.meet_at
    from public.scouting_now n0 join public.events e on e.id = n0.event_id
   where n0.pings_on and e.kind in ('competition','training')
     and p_now between e.starts_at - interval '1 day' and coalesce(e.ends_at, e.starts_at) + interval '1 day'
     and greatest(n0.updated_at, coalesce(n0.field_at, '-infinity')) >= p_now - interval '6 hours'
     and greatest(n0.match_number, coalesce(n0.field_match, 0)) >= 1
 loop
  for s in
   with a as (
    select (r.payload->>'assignee') as member, scouting_private.qual_number(r.match_key) as n, r.team_number,
           (r.payload->>'role') = 'super' as sup, r.payload->>'alliance' as alliance
      from public.scouting_records r
     where r.event_id = ev.event_id and r.kind = 'assignment' and coalesce(r.payload->>'status','') <> 'cancelled'
       and (r.payload->>'assignee') ~ '^[0-9a-f-]{36}$'
   ), m as (select distinct member, n from a where n is not null),
   g as (select member, n, case when n - lag(n) over (partition by member order by n) <= ev.lead + 2 then 0 else 1 end as brk from m),
   k as (select member, n, sum(brk) over (partition by member order by n) as sid from g),
   sh as (select member, sid, min(n) as st, max(n) as en from k group by member, sid)
   select sh.member::uuid as member, sh.st, sh.en,
          (select min(x.st) from sh x where x.member = sh.member and x.st > sh.en) as next_st,
          case when ev.cur between sh.st - ev.lead and sh.st then 'start' when ev.cur between sh.en + 1 and sh.en + 2 then 'end' end as kind,
          (select case when bool_or(a.sup) then 'super scout' || coalesce(', ' || max(a.alliance) filter (where a.sup) || ' alliance', '')
                       else string_agg('team ' || a.team_number, '; ' order by a.team_number) end
             from a where a.member = sh.member and a.n = sh.st) as first_job
     from sh
  loop
   continue when s.kind is null;
   insert into public.schedule_reminders_sent(key)
    values ('scoutshift:' || s.kind || ':' || ev.event_id || ':' || s.member || ':' || case s.kind when 'start' then s.st else s.en end)
    on conflict do nothing;
   continue when not found;
   if s.kind = 'start' then
    v_away := s.st - ev.cur;
    v_title := case when v_away <= 0 then 'Scouting now: Q' || s.st
                    else 'Scouting in ' || v_away || case when v_away = 1 then ' match' else ' matches' end || ': Q' || s.st end;
    v_body := 'First: ' || coalesce(s.first_job, 'your robot') || '. Your shift is '
              || case when s.st = s.en then 'Q' || s.st else 'Q' || s.st || ' to Q' || s.en end || '.'
              || coalesce(' Sit: ' || ev.meet_at || '.', '');
   else
    v_title := 'Scouting shift done';
    v_body := 'You finished ' || case when s.st = s.en then 'Q' || s.st else 'Q' || s.st || ' to Q' || s.en end || '. '
              || coalesce('Next shift: Q' || s.next_st || '.', 'No more shifts for you yet.');
   end if;
   perform public._push_one(s.member, 'scout_shift', 'scout_shift_' || s.kind, ev.event_id || ':' || case s.kind when 'start' then s.st else s.en end,
                            v_title, v_body, '/scouting/' || ev.event_id);
   v_n := v_n + 1;
  end loop;
 end loop;
 return v_n;
end
$fn$;

revoke all on function public.scouting_pings_get(uuid), public.scouting_ping_settings_set(uuid,boolean,integer,text),
  public.scouting_field_seen(uuid,integer,text,text) from public, anon;
grant execute on function public.scouting_pings_get(uuid), public.scouting_ping_settings_set(uuid,boolean,integer,text),
  public.scouting_field_seen(uuid,integer,text,text) to authenticated, service_role;
revoke all on function public.scouting_field_push(text,integer,text), public.scouting_shift_pings_run(timestamptz) from public, anon, authenticated;
grant execute on function public.scouting_field_push(text,integer,text), public.scouting_shift_pings_run(timestamptz) to service_role;

do $cron$
begin
  if to_regnamespace('cron') is not null then
    perform cron.unschedule('scout-shift-pings') where exists (select 1 from cron.job where jobname = 'scout-shift-pings');
    perform cron.schedule('scout-shift-pings', '* * * * *', $c$ select public.scouting_shift_pings_run() $c$);
  end if;
end
$cron$;
