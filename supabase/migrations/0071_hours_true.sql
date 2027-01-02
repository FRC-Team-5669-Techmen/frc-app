-- ============================================================
-- 0071_hours_true.sql -- sign-ins and hours that stay true when two phones,
-- two staff or a late approval meet
-- (ledger: docs/prompt-ledger/entries/project-thread-c8fq4w-hours-true.md).
--
-- WHY. A fault hunt before Kickoff (branch codex/hours-true, checked and
-- rebuilt in docs/history/project-thread-c8fq4w-hours-true.md) reproduced six
-- faults that only the database can close:
--   1. _member_hours read events up to 13 hours past the window, so a session
--      whose sign-out was approved later than that counted ZERO toward the
--      weekly hours for its day instead of the capped 12. The pairing now
--      sees every later event; the window still decides which IN counts.
--   2. Staff (leads are staff) could double tap into two INs: the "already
--      open" rule was for non-staff only. It now covers every ordinary scan.
--      Audited corrections (manual_entry, staff tools only) are untouched.
--   3. A staff member's direct sign-out could be written twice, leaving an OUT
--      with no IN. A direct OUT now needs an open session.
--   4. request_signout handed back a request that belonged to an EARLIER
--      session (after a staff correction), and approving it withdrew it
--      instead of signing the member out. A waiting request for another
--      session is withdrawn before a new one is made, under the member lock.
--   5. Quick pulse on /display used staff_add_event, which checks nothing:
--      two staff, or a staff tap after the student's own tag scan, wrote
--      IN, IN. staff_pulse locks the member, compares the last event with the
--      one the screen showed, and refuses when it changed.
--   6. Merging two accounts whose sign-ins overlap silently lost the hours of
--      the session that was interrupted. The merge now stops and names the
--      days; nothing is moved until a person fixes them.
-- Not taken from that hunt: refusing a self IN from an account that is not
-- approved. The app already keeps those accounts off the tag screen, their
-- rows show on no board, and a new refusal on the sign-in path is the thing
-- Mr. Pina asked to be rid of (2026-12-31).
--
-- TO UNDO: re-paste _member_hours from 0048, attendance_events_self_out_guard
-- from 0069 and request_signout from 0014; then
--   drop function if exists public.staff_pulse(uuid,text,uuid);
--   drop function if exists public.staff_pulse__unwatched(uuid,text,uuid);
--   drop function if exists public._merge_attendance_overlap(uuid,uuid);
-- and remove the three lines that call _merge_attendance_overlap from
-- admin_merge_member; then select public.security_watch_wrap_all();
-- No table, column or row changes.
-- ============================================================

do $pre$
begin
  if to_regprocedure('public._close_stale_session(uuid)') is null then raise exception '0071 needs 0066 (_close_stale_session)'; end if;
  if to_regprocedure('public.switch_to_fll(text,boolean,text)') is null then raise exception '0071 needs 0069 (switch_to_fll)'; end if;
  if to_regprocedure('public._pause_seconds(jsonb,timestamptz,timestamptz)') is null then raise exception '0071 needs 0048 (_pause_seconds)'; end if;
  if to_regclass('public.attendance_audit') is null then raise exception '0071 needs admin_hours_management.sql (attendance_audit)'; end if;
end
$pre$;

-- 1. Weekly FRC hours: a sign-out written long after the window still pairs.
create or replace function public._member_hours(p_member uuid, p_from timestamptz, p_to timestamptz)
returns numeric language sql stable security definer set search_path = public
as $fn$
  with ev as (
    select id, type, event_time, category, pauses,
           lead(id) over w as nid, lead(type) over w as ntype, lead(event_time) over w as ntime
      from public.attendance_events
     where user_id = p_member and event_time >= p_from - interval '1 day'
    window w as (order by event_time, id))
  select coalesce(round(sum(extract(epoch from least(ntime, event_time + interval '12 hours') - event_time) - public._pause_seconds(pauses,event_time,least(ntime,event_time + interval '12 hours'))) / 3600.0, 2), 0)
    from ev
   where type = 'in' and ntype = 'out' and event_time >= p_from and event_time < p_to
     and coalesce(category, 'build') <> 'volunteer'
     and not exists (select 1 from public.session_reviews r where r.checkout_id = ev.nid and r.status in ('pending', 'voided'));
$fn$;
revoke execute on function public._member_hours(uuid,timestamptz,timestamptz) from public, anon, authenticated, service_role;

