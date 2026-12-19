-- ============================================================
-- 0066_stale_session_rescan.sql -- a scan the next day is never refused
-- because of yesterday's open session
-- (ledger: docs/prompt-ledger/entries/project-thread-dm7ugh.md).
--
-- WHY. Mr. Pina, 2026-12-19: "Students can't use nfc sign in for volunteer
-- hours", with a phone showing "Could not record your volunteer attendance
-- (22023)". On 2026-12-18 eight students asked to sign out after the
-- meeting and the requests were still waiting the next morning, so each
-- build session was still open. The app's one "checked in" rule
-- (src/attendanceState.js currentStatus) calls an IN from an earlier Los
-- Angeles day that is more than 12 hours old STALE: not checked in. So the
-- FLL tag (and the shop tag) offered a fresh check-in, and the self
-- attendance guard (0046) refused it, because it only looked at whether the
-- newest event is an IN. The member was stuck on both tags with no way out
-- until a mentor acted.
--
-- WHAT. The guard now uses the same rule as the app. When a non-staff
-- member scans IN and their newest event is a STALE IN, the old session is
-- closed first, exactly as the 10 PM auto-close closes a forgotten one: an
-- OUT with method 'auto_close' and a pending session_reviews row, so a
-- mentor still decides whether it counts (staff_resolve_missed_checkout).
-- The OUT time is the moment the member asked to sign out when a request
-- is waiting for that session (the request is withdrawn with a reason and
-- its note is kept on the OUT), otherwise the auto-close cutoff of that
-- day, otherwise 12 hours after the IN. Then the new IN goes through.
-- An IN over a session that is still open today, or inside 12 hours, is
-- refused as before: that boundary (0046) does not move.
--
-- Same trigger, same signature. Needs 0014, 0015 (_la_date, _la_today),
-- 0046 and sql/forgotten_checkout.sql (session_reviews, app_settings).
--
-- TO UNDO: paste attendance_events_self_out_guard from 0046 again, then
--   drop function if exists public._close_stale_session(uuid);
-- ============================================================

do $pre$
begin
  if to_regclass('public.signout_requests') is null then raise exception '0066 needs 0014 (signout_requests)'; end if;
  if to_regprocedure('public._la_date(timestamptz)') is null then raise exception '0066 needs 0015 (_la_date)'; end if;
  if to_regclass('public.session_reviews') is null then raise exception '0066 needs sql/forgotten_checkout.sql (session_reviews)'; end if;
end
$pre$;

-- Close one stale IN the way auto_close_open_checkins does. Internal: called
-- only from the guard below, never by a client.
create or replace function public._close_stale_session(p_in uuid)
returns uuid language plpgsql security definer set search_path = public
as $fn$
declare v_in public.attendance_events; v_req public.signout_requests; v_cut text; v_at timestamptz; v_out uuid;
begin
  select * into v_in from public.attendance_events where id = p_in and type = 'in';
  if v_in.id is null then return null; end if;
  select * into v_req from public.signout_requests
   where in_event_id = p_in and status = 'pending' order by requested_at desc, id desc limit 1;
  if v_req.id is not null and v_req.requested_at > v_in.event_time then
    v_at := v_req.requested_at;
  else
    select value into v_cut from public.app_settings where key = 'auto_close_cutoff';
    v_at := ((public._la_date(v_in.event_time)::text || ' ' || coalesce(v_cut, '22:00'))::timestamp
             at time zone 'America/Los_Angeles');
    if v_at <= v_in.event_time then v_at := v_in.event_time + interval '12 hours'; end if;
  end if;
  v_at := least(greatest(v_at, v_in.event_time + interval '1 millisecond'), now() - interval '1 millisecond');
  perform set_config('app.stale_close', 'on', true);
  insert into public.attendance_events(user_id, type, location, method, event_time, note, cleanup_confirmed)
    values (v_in.user_id, 'out', 'auto', 'auto_close', v_at, v_req.note, v_req.cleanup_confirmed)
    returning id into v_out;
  perform set_config('app.stale_close', 'off', true);
  insert into public.session_reviews(user_id, checkin_id, checkout_id, status)
    values (v_in.user_id, v_in.id, v_out, 'pending')
    on conflict (checkin_id) do nothing;
  update public.signout_requests
     set status = 'withdrawn', decided_at = now(),
         reason = 'Closed when you scanned in the next day. A mentor reviews it as a missed sign-out.'
   where in_event_id = p_in and status = 'pending';
  return v_out;
end $fn$;
revoke all on function public._close_stale_session(uuid) from public, anon, authenticated, service_role;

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
  raise exception 'Sign-outs need approval: scan out and leave a note' using errcode='42501';
end $fn$;
revoke all on function public.attendance_events_self_out_guard() from public, anon, authenticated;

select public.security_watch_wrap_all();
