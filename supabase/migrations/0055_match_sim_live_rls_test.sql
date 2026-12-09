-- ============================================================
-- 0055_match_sim_live test. Run AFTER 0055. SAFE ON LIVE DATA: one
-- transaction ending in ROLLBACK. ONE ROW PER CHECK plus a "summary" row.
-- Actors: a mentor (M, staff), two approved students (S the driver, O another
-- student) and a parent-only account (P). Every refusal is paired with an
-- accepted call on the same fixture.
-- ============================================================
begin;

do $applied$
begin
  if to_regprocedure('public.sim_save_match_live(timestamptz,timestamptz,text,text,uuid,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text,numeric,numeric,text,text,text,text,integer,integer,integer,integer,integer,jsonb,boolean)') is null then
    raise exception 'Cannot test: 0055_match_sim_live.sql has not been applied';
  end if;
end
$applied$;

create temp table t55_results(n int primary key, check_name text, result text, detail text) on commit drop;
create function pg_temp.rec(n int, label text, ok boolean, detail text default '') returns void language sql as $fn$
 insert into t55_results values(n, label, case when coalesce(ok, false) then 'PASS' else 'FAIL' end, detail); -- null is a FAIL here, never a skip
$fn$;
create function pg_temp.val_as(who uuid, q text) returns text language plpgsql as $fn$
declare v text;
begin
 perform set_config('request.jwt.claim.sub', coalesce(who::text, ''), true);
 perform set_config('request.jwt.claims', jsonb_build_object('sub', who, 'role', 'authenticated')::text, true);
 perform set_config('role', 'authenticated', true);
 begin execute q into v; v := coalesce(v, 'null'); exception when others then v := 'err:' || sqlstate || ':' || sqlerrm; end;
 reset role;
 perform set_config('request.jwt.claim.sub', '', true);
 perform set_config('request.jwt.claims', '', true);
 return v;
end
$fn$;
create function pg_temp.jp(v text, path text[]) returns text language plpgsql as $fn$
begin return v::jsonb #>> path; exception when others then return null; end
$fn$;
-- One live save: driver, extra fields as named arguments.
create function pg_temp.save(driver uuid, extra text) returns text language sql as $fn$
 select format($q$select public.sim_save_match_live(p_started_at => now() - interval '10 minutes', p_ended_at => now() - interval '10 minutes' + interval '163 seconds',
   p_alliance => 'red', p_inactive_first => 'blue', p_driver => %L, p_auto_fuel => 6, p_teleop_fuel => 21, p_tower => 'level2', p_brownout => 'no'%s)::text$q$, driver, coalesce(', ' || extra, ''))
$fn$;

