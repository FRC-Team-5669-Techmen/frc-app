-- ============================================================
-- 0068_auto_close_installed.sql -- the 10 PM auto-close, installed for real
-- (ledger: docs/prompt-ledger/entries/project-thread-dm7ugh.md).
--
-- WHY. 0067 read the live project on 2026-12-19: auto_close_open_checkins()
-- does not exist, no cron job calls it, the cutoff setting is unset and no
-- session has ever been auto-closed (0 in 14 days), while 20 members had a
-- newest event that is an IN more than 12 hours old. Only the tables of
-- sql/forgotten_checkout.sql ever reached the database (0019 needs
-- session_reviews and app_settings); its function and its schedule did not.
-- So "Auto-checkout at 10 PM" (docs/subsystems/checkin.md) never ran, and on
-- 2026-12-19 students with a sign-out still waiting from the day before were
-- refused at the FLL tag (fixed on its own by 0066).
--
-- WHAT. auto_close_open_checkins() closes every member whose NEWEST event is
-- an IN once that session is over: past the cutoff (app_settings
-- auto_close_cutoff, 22:00 Los Angeles) of the IN's own day, or more than 12
-- hours old. Each close is _close_stale_session (0066): an OUT with method
-- auto_close at the moment the member asked to sign out when a request is
-- waiting (the request is withdrawn, its note kept), otherwise at the
-- cutoff, otherwise 12 hours after the IN, plus a pending session_reviews
-- row. A pending review does not count toward hours until a mentor approves
-- it (src/hoursUtils.js), exactly as the original file meant. Unlike the
-- original it reads the Los Angeles date (the database clock is UTC) and is
-- not limited to the last 24 hours, so a session missed once is closed the
-- next night. It runs once now, then at 08:00 UTC every day (midnight or
-- 1 AM in Los Angeles).
--
-- TO UNDO: select cron.unschedule('auto-close-checkins');
--   drop function if exists public.auto_close_open_checkins();
-- Sessions it closed stay closed and pending review; a mentor resolves each
-- (staff_resolve_missed_checkout), and voiding one keeps it out of hours.
-- ============================================================

do $pre$
begin
  if to_regprocedure('public._close_stale_session(uuid)') is null then raise exception '0068 needs 0066 (_close_stale_session)'; end if;
  if to_regclass('public.app_settings') is null or to_regclass('public.session_reviews') is null then
    raise exception '0068 needs the app_settings and session_reviews tables (sql/forgotten_checkout.sql)';
  end if;
end
$pre$;

insert into public.app_settings(key, value) values ('auto_close_cutoff', '22:00') on conflict (key) do nothing;

create or replace function public.auto_close_open_checkins()
returns int language plpgsql security definer set search_path = public
as $fn$
declare v_cut text; r record; n int := 0;
begin
  select value into v_cut from public.app_settings where key = 'auto_close_cutoff';
  v_cut := coalesce(v_cut, '22:00');
  for r in
    select l.id, l.user_id, l.event_time from (
      select distinct on (user_id) id, user_id, type, event_time
        from public.attendance_events order by user_id, event_time desc, id desc) l
     where l.type = 'in'
       and not exists (select 1 from public.session_reviews sr where sr.checkin_id = l.id)
       and (now() - l.event_time > interval '12 hours'
            or (now() >= ((public._la_date(l.event_time)::text || ' ' || v_cut)::timestamp at time zone 'America/Los_Angeles')
                and l.event_time < ((public._la_date(l.event_time)::text || ' ' || v_cut)::timestamp at time zone 'America/Los_Angeles')))
  loop
    -- Same per-member lock as self attendance and approval (0046).
    perform pg_advisory_xact_lock(hashtextextended(r.user_id::text, 4614));
    if exists (select 1 from public.attendance_events e where e.user_id = r.user_id
                and (e.event_time, e.id) > (r.event_time, r.id)) then continue; end if;
    if public._close_stale_session(r.id) is not null then n := n + 1; end if;
  end loop;
  return n;
end $fn$;
revoke all on function public.auto_close_open_checkins() from public, anon, authenticated, service_role;

do $sched$
begin
  if to_regclass('cron.job') is not null then
    if exists (select 1 from cron.job where jobname = 'auto-close-checkins') then perform cron.unschedule('auto-close-checkins'); end if;
    perform cron.schedule('auto-close-checkins', '0 8 * * *', 'select public.auto_close_open_checkins()');
  end if;
end
$sched$;

do $now$
declare n int;
begin
  n := public.auto_close_open_checkins();
  raise notice '0068 auto-close ran once now: % session(s) closed for review', n;
end
$now$;
