-- ============================================================
-- 0072_standing_hold_once: one email when the standing check is held, and
-- another only when something about the hold changes.
--
-- WHY: a held run rolls everything back, so the next morning judges the same
-- weeks again (every week since standing_settings.starts_on), holds again and
-- emailed every admin again: 0044 only kept the alerts 20 hours apart, and
-- the job runs every 24. From November on that was one email a day.
--
-- WHAT THIS FILE DOES
--   1. _standing_hold_state remembers the hold in force (one row, closed to
--      every client). It starts from the newest alert already sent, so
--      applying this file does not send one more.
--   2. The held branch emails when a hold starts, or when the number held,
--      the number judged or the limit differs from what was last sent.
--   3. The first run that goes through clears the row and says so once. A
--      later hold is a new hold and emails again.
-- The 25 percent limit, the rollback and every standing rule are unchanged.
-- No member's standing, hours or attendance is touched.
--
-- NEEDS 0044 and 0050. Re-defines _standing_evaluate_guarded (0044's body
-- with 0050's held flag): apply 0072 again after any re-paste of either.
--
-- TO UNDO: re-run section 3 of 0044 and then 0050, and
--   drop table public._standing_hold_state;
-- ============================================================

create table if not exists public._standing_hold_state (
  id         boolean     primary key default true check (id),
  held_since timestamptz not null default now(),
  v_new      integer     not null,
  v_judged   integer     not null,
  limit_pct  numeric,
  emailed_at timestamptz not null default now()
);
alter table public._standing_hold_state enable row level security;
revoke all on public._standing_hold_state from public, anon, authenticated;

-- The hold already in force, read from its newest alert (the job is daily).
insert into public._standing_hold_state (held_since, v_new, v_judged, limit_pct, emailed_at)
select n.created_at, m[1]::int, m[2]::int, (select hold_over_pct from public.standing_settings limit 1), n.created_at
  from public.member_notices n,
       regexp_match(n.title, '^Standing check held: (\d+) of (\d+) members') m
 where n.kind = 'standing_hold' and n.created_at > now() - interval '3 days' and m is not null
 order by n.created_at desc limit 1
on conflict (id) do nothing;

create or replace function public._standing_evaluate_guarded()
returns integer language plpgsql security definer set search_path = public
as $fn$
declare
  s        public.standing_settings;
  h        public._standing_hold_state;
  n        integer := 0;
  v_judged integer := 0;
  v_new    integer := 0;
  v_limit  integer;
begin
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  select * into s from public.standing_settings;
  select count(*) into v_judged from public.profiles p where public._standing_member(p.id);
  v_limit := case when s.hold_over_pct is null then null
                  else greatest(3, ceil(v_judged * s.hold_over_pct / 100.0)::int) end;
  begin
    n := public._standing_evaluate_run();
    -- Every row the run wrote carries this transaction's now().
    select count(distinct r.member_id) into v_new
      from public.standing_records r
     where r.created_at = now() and r.kind in ('meetings', 'hours', 'removal');
    if v_limit is not null and v_new > v_limit then
      raise exception 'standing hold' using errcode = 'P5669';
    end if;
  exception when sqlstate 'P5669' then
    -- The run is rolled back: no week, month, record, notice or mail kept.
    select * into h from public._standing_hold_state where id;
    if h.id is null or (h.v_new, h.v_judged, h.limit_pct) is distinct from (v_new, v_judged, s.hold_over_pct) then
      perform public._notify_admins('standing_hold',
        'Standing check held: ' || v_new || ' of ' || v_judged || ' members at once',
        'The daily check would have opened probation or proposed removal for ' || v_new || ' of ' || v_judged
        || ' members in one run, over the ' || s.hold_over_pct || ' percent limit. Nothing was saved and no student or family was emailed.'
        || chr(10) || chr(10)
        || 'A held check saves nothing, so each day judges every finished week since ' || to_char(s.starts_on, 'FMMonth FMDD')
        || ' again. One short week is enough to count a member, and a break week counts as short unless it was marked as a break.'
        || chr(10) || chr(10)
        || 'To clear it, fix the records or move the start date in Settings on /standing/team. You will not get this again unless the numbers change.');
      insert into public._standing_hold_state (v_new, v_judged, limit_pct) values (v_new, v_judged, s.hold_over_pct)
      on conflict (id) do update set v_new = excluded.v_new, v_judged = excluded.v_judged,
        limit_pct = excluded.limit_pct, emailed_at = now();
    end if;
    perform set_config('techmen.standing_held', 'true', true);
    return 0;
  end;
  delete from public._standing_hold_state where id;
  if found then
    perform public._notify_admins('standing_hold', 'Standing check running again',
      'The daily check went through and its results were saved. New probations or proposed removals in this run: ' || v_new || '.');
  end if;
  return n;
end;
$fn$;
revoke all on function public._standing_evaluate_guarded() from public, anon, authenticated, service_role;

-- Counts only, never a name: which finished weeks the held check trips on.
do $report$
declare wk date; v_short int; v_all int; v_break boolean;
begin
  select date_trunc('week', starts_on)::date into wk from public.standing_settings limit 1;
  while wk is not null and wk + 7 <= public._la_today() loop
    select count(*), count(*) filter (where public._standing_week_hours(p.id, public._la_start(wk), public._la_start(wk + 7)) < 2)
      into v_all, v_short
      from public.profiles p where public._standing_member(p.id) and public._member_since(p.id) <= wk;
    v_break := exists (select 1 from public.team_weeks w where w.week_start = wk and w.kind = 'break');
    raise notice '0072 week of %: % of % judged members under 2 hours, marked as a break: %', wk, v_short, v_all, v_break;
    wk := wk + 7;
  end loop;
  raise notice '0072 hold already in force and remembered: %', (select count(*) from public._standing_hold_state);
end
$report$;

do $w$ begin
  if to_regprocedure('public.security_watch_wrap_all()') is not null then perform public.security_watch_wrap_all(); end if;
end $w$;
