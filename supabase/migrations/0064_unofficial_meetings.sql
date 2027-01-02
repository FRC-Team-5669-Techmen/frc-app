-- ============================================================
-- 0064_unofficial_meetings.sql -- a meeting that was not official counts for
-- no one's standing (ledger: docs/prompt-ledger/entries/project-thread-amfmx2.md).
--
-- WHY. Mr. Pina, 2026-12-16: "techman standing is misled. last two meeting
-- times were not official". The 80 percent meeting rule counted every event
-- of kind 'meeting' (`_standing_meeting_details`, 0048), so the Team meeting
-- rows of Fri Dec 11 and Tue Dec 15 counted against every member who was not
-- there, and so would the Wed Jan 6 and Thu Jan 7 daily meetings, which their
-- own notes call not mandatory. There was no way to say "this meeting does
-- not count" short of deleting it from the schedule. `events.mandatory` is
-- not that switch: on a meeting it makes an absence emergency-only
-- (request_absence, 0025), so it cannot be set on the ordinary Tue/Fri
-- meetings.
--
-- WHAT IT ADDS.
--   * events.official, default true. A meeting with official = false is left
--     out of every standing count: the month percent, the weekly miss check
--     on probation, My standing, Team standing and the evidence view, all of
--     which read `_standing_meeting_details`.
--   * events_official_guard: only staff (or the server) set it. A member
--     holding the events.create permission adds and edits their own events
--     directly, so without this a student could mark their own meeting as
--     not counting. Their writes keep the old value (true on insert).
--   * staff_set_meeting_official(event, official): the staff switch, used by
--     the schedule's edit form and so reached by the Techmen connector.
--   * The four rows above set to official = false.
--
-- Nothing judged is rewritten: every daily standing run since 2026-11-02 was
-- held (rolled back), so no December month or week row exists to correct.
--
-- Idempotent. NEEDS: 0048 (_standing_meeting_details), 0054
-- (security_watch_wrap_all).
--
-- TO UNDO:
--   paste _standing_meeting_details from 0048 again;
--   drop function if exists public.staff_set_meeting_official(uuid, boolean);
--   drop function if exists public.staff_set_meeting_official__unwatched(uuid, boolean);
--   drop trigger if exists events_official_guard on public.events;
--   drop function if exists public._events_official_guard();
--   alter table public.events drop column if exists official;
-- ============================================================

do $pre$
begin
  if to_regprocedure('public._standing_meeting_details(uuid,date,date)') is null then raise exception '0064 needs 0048 (_standing_meeting_details)'; end if;
  if to_regprocedure('public.security_watch_wrap_all()') is null then raise exception '0064 needs 0054 (security_watch_wrap_all)'; end if;
end
$pre$;

alter table public.events add column if not exists official boolean not null default true;
comment on column public.events.official is
  'false: an unofficial meeting, left out of every standing count (0064). Staff only.';

-- Only staff, or the server with no session, change it.
create or replace function public._events_official_guard()
returns trigger language plpgsql security definer set search_path = public
as $fn$
begin
  if auth.uid() is not null and not public.is_staff() then
    if tg_op = 'INSERT' then
      new.official := true;
    else
      new.official := old.official;
    end if;
  end if;
  return new;
end;
$fn$;
revoke all on function public._events_official_guard() from public, anon, authenticated, service_role;

drop trigger if exists events_official_guard on public.events;
create trigger events_official_guard before insert or update on public.events
  for each row execute function public._events_official_guard();

-- Does: Mark a team meeting as official or not; an unofficial meeting counts for no one's attendance standing.
create or replace function public.staff_set_meeting_official(p_event uuid, p_official boolean)
returns jsonb language plpgsql security definer set search_path = public
as $fn$
declare v public.events;
begin
  if not public.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  if p_official is null then raise exception 'Say whether the meeting is official' using errcode = '22023'; end if;
  update public.events set official = p_official, updated_at = now()
   where id = p_event returning * into v;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', v.id, 'title', v.title, 'kind', v.kind, 'starts_at', v.starts_at, 'official', v.official);
end;
$fn$;
revoke all on function public.staff_set_meeting_official(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.staff_set_meeting_official(uuid, boolean) to authenticated;

-- 0048's body, plus `and e.official`.
create or replace function public._standing_meeting_details(p_member uuid, p_from date, p_to date)
returns table (event_id uuid, title text, starts_at timestamptz, ends_at timestamptz,
  scan text, source text, source_id uuid, source_at timestamptz, geo_ok boolean, manual boolean,
  excused boolean, on_break boolean, suspended boolean, recorded boolean)
language sql stable security definer set search_path = public
as $fn$
  select e.id, e.title, e.starts_at, e.ends_at, hit.scan, hit.source, hit.source_id, hit.source_at, hit.geo_ok, hit.manual,
    public._absence_excused(p_member, e.id, e.starts_at),
    exists (select 1 from public.team_weeks w where w.kind = 'break' and w.week_start = date_trunc('week', public._la_date(e.starts_at))::date),
    public._member_suspended(p_member, public._la_date(e.starts_at)),
    public._meeting_recorded(e.id, e.starts_at, e.ends_at)
  from public.events e
  left join lateral (
    select x.* from (
      select 'present'::text as scan, 'session_at_start'::text as source, a.id as source_id,
        a.event_time as source_at, a.geo_ok, coalesce(a.manual_entry, false) as manual
      from public.attendance_events a
      where a.user_id = p_member and a.type = 'in' and a.event_time <= e.starts_at
        and public._session_open_at(p_member, e.starts_at)
        and a.id = (select z.id from public.attendance_events z where z.user_id = p_member and z.event_time <= e.starts_at order by z.event_time desc, z.id desc limit 1)
      union all
      select case when a.event_time <= e.starts_at + interval '15 minutes' then 'present' else 'late' end,
        'attendance_in', a.id, a.event_time, a.geo_ok, coalesce(a.manual_entry, false)
      from public.attendance_events a where a.user_id = p_member and a.type = 'in'
        and a.event_time >= e.starts_at and a.event_time <= e.ends_at
      union all
      -- A scan explicitly linked to this meeting remains evidence if its time moves.
      select mc.status, 'meeting_checkin', mc.event_id, mc.scanned_at, null::boolean, false
      from public.meeting_checkins mc where mc.member_id = p_member and mc.event_id = e.id
    ) x order by (x.scan = 'present') desc, x.source_at, x.source_id limit 1
  ) hit on true
  where e.kind = 'meeting' and e.official and e.ends_at < now() and public._la_date(e.starts_at) between p_from and p_to;
$fn$;
revoke execute on function public._standing_meeting_details(uuid,date,date) from public, anon, authenticated, service_role;

-- The meetings Mr. Pina said were not official (Dec 11, Dec 15), and the two
-- daily meetings whose notes say not mandatory (Jan 6, Jan 7). Ids from the
-- live schedule on 2026-12-17; a missing id is a no-op.
update public.events set official = false
 where kind = 'meeting' and official
   and id in ('85da0cc5-2ab1-451f-8e63-dee89aad0e74',   -- Team meeting, Fri Dec 11 2026
              '7a6bb02b-35d2-4f48-906f-e0fe43b1ccee',   -- Team meeting, Tue Dec 15 2026
              'dd9113db-0582-40ed-8ffa-fd65be7ed326',   -- Team meeting, Wed Jan 6 2027 (not mandatory)
              'b36fcb5f-c4d3-4c78-97b7-8f2c19961074');  -- Team meeting, Thu Jan 7 2027 (not mandatory)

select public.security_watch_wrap_all();