do $checks$
#variable_conflict use_variable
declare m uuid; s uuid; o uuid; p uuid; v text; v2 text; id1 uuid; n int; n2 int; ph text := $j$[{"key":"auto","fuel":6,"wasted":0},{"key":"shift1","fuel":4,"wasted":2}]$j$;
begin
 select member_id into m from public.member_roles where role='mentor' order by member_id limit 1;
 select p0.id into s from public.profiles p0 where p0.approved and exists(select 1 from public.member_roles r where r.member_id=p0.id and role='student') and not exists(select 1 from public.member_roles r where r.member_id=p0.id and role in ('parent','admin','mentor','lead')) order by p0.id limit 1;
 select p0.id into o from public.profiles p0 where p0.approved and p0.id<>s and exists(select 1 from public.member_roles r where r.member_id=p0.id and role='student') and not exists(select 1 from public.member_roles r where r.member_id=p0.id and role in ('parent','admin','mentor','lead')) order by p0.id limit 1;
 select member_id into p from public.member_roles where role='parent' and not exists(select 1 from public.member_roles r where r.member_id=member_roles.member_id and r.role in ('admin','mentor','lead','student')) order by member_id limit 1;
 if m is null or s is null or o is null or p is null then raise exception '0055 test needs a mentor, two approved students and a parent-only account'; end if;
 update public.profiles set status='active', approved=true where id in (s,o,m);
 delete from public.member_permissions where member_id in (s, o) and capability = 'robot.matches';

 -- The driver saves their own match with the live tally.
 v := pg_temp.val_as(s, pg_temp.save(s, format($a$p_auto_tower => 'level1', p_fuel_wasted => 2, p_hp_scored => 5, p_hp_fed => 9, p_fouls_minor => 1, p_fouls_major => 0, p_phases => %L, p_log_drive => true$a$, ph)));
 id1 := (pg_temp.jp(v, '{id}'))::uuid;
 perform pg_temp.rec(1, 'a student driver saves a live match (positive control)', v like '{%' and id1 is not null, left(v, 80));
 perform pg_temp.rec(2, 'every live column is stored as sent',
   exists(select 1 from public.sim_matches where id = id1 and auto_tower = 'level1' and fuel_wasted = 2 and hp_scored = 5 and hp_fed = 9 and fouls_minor = 1 and fouls_major = 0
     and jsonb_array_length(phases) = 2 and auto_fuel = 6 and teleop_fuel = 21 and tower = 'level2' and member_id = s), '');
 select count(*) into n from public.drive_sessions d join public.sim_matches x on x.drive_session_id = d.id where x.id = id1 and d.member_id = s and d.kind = 'practice_field' and d.minutes = 3 and d.notes = 'Simulated match';
 perform pg_temp.rec(3, 'the driver gets one practice_field drive session of 3 minutes (163 s), linked', n = 1, n::text);
 perform pg_temp.rec(4, 'the robot match row is marked with that session and the fouls, so a robot file import will not log it again',
   exists(select 1 from public.robot_matches r join public.sim_matches x on x.id = r.sim_match_id where x.id = id1 and r.drive_session_id = x.drive_session_id and r.fouls = '1 minor'), '');

 -- Another student cannot log the driver's time; staff can.
 select count(*) into n from public.drive_sessions where member_id = s;
 v := pg_temp.val_as(o, pg_temp.save(s, 'p_log_drive => true'));
 select count(*) into n2 from public.drive_sessions where member_id = s;
 perform pg_temp.rec(5, 'another student saves the match but logs no drive time for the driver, and is told why',
   v like '{%' and n2 = n and pg_temp.jp(v, '{drive_session_id}') is null and pg_temp.jp(v, '{notes,0}') like 'Drive time not logged%', format('%s -> %s; %s', n, n2, left(v, 40)));
 v := pg_temp.val_as(m, pg_temp.save(s, 'p_log_drive => true'));
 select count(*) into n from public.drive_sessions where member_id = s;
 perform pg_temp.rec(6, 'staff saving the same match does log the driver time (positive control for 5)', v like '{%' and n = n2 + 1 and pg_temp.jp(v, '{drive_session_id}') is not null, format('%s -> %s', n2, n));
 insert into public.member_permissions (member_id, capability, granted_by) values (o, 'robot.matches', m) on conflict do nothing;
 v := pg_temp.val_as(o, pg_temp.save(s, 'p_log_drive => true'));
 perform pg_temp.rec(7, 'a drive-team lead (robot.matches) logs the driver time', v like '{%' and pg_temp.jp(v, '{drive_session_id}') is not null, left(v, 40));
 delete from public.member_permissions where member_id = o and capability = 'robot.matches';
 select count(*) into n from public.drive_sessions where member_id = s;
 v := pg_temp.val_as(s, pg_temp.save(s, 'p_log_drive => false'));
 select count(*) into n2 from public.drive_sessions where member_id = s;
 perform pg_temp.rec(8, 'with log drive off, no drive session is written', v like '{%' and n2 = n, format('%s -> %s', n, n2));

 -- Who may save at all.
 select count(*) into n from public.sim_matches;
 v := pg_temp.val_as(p, pg_temp.save(null, null));
 select count(*) into n2 from public.sim_matches;
 perform pg_temp.rec(9, 'a parent-only account is refused and writes nothing', v like 'err:42501:%' and n2 = n, left(v, 60));
 perform pg_temp.rec(10, 'anon cannot run the function; authenticated can',
   not has_function_privilege('anon', 'public.sim_save_match_live(timestamptz,timestamptz,text,text,uuid,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text,numeric,numeric,text,text,text,text,integer,integer,integer,integer,integer,jsonb,boolean)', 'execute')
   and has_function_privilege('authenticated', 'public.sim_save_match_live(timestamptz,timestamptz,text,text,uuid,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text,numeric,numeric,text,text,text,text,integer,integer,integer,integer,integer,jsonb,boolean)', 'execute'), '');

 -- Bad tallies save nothing at all.
 select count(*) into n from public.sim_matches;
 v := pg_temp.val_as(s, pg_temp.save(s, $a$p_phases => '{"auto": 3}'$a$));
 v2 := pg_temp.val_as(s, pg_temp.save(s, 'p_hp_scored => 600'));
 select count(*) into n2 from public.sim_matches;
 perform pg_temp.rec(11, 'a phase breakdown that is not a list, or 600 human player FUEL, is refused with no row left behind',
   v like 'err:22023:%' and v2 like 'err:23514:%' and n2 = n, left(v, 40) || ' | ' || left(v2, 40) || format(' | %s -> %s', n, n2));
 v := pg_temp.val_as(s, pg_temp.save(s, 'p_auto_tower => ''level3'''));
 perform pg_temp.rec(12, 'LEVEL 3 is not an AUTO climb (only LEVEL 1 scores in AUTO)', v like 'err:23514:%', left(v, 60));

 -- No direct writes; the new columns read like the old ones.
 v := pg_temp.val_as(s, format($q$update public.sim_matches set hp_scored = 99 where id = %L returning hp_scored::text$q$, id1));
 perform pg_temp.rec(13, 'a student cannot update the live columns directly', v like 'err:42501:%' and exists(select 1 from public.sim_matches where id = id1 and hp_scored = 5), left(v, 60));
 v := pg_temp.val_as(o, format($q$select hp_scored::text from public.sim_matches where id = %L$q$, id1));
 v2 := pg_temp.val_as(p, format($q$select count(*)::text from public.sim_matches where id = %L$q$, id1));
 perform pg_temp.rec(14, 'a teammate reads the live columns (5); a parent-only account reads 0 rows', v = '5' and v2 = '0', v || ' | ' || v2);
end
$checks$;

select n, check_name as check, result, detail from t55_results
union all
select 999, 'summary', case when count(*) filter (where result = 'FAIL') = 0 then 'PASS' else 'FAIL' end,
       format('%s PASS, %s FAIL, %s SKIP', count(*) filter (where result = 'PASS'), count(*) filter (where result = 'FAIL'), count(*) filter (where result = 'SKIP'))
  from t55_results
order by 1;
rollback;
