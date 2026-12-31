-- ============================================================
-- 0069_fll_hours_paths.sql -- FLL (volunteer) hours, end to end
-- (ledger: docs/prompt-ledger/entries/project-thread-c8fq4w-fll.md).
--
-- WHY. Mr. Pina, 2026-12-31: "fll/volunteer hours also stright up dont work
-- reliebly." Four faults, all in the database:
--   1. switch_to_fll was staff only (0046), so a student with FRC hours open
--      was refused at the FLL tag until a mentor approved their sign-out. FRC
--      starts at 3:10 and FLL at 4:30 every Friday, so it hit everyone. The
--      handbook (Section 7) says the opposite: "scan and choose Switch to FLL.
--      The build session ends there and counts." This puts the handbook back,
--      still with a work note, and still for approved members only.
--   2. A direct self OUT on a build session stays refused; only the switch,
--      inside its own transaction, may close one.
--   3. _volunteer_hours (the letter's 10 volunteer hours) counted sessions a
--      mentor voided or has not reviewed, which My Hours leaves out.
--   4. The daily check takes an FLL mentor off a team after two weeks with no
--      FLL session, and counted weeks when FLL did not meet. A posted break
--      week, or two weeks in which nobody had an FLL session, no longer counts.
-- It also prints counts only (never a name) to the Migrate log.
--
-- TO UNDO: re-paste switch_to_fll from 0046, attendance_events_self_out_guard
-- from 0066 and _volunteer_hours from 0048; replace ' and
-- public._fll_weeks_held(wk)' with '' in _standing_evaluate_run; then
--   drop function if exists public._fll_weeks_held(date);
--   select public.security_watch_wrap_all();
-- No table, column or row changes.
-- ============================================================

do $pre$
begin
  if to_regprocedure('public._close_stale_session(uuid)') is null then raise exception '0069 needs 0066 (_close_stale_session)'; end if;
  if to_regclass('public.fll_mentors') is null then raise exception '0069 needs 0015 (fll_mentors)'; end if;
  if to_regprocedure('public._pause_seconds(jsonb,timestamptz,timestamptz)') is null then raise exception '0069 needs 0048 (_pause_seconds)'; end if;
end
$pre$;

create or replace function public.attendance_events_self_out_guard()
returns trigger language plpgsql security definer set search_path = public
as $fn$
declare v_last record;
begin
  if auth.uid() is null or new.user_id <> auth.uid() then return new; end if;
  -- The stale close below writes its own OUT inside this transaction only. A
  -- client cannot set this: set_config is not exposed (as app.signout_switch, 0014).
  if current_setting('app.stale_close', true) = 'on' then return new; end if;
  -- Serialize self attendance and approval for this member, including two tabs.
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 4614));
  select id,type,category,event_time into v_last from public.attendance_events
    where user_id=new.user_id order by event_time desc,id desc limit 1;
  if new.type='in' then
    if not public.is_staff() and v_last.type='in' then
      -- The app's one "checked in" rule (src/attendanceState.js currentStatus):
      -- an IN from today in Los Angeles, or inside 12 hours, is open.
      if public._la_date(v_last.event_time) = public._la_today()
         or now() - v_last.event_time <= interval '12 hours' then
        raise exception 'Your session is already open. Keep breaks inside it.' using errcode='22023';
      end if;
      perform public._close_stale_session(v_last.id);
    end if;
    return new;
  end if;
  if new.type <> 'out' then return new; end if;
  -- Historical staff corrections already require an audited reason.
  if public.is_staff() and coalesce(new.manual_entry,false) then return new; end if;
  if new.note is null or length(btrim(new.note)) not between 3 and 1000 then
    raise exception 'Write a short note of what you did' using errcode='22023';
  end if;
  if public.is_staff() then return new; end if;
  if v_last.type='in' and coalesce(v_last.category,'build')='volunteer' then return new; end if;
  -- Moving to FLL (switch_to_fll) is not leaving: it sets this for its one OUT.
  if current_setting('app.signout_switch', true) = 'on' then return new; end if;
  raise exception 'Sign-outs need approval: scan out and leave a note' using errcode='42501';
end $fn$;
revoke all on function public.attendance_events_self_out_guard() from public, anon, authenticated;

-- 0054 may have left 0046's body beside its wrapper; this replaces both.
do $drop$
begin
  if to_regprocedure('public.switch_to_fll__unwatched(text,boolean,text)') is not null then
    drop function public.switch_to_fll(text,boolean,text);
    drop function public.switch_to_fll__unwatched(text,boolean,text);
  end if;
end
$drop$;

-- Does: Ends your open FRC session with a work note, with credit, and starts FLL volunteer hours in the same step.
create or replace function public.switch_to_fll(p_location text,p_geo_ok boolean,p_note text default null)
returns uuid language plpgsql security definer set search_path = public
as $fn$
declare v_uid uuid := auth.uid(); v_last record; v_in uuid; v_at timestamptz;
begin
  if v_uid is null or not exists (select 1 from public.profiles where id=v_uid and approved) then
    raise exception 'Only approved members can start FLL hours' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text,4614));
  select id,type,category,event_time into v_last from public.attendance_events
    where user_id=v_uid order by event_time desc,id desc limit 1;
  if v_last.id is null or v_last.type <> 'in' or coalesce(v_last.category,'build')='volunteer' then
    raise exception 'No build session to switch from' using errcode='P0002';
  end if;
  -- A session left open from an earlier day was forgotten, not worked until
  -- now: it closes for review, as a plain scan does (0066).
  if public._la_date(v_last.event_time) <> public._la_today()
     and now() - v_last.event_time > interval '12 hours' then
    perform public._close_stale_session(v_last.id);
    v_at := now();
  else
    v_at := greatest(now(),v_last.event_time+interval '1 millisecond');
    -- The self-OUT trigger validates the note.
    perform set_config('app.signout_switch','on',true);
    insert into public.attendance_events(user_id,type,location,method,event_time,note)
      values(v_uid,'out',coalesce(p_location,'fll-room'),'nfc',v_at,btrim(p_note));
    perform set_config('app.signout_switch','off',true);
  end if;
  insert into public.attendance_events(user_id,type,location,method,category,geo_ok,event_time)
    values(v_uid,'in',coalesce(p_location,'fll-room'),'nfc','volunteer',p_geo_ok,v_at+interval '1 millisecond') returning id into v_in;
  update public.signout_requests set status='withdrawn',decided_at=now(),reason='Switched to FLL. The FRC session ended there.'
    where member_id=v_uid and status='pending';
  return v_in;