-- 2 and 3. The self-scan guard, for staff too.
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
    -- Every ordinary scan, staff included (0071). manual_entry is the audited
    -- staff correction: a client cannot set it (_attendance_client_integrity).
    if not coalesce(new.manual_entry,false) and v_last.type='in' then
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
  if public.is_staff() then
    -- A second press, or a second phone, has nothing left to close (0071).
    if v_last.type is distinct from 'in' then
      raise exception 'You are not signed in' using errcode='P0002';
    end if;
    return new;
  end if;
  if v_last.type='in' and coalesce(v_last.category,'build')='volunteer' then return new; end if;
  -- Moving to FLL (switch_to_fll) is not leaving: it sets this for its one OUT.
  if current_setting('app.signout_switch', true) = 'on' then return new; end if;
  raise exception 'Sign-outs need approval: scan out and leave a note' using errcode='42501';
end $fn$;
revoke all on function public.attendance_events_self_out_guard() from public, anon, authenticated;

-- 0054 keeps a watched function's body beside its wrapper; replace both.
do $drop$
begin
  if to_regprocedure('public.request_signout__unwatched(text,boolean,text,text)') is not null then
    drop function public.request_signout(text,boolean,text,text);
    drop function public.request_signout__unwatched(text,boolean,text,text);
  end if;
  if to_regprocedure('public.staff_pulse__unwatched(uuid,text,uuid)') is not null then
    drop function public.staff_pulse(uuid,text,uuid);
    drop function public.staff_pulse__unwatched(uuid,text,uuid);
  end if;
end
$drop$;

-- 4. A sign-out request always belongs to the session that is open now.
create or replace function public.request_signout(p_note text, p_cleanup boolean, p_location text, p_source text default 'nfc')
returns public.signout_requests language plpgsql security definer set search_path = public
as $fn$
declare
  v_uid  uuid := auth.uid();
  v_last record;
  v_row  public.signout_requests;
begin
  if v_uid is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_note is null or length(btrim(p_note)) < 3 then
    raise exception 'Write a short note of what you did' using errcode = '22023';
  end if;
  -- The same lock the scan, the approval and the staff tools take (4614), so a
  -- request cannot be made while one of them is changing this member.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 4614));
  select id, type into v_last from public.attendance_events
   where user_id = v_uid order by event_time desc, id desc limit 1;
  if v_last.id is null or v_last.type <> 'in' then
    raise exception 'You are not signed in' using errcode = 'P0002';
  end if;
  -- A request left from a session that has since ended cannot stand for this one.
  update public.signout_requests set status = 'withdrawn', decided_at = now(),
         reason = 'That session already ended. This request is for the current one.'
   where member_id = v_uid and status = 'pending' and in_event_id is distinct from v_last.id;
  select * into v_row from public.signout_requests where member_id = v_uid and status = 'pending';
  if found then return v_row; end if;
  insert into public.signout_requests (member_id, in_event_id, note, cleanup_confirmed, location, source)
  values (v_uid, v_last.id, btrim(p_note), coalesce(p_cleanup, false), p_location,
          case when p_source = 'button' then 'button' else 'nfc' end)
  returning * into v_row;
  return v_row;
end $fn$;
revoke all on function public.request_signout(text,boolean,text,text) from public, anon;
grant execute on function public.request_signout(text,boolean,text,text) to authenticated;

-- 5. Quick pulse: one staff tap on /display, checked against what the screen showed.
-- p_expect is the id of the member's newest event as the screen read it (null
-- when it read none). Anything else there now means someone else acted first.
create or replace function public.staff_pulse(p_member uuid, p_type text, p_expect uuid default null)
returns uuid language plpgsql security definer set search_path = public
as $fn$
declare v_last record; v_open boolean; v_at timestamptz; v_id uuid;
  v_reason constant text := 'Staff override from the presence board';
begin
  if not public.is_staff() then raise exception 'Permission denied: staff role required' using errcode='42501'; end if;
  if p_member is null or not exists (select 1 from public.profiles where id = p_member) then
    raise exception 'No member with that id' using errcode='P0002';
  end if;
  if p_type is null or p_type not in ('in','out') then raise exception 'Type must be in or out' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_member::text, 4614));
  select id,type,event_time into v_last from public.attendance_events
    where user_id = p_member order by event_time desc, id desc limit 1;
  if v_last.id is distinct from p_expect then
    raise exception 'Attendance changed. Check the current status first.' using errcode='22023';
  end if;
  -- The app's one "checked in" rule (src/attendanceState.js currentStatus).
  v_open := v_last.type = 'in' and (public._la_date(v_last.event_time) = public._la_today()
                                    or now() - v_last.event_time <= interval '12 hours');
  if p_type = 'in' then
    if coalesce(v_open,false) then raise exception 'Already signed in.' using errcode='22023'; end if;
    -- A session forgotten on an earlier day closes for review first (0066).
    if v_last.type = 'in' then perform public._close_stale_session(v_last.id); end if;
  else
    if not coalesce(v_open,false) then raise exception 'Not signed in.' using errcode='22023'; end if;
    if exists (select 1 from public.signout_requests where in_event_id = v_last.id and status = 'pending') then
      raise exception 'A sign-out request is waiting. Approve it instead.' using errcode='22023';
    end if;
  end if;
  v_at := greatest(clock_timestamp(), coalesce(v_last.event_time, '-infinity') + interval '1 millisecond');
  insert into public.attendance_events
    (user_id, type, event_time, location, method, category, verified, manual_entry, overridden_by)
  values (p_member, p_type, v_at, 'manual', 'manual', 'build', true, true, auth.uid())
  returning id into v_id;
  insert into public.attendance_audit (event_id, member_id, actor_id, action, reason, new_value)
  values (v_id, p_member, auth.uid(), 'insert', v_reason,
          jsonb_build_object('type', p_type, 'event_time', v_at, 'category', 'build', 'manual_entry', true));
  return v_id;
