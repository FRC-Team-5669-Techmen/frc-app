-- 0073: count who the corrected leaderboard would move, before it goes live.
--
-- READS ONLY. It creates, changes and grants nothing: three totals are printed
-- to the Migrate log, with no name, id or date. The leaderboard has counted
-- sessions that are voided or still waiting for a mentor's review. The next
-- release leaves them out, as Team Hours and My Hours already do. This says how
-- many people that moves and by how much, so nobody is surprised.
--
-- Same arithmetic as src/hoursUtils.js: an OUT pairs with the sign-in before
-- it, 12 hours at most, pauses taken off. Same people as the page: approved and
-- active, with mentors, admins and parents counted apart from students.
-- tools/sql-harness/leaderboard-count.mjs holds it against the app's own code.
--
-- TO UNDO: nothing to undo.

do $count$
declare
  v_start date;
  v_from timestamptz;
  r record;
begin
  select s.start_date into v_start from public.seasons s
   where s.start_date <= (now() at time zone 'America/Los_Angeles')::date
     and (s.end_date is null or s.end_date >= (now() at time zone 'America/Los_Angeles')::date)
   order by s.start_date desc limit 1;
  v_from := coalesce(v_start::timestamp at time zone 'America/Los_Angeles', now() - interval '365 days');

  for r in
    with ev as (
      select a.id, a.user_id, a.type, a.event_time, a.pauses,
             lead(a.id) over w as nid, lead(a.type) over w as ntype, lead(a.event_time) over w as ntime
        from public.attendance_events a
       where a.event_time >= v_from
      window w as (partition by a.user_id order by a.event_time, a.id)),
    gone as (
      select ev.user_id,
             sum(extract(epoch from least(ntime, event_time + interval '12 hours') - event_time)
                 - public._pause_seconds(pauses, event_time, least(ntime, event_time + interval '12 hours'))) / 3600.0 as h
        from ev
       where ev.type = 'in' and ev.ntype = 'out'
         and exists (select 1 from public.session_reviews v where v.checkout_id = ev.nid and v.status in ('pending', 'voided'))
       group by ev.user_id),
    people as (
      select p.id, coalesce(g.h, 0) as h,
             exists (select 1 from public.member_roles m where m.member_id = p.id and m.role::text in ('mentor', 'admin', 'parent')) as adult
        from public.profiles p left join gone g on g.user_id = p.id
       where p.approved and coalesce(p.status, 'active') = 'active')
    select k.adult, count(p.id) as total,
           count(p.id) filter (where round(p.h::numeric, 1) > 0) as down,
           coalesce(round(max(p.h)::numeric, 1), 0) as biggest
      from (values (false), (true)) k(adult) left join people p on p.adult = k.adult
     group by k.adult order by k.adult
  loop
    raise notice '0073 leaderboard, %: % of % go down, 0 go up, biggest drop % hours',
      case when r.adult then 'mentors, admins and parents' else 'students' end, r.down, r.total, r.biggest;
  end loop;
  raise notice '0073 season start is the same moment in both versions: %',
    v_start is null or (v_start || 'T00:00:00-07:00')::timestamptz = v_from;
end
$count$;
