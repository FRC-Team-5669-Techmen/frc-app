-- ============================================================
-- 0064_unofficial_meetings_rls_test.sql
--
-- Run in the Supabase SQL editor AFTER 0064_unofficial_meetings.sql.
-- SAFE ON LIVE DATA: one transaction ending in ROLLBACK. It adds a recorded
-- meeting two days ago that one student missed, checks it counts against
-- them, marks it unofficial as staff and checks it no longer counts, then
-- marks it official again. One row per check and a SUMMARY row.
--
-- MUTATION TEST: drop `and e.official` from _standing_meeting_details and
-- the "unofficial meeting counts for no one" rows turn red; drop the
-- is_staff() check in staff_set_meeting_official and the "student cannot"
-- row turns red; drop the trigger's staff test and the "a non-staff write
-- keeps the value" rows turn red. Each refusal has a positive control.
-- ============================================================

begin;

create temp table _um (seq serial primary key, "check" text not null, result text not null, detail text) on commit drop;
grant select, insert on _um to anon, authenticated;
grant usage on sequence _um_seq_seq to anon, authenticated;

create function pg_temp.rec(p_check text, p_pass boolean, p_detail text default null) returns void
language sql as $f$ insert into _um ("check", result, detail) values (p_check, case when p_pass then 'PASS' else 'FAIL' end, p_detail); $f$;

create function pg_temp.as_member(p_sub uuid, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', case when p_sub is null then 'anon' else 'authenticated' end)::text, true);
  execute format('set local role %I', case when p_sub is null then 'anon' else 'authenticated' end);
  begin
    execute p_sql into v;
  exception when others then
    v := 'err:' || sqlstate;
  end;
  execute 'reset role';
  return v;
end
$f$;

-- Claims only, no role switch: the trigger sees the caller, RLS does not run.
create function pg_temp.claims(p_sub uuid) returns void language sql as $f$
  select set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true),
         set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
$f$;

do $tests$
declare
  adm uuid; stu uuid; ctl uuid; ev uuid; v text; d date := (now() - interval '2 days')::date;
  m record; base_total int; base_counted int; base_misses int;