end $fn$;
revoke all on function public.staff_pulse(uuid,text,uuid) from public, anon;
grant execute on function public.staff_pulse(uuid,text,uuid) to authenticated;

-- 6. Two accounts signed in at the same time: the days, or null when there are none.
-- A session of one account (an IN and its own next OUT) with an event of the
-- other account inside it. Merged, the inner event would end the outer session
-- early and its hours would be gone without a word.
create or replace function public._merge_attendance_overlap(p_a uuid, p_b uuid)
returns text language sql stable security definer set search_path = public
as $fn$
  with ev as (
    select user_id, type, event_time, lead(type) over w as ntype, lead(event_time) over w as ntime
      from public.attendance_events where user_id in (p_a, p_b)
    window w as (partition by user_id order by event_time, id)),
  hit as (
    select distinct public._la_date(s.event_time) as d
      from ev s
     where s.type = 'in' and s.ntype = 'out'
       and exists (select 1 from public.attendance_events o
                    where o.user_id in (p_a, p_b) and o.user_id <> s.user_id
                      and o.event_time > s.event_time and o.event_time < s.ntime))
  select case when count(*) = 0 then null
              else string_agg(to_char(d, 'FMMonth FMDD, YYYY'), '; ' order by d) filter (where rn <= 5)
                   || case when count(*) > 5 then format(' and %s more', count(*) - 5) else '' end end
    from (select d, row_number() over (order by d) as rn from hit) x;
$fn$;
revoke all on function public._merge_attendance_overlap(uuid,uuid) from public, anon, authenticated, service_role;

-- The merge is long and already live, so its body gains three lines in place
-- rather than being restated here. The anchor is a comment of 0020's; a body
-- that lacks it is left as it is and the Migrate log says so.
do $merge$
declare v_sig regprocedure; v_def text;
  v_anchor constant text := '-- Every member column the database has must be one this merge knows.';
begin
  v_sig := coalesce(to_regprocedure('public.admin_merge_member__unwatched(uuid,uuid,text)'),
                    to_regprocedure('public.admin_merge_member(uuid,uuid,text)'));
  if v_sig is null then raise notice '0071 merge check NOT installed: admin_merge_member is missing'; return; end if;
  v_def := pg_get_functiondef(v_sig);
  if position('_merge_attendance_overlap' in v_def) > 0 then raise notice '0071 merge check already installed'; return; end if;
  if cardinality(string_to_array(v_def, v_anchor)) <> 2 then
    raise notice '0071 merge check NOT installed: admin_merge_member does not carry the expected line'; return;
  end if;
  execute replace(v_def, v_anchor,
    $new$-- Two accounts signed in at the same time are fixed by a person first (0071).
  perform pg_advisory_xact_lock(hashtextextended(least(p_from, p_into)::text, 4614));
  perform pg_advisory_xact_lock(hashtextextended(greatest(p_from, p_into)::text, 4614));
  v_unknown := public._merge_attendance_overlap(p_from, p_into);
  if v_unknown is not null then
    raise exception 'These two accounts were signed in at the same time on %. Fix those sign-ins in Verify Hours first; nothing was changed.', v_unknown using errcode = '22023';
  end if;

  $new$ || v_anchor);
  raise notice '0071 merge check installed';
end
$merge$;

-- Counts only, never a name: what these rules would have met so far.
do $report$
declare n integer;
begin
  select count(*) into n from public.signout_requests r
   where r.status = 'pending' and r.in_event_id is distinct from
     (select e.id from public.attendance_events e where e.user_id = r.member_id order by e.event_time desc, e.id desc limit 1);
  raise notice '0071 sign-out requests waiting on a session that already ended: %', n;
  select count(*) into n from (
    select type, lag(type) over (partition by user_id order by event_time, id) as ptype
      from public.attendance_events where event_time >= date '2026-08-01') x
   where type = 'out' and coalesce(ptype, 'out') = 'out';
  raise notice '0071 sign-outs since August with no sign-in before them: %', n;
end
$report$;

do $w$ begin
  if to_regprocedure('public.security_watch_wrap_all()') is not null then perform public.security_watch_wrap_all(); end if;
end $w$;
