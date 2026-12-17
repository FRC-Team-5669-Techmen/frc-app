-- ============================================================
-- 0065_checkin_location_off_rls_test.sql
--
-- Run in the Supabase SQL editor AFTER 0065_checkin_location_off.sql.
-- SAFE ON LIVE DATA: one transaction ending in ROLLBACK. A running
-- competition with venue check-in on: an approved student checks in with no
-- location and far away; geo_ok is null. Refusals (positive and negative
-- controls): a parent-only account, an ended event, a disabled venue, and a
-- second IN while the session is open. One row per check, then SUMMARY.
-- ============================================================

begin;

create temp table _lo (seq serial primary key, "check" text not null, result text not null, detail text) on commit drop;
grant select, insert on _lo to anon, authenticated;
grant usage on sequence _lo_seq_seq to anon, authenticated;

create function pg_temp.rec(p_check text, p_pass boolean, p_detail text default null) returns void
language sql as $f$ insert into _lo ("check", result, detail) values (p_check, case when p_pass then 'PASS' else 'FAIL' end, p_detail); $f$;

create function pg_temp.as_member(p_sub uuid, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql into v;
  exception when others then
    v := 'err:' || sqlstate;
  end;
  execute 'reset role';
  return v;
end
$f$;

do $tests$
declare stu uuid; par uuid; ev uuid := gen_random_uuid(); v text;
begin
  select r.member_id into stu from public.member_roles r join public.profiles p on p.id = r.member_id
   where r.role = 'student' and p.approved and coalesce(p.status, 'active') = 'active'
     and not exists (select 1 from public.attendance_events a where a.user_id = r.member_id and a.event_time > now() - interval '13 hours')
   order by r.member_id limit 1;
  select r.member_id into par from public.member_roles r where r.role = 'parent'
   and not exists (select 1 from public.member_roles x where x.member_id = r.member_id and x.role <> 'parent')
   order by r.member_id limit 1;
  if stu is null then raise exception 'harness: needs an approved student with no open session'; end if;

  insert into public.events (id, title, kind, starts_at, ends_at)
  values (ev, '0065 fictional competition', 'competition', now() - interval '1 hour', now() + interval '1 day');
  insert into public.event_checkin_venues (event_id, latitude, longitude, enabled) values (ev, 33, -117, true);

  if par is not null then
    v := pg_temp.as_member(par, format('select public.event_venue_checkin(%L,null,null,null)::text', ev));
    perform pg_temp.rec('a parent-only account cannot check in', v = 'err:42501', v);
  end if;

  update public.event_checkin_venues set enabled = false where event_id = ev;
  v := pg_temp.as_member(stu, format('select public.event_venue_checkin(%L,null,null,null)::text', ev));
  perform pg_temp.rec('a disabled venue still refuses', v = 'err:22023', v);
  update public.event_checkin_venues set enabled = true where event_id = ev;

  v := pg_temp.as_member(stu, format('select public.event_venue_checkin(%L,null,null,null)::text', ev));
  perform pg_temp.rec('a student checks in with no location', v not like 'err:%', v);
  perform pg_temp.rec('...recorded as Competition with location not checked',
    exists (select 1 from public.attendance_events where user_id = stu and type = 'in' and category = 'competition' and geo_ok is null), v);
  v := pg_temp.as_member(stu, format('select public.event_venue_checkin(%L,null,null,null)::text', ev));
  perform pg_temp.rec('a second check-in while the session is open is refused', v = 'err:22023', v);
  delete from public.attendance_events where user_id = stu and event_time > now() - interval '1 minute';

  v := pg_temp.as_member(stu, format('select public.event_venue_checkin(%L,40,-100,5000)::text', ev));
  perform pg_temp.rec('a far, coarse fix is ignored, not refused', v not like 'err:%', v);
  delete from public.attendance_events where user_id = stu and event_time > now() - interval '1 minute';

  update public.events set ends_at = now() - interval '1 second' where id = ev;
  v := pg_temp.as_member(stu, format('select public.event_venue_checkin(%L,null,null,null)::text', ev));
  perform pg_temp.rec('an ended competition still refuses', v = 'err:22023', v);
end
$tests$;

select "check", result, detail from _lo order by seq;
select 'SUMMARY' as "check",
       count(*) filter (where result = 'PASS') || ' PASS, ' || count(*) filter (where result = 'FAIL') || ' FAIL' as result,
       null as detail
  from _lo;

rollback;