begin
  select r.member_id into adm from public.member_roles r where r.role = 'admin' order by r.member_id limit 1;
  select r.member_id into stu from public.member_roles r where r.role = 'student'
   and not exists (select 1 from public.member_roles x where x.member_id = r.member_id and x.role <> 'student')
   order by r.member_id limit 1;
  select r.member_id into ctl from public.member_roles r where r.role = 'student' and r.member_id not in (adm, stu)
   order by r.member_id limit 1;
  if adm is null or stu is null or ctl is null then raise exception 'harness: needs an admin and two students'; end if;

  select * into m from public._member_meetings(stu, d - 1, d + 1);
  base_total := m.total; base_counted := m.counted; base_misses := m.misses;

  -- A meeting two days ago that attendance was taken at (ctl signed in), and
  -- that stu missed.
  insert into public.events (title, kind, starts_at, ends_at)
  values ('0064 test meeting', 'meeting', now() - interval '2 days', now() - interval '2 days' + interval '15 minutes')
  returning id into ev;
  insert into public.attendance_events (user_id, type, event_time)
  values (ctl, 'in', now() - interval '2 days' + interval '1 minute');

  perform pg_temp.rec('a new meeting is official by default', (select official from public.events where id = ev));
  select * into m from public._member_meetings(stu, d - 1, d + 1);
  perform pg_temp.rec('an official meeting counts against the absent student (positive control)',
    m.total = base_total + 1 and m.counted = base_counted + 1 and m.misses = base_misses + 1,
    format('total %s counted %s misses %s', m.total, m.counted, m.misses));

  -- Refusals.
  v := pg_temp.as_member(null, format('select public.staff_set_meeting_official(%L, false)::text', ev));
  perform pg_temp.rec('anon cannot mark a meeting unofficial', v like 'err:%', v);
  v := pg_temp.as_member(stu, format('select public.staff_set_meeting_official(%L, false)::text', ev));
  perform pg_temp.rec('a student cannot mark a meeting unofficial', v = 'err:42501', v);
  perform pg_temp.rec('...and it stays official', (select official from public.events where id = ev));

  -- The trigger: a non-staff write keeps the value, a staff write changes it.
  perform pg_temp.claims(stu);
  update public.events set official = false where id = ev;
  perform pg_temp.rec('a non-staff write keeps the value on update', (select official from public.events where id = ev));
  insert into public.events (title, kind, starts_at, ends_at, official)
  values ('0064 student insert', 'meeting', now() + interval '3 days', now() + interval '3 days 15 minutes', false);
  perform pg_temp.rec('a non-staff write keeps the value on insert',
    (select official from public.events where title = '0064 student insert'));
  perform pg_temp.claims(adm);
  update public.events set official = false where id = ev;
  perform pg_temp.rec('a staff write changes it (positive control)', not (select official from public.events where id = ev));
  update public.events set official = true where id = ev;
  perform pg_temp.claims(null);

  -- The switch, as staff.
  v := pg_temp.as_member(adm, format('select public.staff_set_meeting_official(%L, false)->>''official''', ev));
  perform pg_temp.rec('staff mark the meeting unofficial', v = 'false', v);
  select * into m from public._member_meetings(stu, d - 1, d + 1);
  perform pg_temp.rec('an unofficial meeting counts for no one',
    m.total = base_total and m.counted = base_counted and m.misses = base_misses,
    format('total %s counted %s misses %s', m.total, m.counted, m.misses));
  perform pg_temp.rec('...nor for the student who attended',
    not exists (select 1 from public._standing_meeting_details(ctl, d - 1, d + 1) x where x.event_id = ev));
  v := pg_temp.as_member(adm, format('select public.staff_set_meeting_official(%L, true)->>''official''', ev));
  select * into m from public._member_meetings(stu, d - 1, d + 1);
  perform pg_temp.rec('marked official again, it counts again', v = 'true' and m.misses = base_misses + 1, v);
  v := pg_temp.as_member(adm, format('select public.staff_set_meeting_official(%L, true)::text', gen_random_uuid()));
  perform pg_temp.rec('an unknown event is not found', v = 'err:P0002', v);

  -- Grants.
  perform pg_temp.rec('anon cannot execute the switch', not has_function_privilege('anon', 'public.staff_set_meeting_official(uuid,boolean)', 'execute'));
  perform pg_temp.rec('signed-in callers reach the switch (it checks staff itself)', has_function_privilege('authenticated', 'public.staff_set_meeting_official(uuid,boolean)', 'execute'));
  perform pg_temp.rec('the guard is not callable by clients', not has_function_privilege('authenticated', 'public._events_official_guard()', 'execute'));

  -- The rows Mr. Pina named, where this database has them.
  perform pg_temp.rec('the Dec 11, Dec 15, Jan 6 and Jan 7 meetings are unofficial',
    not exists (select 1 from public.events where official and id in ('85da0cc5-2ab1-451f-8e63-dee89aad0e74',
      '7a6bb02b-35d2-4f48-906f-e0fe43b1ccee', 'dd9113db-0582-40ed-8ffa-fd65be7ed326', 'b36fcb5f-c4d3-4c78-97b7-8f2c19961074')),
    (select count(*) from public.events where id in ('85da0cc5-2ab1-451f-8e63-dee89aad0e74',
      '7a6bb02b-35d2-4f48-906f-e0fe43b1ccee', 'dd9113db-0582-40ed-8ffa-fd65be7ed326', 'b36fcb5f-c4d3-4c78-97b7-8f2c19961074'))::text || ' present here');
end
$tests$;

select "check", result, detail from _um order by seq;
select 'SUMMARY' as "check",
       count(*) filter (where result = 'PASS') || ' PASS, ' || count(*) filter (where result = 'FAIL') || ' FAIL' as result,
       null as detail
  from _um;

rollback;