end $fn$;
revoke all on function public.switch_to_fll(text,boolean,text) from public, anon, authenticated;
grant execute on function public.switch_to_fll(text,boolean,text) to authenticated;

create or replace function public._volunteer_hours(p_member uuid, p_from date)
returns numeric language sql stable security definer set search_path = public
as $fn$
  with ev as (
    select type, event_time, category, pauses, lead(id) over w nid, lead(type) over w ntype, lead(event_time) over w ntime
      from public.attendance_events where user_id = p_member and event_time >= public._la_start(p_from) - interval '1 day'
    window w as (order by event_time, id))
  select coalesce(sum(extract(epoch from least(ntime, event_time + interval '12 hours') - event_time) - public._pause_seconds(pauses,event_time,least(ntime,event_time + interval '12 hours'))) / 3600.0, 0)
       + coalesce((select sum(hours) from public.logged_hours l where l.member_id = p_member and l.status = 'verified'
                     and l.type in ('volunteer', 'volunteering', 'outreach') and l.date >= p_from), 0)
    from ev where type = 'in' and ntype = 'out' and category = 'volunteer' and event_time >= public._la_start(p_from)
     and not exists (select 1 from public.session_reviews r where r.checkout_id = ev.nid and r.status in ('pending', 'voided'));
$fn$;
revoke execute on function public._volunteer_hours(uuid,date) from public, anon, authenticated, service_role;

-- True when both weeks from p_week were ordinary FLL weeks: no posted break
-- week, and at least one FLL session by anyone in each.
create or replace function public._fll_weeks_held(p_week date)
returns boolean language sql stable security definer set search_path = public
as $fn$
  select not exists (select 1 from public.team_weeks w where w.kind = 'break' and w.week_start in (p_week, p_week + 7))
     and (select count(distinct (public._la_date(a.event_time) >= p_week + 7)) = 2 from public.attendance_events a
           where a.type = 'in' and a.category = 'volunteer'
             and a.event_time >= public._la_start(p_week) and a.event_time < public._la_start(p_week + 14));
$fn$;
revoke all on function public._fll_weeks_held(date) from public, anon, authenticated, service_role;

do $fll$
declare d text; f regprocedure; c_find constant text := 'if public._la_date(v_fll.joined_at) <= wk';
begin
  select p.oid::regprocedure into f from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and position(c_find in p.prosrc) > 0;
  if f is null then raise exception '0069: the FLL mentor check was not found'; end if;
  d := pg_get_functiondef(f);
  if position('_fll_weeks_held' in d) = 0 then
    execute replace(d, c_find, c_find || ' and public._fll_weeks_held(wk)');
  end if;
end
$fll$;

-- Counts only, for the Migrate log. Never a name, an id or a note.
do $report$
declare r record; n int;
begin
  for r in
    with ev as (
      select user_id, type, event_time, category, method,
             lead(id) over w nid, lead(type) over w ntype, lead(event_time) over w ntime, lead(method) over w nmethod, lead(category) over w ncat
        from public.attendance_events window w as (partition by user_id order by event_time, id))
    select to_char(date_trunc('month', event_time at time zone 'America/Los_Angeles'), 'YYYY-MM') as mon,
           count(*) as ins, count(distinct user_id) as members,
           count(*) filter (where ntype = 'out' and nmethod is distinct from 'auto_close') as signed_out,
           count(*) filter (where ntype = 'out' and nmethod = 'auto_close') as auto_closed,
           count(*) filter (where ntype = 'in') as second_in, count(*) filter (where ntype is null) as open_now,
           count(*) filter (where exists (select 1 from public.session_reviews v where v.checkout_id = ev.nid and v.status = 'pending')) as waiting,
           count(*) filter (where ntype = 'out' and ntime - event_time < interval '2 minutes') as under_two_min
      from ev where type = 'in' and category = 'volunteer' group by 1 order by 1
  loop
    raise notice '0069 FLL %: % sessions, % members, % signed out, % auto-closed, % ended by a second IN, % open, % waiting for review, % under two minutes',
      r.mon, r.ins, r.members, r.signed_out, r.auto_closed, r.second_in, r.open_now, r.waiting, r.under_two_min;
  end loop;
  select count(*) into n from public.fll_mentors where removed_at is null;
  raise notice '0069 FLL mentors on a team: %', n;
  select count(*) into n from public.fll_mentors where removed_reason = 'two weeks with no FLL session';
  raise notice '0069 FLL mentors taken off by the two-week check, ever: %', n;
  select count(*) into n from public.team_weeks where kind = 'break' and week_start >= date '2026-12-01';
  raise notice '0069 break weeks posted since December 1: %', n;
end
$report$;

do $w$ begin
  if to_regprocedure('public.security_watch_wrap_all()') is not null then perform public.security_watch_wrap_all(); end if;
end $w$;
