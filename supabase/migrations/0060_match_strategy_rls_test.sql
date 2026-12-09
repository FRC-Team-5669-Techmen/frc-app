-- ============================================================
-- 0060_match_strategy test. Run AFTER 0060. SAFE ON LIVE DATA: one
-- transaction ending in ROLLBACK. ONE ROW PER CHECK plus a summary row.
-- Actors: a mentor (M, a scouting manager), an approved student (S), a second
-- approved student made drive coach (C) and a parent-only account (P). Every
-- refusal is paired with an accepted save or read on the same fixture.
-- ============================================================
begin;

do $applied$
begin
  if to_regprocedure('public.match_strategy_save(uuid,text,jsonb,integer)') is null then
    raise exception 'Cannot test: 0060_match_strategy.sql has not been applied';
  end if;
end
$applied$;

create temp table t60_results(n int primary key, check_name text, result text, detail text) on commit drop;
create function pg_temp.rec(n int, label text, ok boolean, detail text default '') returns void language sql as $fn$
 insert into t60_results values(n, label, case when ok is null then 'SKIP' when ok then 'PASS' else 'FAIL' end, detail);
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
create function pg_temp.plan(who uuid, e uuid, m text, val text, expected int) returns text language sql as $fn$
 select pg_temp.val_as(who, format('select public.match_strategy_save(%L,%L,%L::jsonb,%L)::text', e, m, val, expected));
$fn$;

do $checks$
#variable_conflict use_variable
declare mm uuid; s uuid; c uuid; p uuid; e uuid := gen_random_uuid(); e2 uuid := gen_random_uuid(); e3 uuid := gen_random_uuid(); slot uuid := gen_random_uuid(); v text; v2 text;
  good text := '{"roles":{"5669":"scorer","254":"defense"},"autos":{"5669":"Left 3-piece"},"note":"Clear the left trench first.","strokes":[{"r":5669,"k":"path","ph":"auto","p":"0a0b0c0d0e0f"}]}';
begin
 select member_id into mm from public.member_roles where role='mentor' order by member_id limit 1;
 select p0.id into s from public.profiles p0 where p0.approved and exists(select 1 from public.member_roles r where r.member_id=p0.id and role='student') and not exists(select 1 from public.member_roles r where r.member_id=p0.id and role in ('parent','admin','mentor','lead')) order by p0.id limit 1;
 select p0.id into c from public.profiles p0 where p0.approved and p0.id <> s and exists(select 1 from public.member_roles r where r.member_id=p0.id and role='student') and not exists(select 1 from public.member_roles r where r.member_id=p0.id and role in ('parent','admin','mentor','lead')) order by p0.id limit 1;
 select member_id into p from public.member_roles where role='parent' and not exists(select 1 from public.member_roles r where r.member_id=member_roles.member_id and r.role in ('admin','mentor','lead','student')) order by member_id limit 1;
 if mm is null or s is null or c is null or p is null then raise exception '0060 test needs a mentor, two approved students and a parent-only account'; end if;
 update public.profiles set status='active', approved=true where id in (s, c, mm);
 insert into public.events(id,title,kind,starts_at,ends_at) values (e,'0060 test','competition',now(),now()+interval '1 day');
 insert into public.events(id,title,kind,starts_at,ends_at) values (e2,'0060 meeting','meeting',now(),now()+interval '1 day');
 insert into public.events(id,title,kind,starts_at,ends_at) values (e3,'0060 other competition','competition',now(),now()+interval '1 day');

 -- Reads.
 v := pg_temp.val_as(s, format('select public.match_strategy_get(%L)::text', e));
 perform pg_temp.rec(1, 'a student reads the event: no plans yet, not a manager, no coach range', v like '{%' and pg_temp.jp(v, '{plans}') = '[]' and pg_temp.jp(v, '{manager}') = 'false' and pg_temp.jp(v, '{coach}') = '[]', left(v, 120));
 v := pg_temp.val_as(p, format('select public.match_strategy_get(%L)::text', e));
 perform pg_temp.rec(2, 'a parent-only account cannot read match strategy', v like 'err:42501:%', left(v, 80));
 v := pg_temp.val_as(mm, format('select public.match_strategy_get(%L)::text', e));
 perform pg_temp.rec(3, 'a mentor reads it as a manager (positive control for check 1)', pg_temp.jp(v, '{manager}') = 'true', left(v, 120));

 -- Saves by role.
 v := pg_temp.plan(s, e, 'qm12', good, 0);
 perform pg_temp.rec(4, 'a student who is not the drive coach cannot save a plan', v like 'err:42501:%', left(v, 80));
 v := pg_temp.plan(mm, e, 'qm12', good, 0);
 perform pg_temp.rec(5, 'a manager saves the plan at version 0, stamped with who saved it', v like '{%' and pg_temp.jp(v, '{version}') = '1' and pg_temp.jp(v, '{plan,roles,254}') = 'defense' and pg_temp.jp(v, '{plan,by}') = mm::text and pg_temp.jp(v, '{plan,strokes,0,p}') = '0a0b0c0d0e0f', left(v, 160));
 v := pg_temp.val_as(s, format('select public.match_strategy_get(%L)::text', e));
 perform pg_temp.rec(6, 'every scout reads the same plan, with the name of who saved it', pg_temp.jp(v, '{plans,0,match_key}') = 'qm12' and pg_temp.jp(v, '{plans,0,plan,note}') = 'Clear the left trench first.' and coalesce(pg_temp.jp(v, '{plans,0,by_name}'), '') <> '', left(v, 160));
 v := pg_temp.plan(mm, e, 'qm12', good, 0);
 perform pg_temp.rec(7, 'a save from a stale version is refused with PT409', v like 'err:PT409:%', left(v, 80));

 -- The drive coach: an event-wide drive_coach role, then a slot with a match range.
 v := pg_temp.plan(c, e, 'qm12', good, 1);
 perform pg_temp.rec(8, 'before being drive coach, the second student cannot save', v like 'err:42501:%', left(v, 80));
 insert into public.role_slots(id, event_id, day, label, starts_at, ends_at, match_from, match_to) values (slot, e, current_date, 'Quals 10 to 20', now(), now() + interval '2 hours', 10, 20);
 insert into public.role_requests(slot_id, member_id, role, status) values (slot, c, 'drive_coach', 'asked');
 v := pg_temp.plan(c, e, 'qm12', good, 1);
 perform pg_temp.rec(9, 'only ASKING to be drive coach grants nothing', v like 'err:42501:%', left(v, 80));
 update public.role_requests set status = 'assigned' where slot_id = slot and member_id = c;
 v := pg_temp.plan(c, e, 'qm12', good, 1);
 v2 := pg_temp.plan(c, e, 'qm25', good, 0);
 perform pg_temp.rec(10, 'the assigned drive coach for Q10 to Q20 saves Q12 and not Q25', v like '{%' and pg_temp.jp(v, '{version}') = '2' and pg_temp.jp(v, '{plan,by}') = c::text and v2 like 'err:42501:%', left(v, 60) || ' | ' || left(v2, 60));
 v := pg_temp.plan(c, e, 'sf1m1', good, 0);
 perform pg_temp.rec(11, 'a ranged coach cannot plan a playoff match', v like 'err:42501:%', left(v, 80));
 v := pg_temp.val_as(c, format('select public.match_strategy_get(%L)::text', e));
 perform pg_temp.rec(12, 'the coach reads their range', pg_temp.jp(v, '{coach,0,0}') = '10' and pg_temp.jp(v, '{coach,0,1}') = '20' and pg_temp.jp(v, '{manager}') = 'false', left(v, 200));
 insert into public.event_roles(event_id, member_id, role, reason) values (e, c, 'drive_coach', '0060 test coach');
 v := pg_temp.plan(c, e, 'sf1m1', good, 0);
 perform pg_temp.rec(13, 'an event roster drive coach plans any match, a playoff included', v like '{%' and pg_temp.jp(v, '{version}') = '1', left(v, 80));
 v := pg_temp.plan(c, e3, 'qm12', good, 0);
 perform pg_temp.rec(14, 'the coach of one event cannot plan another event', v like 'err:42501:%', left(v, 80));
 v := pg_temp.plan(p, e, 'qm12', good, 2);
 perform pg_temp.rec(15, 'a parent-only account cannot save', v like 'err:42501:%', left(v, 80));

 -- Shape.
 v := pg_temp.plan(mm, e, 'qm12', '{"roles":{"5669":"Scorer!"}}', 2);
 v2 := pg_temp.plan(mm, e, 'qm12', '{"secret":1}', 2);
 perform pg_temp.rec(16, 'a bad play id, or an unknown key, is refused', v like 'err:22023:%' and v2 like 'err:22023:%', left(v, 50) || ' | ' || left(v2, 50));
 v := pg_temp.plan(mm, e, 'qm12', '{"strokes":[{"r":5669,"k":"path","ph":"auto","p":"0a0b0c"}]}', 2);
 v2 := pg_temp.plan(mm, e, 'qm12', '{"strokes":[{"r":5669,"k":"spiral","ph":"auto","p":"0a0b0c0d"}]}', 2);
 perform pg_temp.rec(17, 'a stroke with a broken point list, or an unknown kind, is refused', v like 'err:22023:%' and v2 like 'err:22023:%', left(v, 50) || ' | ' || left(v2, 50));
 v := pg_temp.plan(mm, e, 'qm12', format('{"note":"%s"}', repeat('x', 1001)), 2);
 v2 := pg_temp.plan(mm, e, 'qm12', format('{"strokes":[%s]}', rtrim(repeat('{"r":1,"k":"arrow","ph":"end","p":"0a0b0c0d"},', 81), ',')), 2);
 perform pg_temp.rec(18, 'a note over 1000 characters, or 81 strokes, is refused', v like 'err:22023:%' and v2 like 'err:22023:%', left(v, 50) || ' | ' || left(v2, 50));
 v := pg_temp.plan(mm, e2, 'qm1', good, 0);
 v2 := pg_temp.plan(mm, e, 'QM 12', good, 0);
 perform pg_temp.rec(19, 'a plan belongs to a competition or training event, under a match key', v like 'err:22023:%' and v2 like 'err:22023:%', left(v, 50) || ' | ' || left(v2, 50));
 v := pg_temp.plan(mm, e, 'qm12', '{"roles":{},"strokes":[]}', 2);
 perform pg_temp.rec(20, 'clearing a plan is a save like any other (positive control for 16 to 18)', v like '{%' and pg_temp.jp(v, '{version}') = '3' and pg_temp.jp(v, '{plan,roles}') = '{}', left(v, 80));

 -- Plays.
 v := pg_temp.val_as(s, format('select public.match_strategy_plays_save(%L,%L::jsonb)::text', e, '[{"id":"scorer","label":"Scorer"}]'));
 v2 := pg_temp.val_as(c, format('select public.match_strategy_plays_save(%L,%L::jsonb)::text', e, '[{"id":"scorer","label":"Scorer"}]'));
 perform pg_temp.rec(21, 'a student and a drive coach cannot change the plays', v like 'err:42501:%' and v2 like 'err:42501:%', left(v, 50) || ' | ' || left(v2, 50));
 v := pg_temp.val_as(mm, format('select public.match_strategy_plays_save(%L,%L::jsonb)::text', e, '[{"id":"scorer","label":"Scorer","hint":"Cycle FUEL"},{"id":"lob","label":"Lob home"}]'));
 v2 := pg_temp.val_as(s, format('select public.match_strategy_get(%L)::text', e));
 perform pg_temp.rec(22, 'a manager saves the plays and every scout reads them', v like '[%' and pg_temp.jp(v2, '{plays,1,label}') = 'Lob home', left(v2, 160));
 v := pg_temp.val_as(mm, format('select public.match_strategy_plays_save(%L,%L::jsonb)::text', e, '[{"id":"a","label":"A"},{"id":"a","label":"B"}]'));
 v2 := pg_temp.val_as(mm, format('select public.match_strategy_plays_save(%L,%L::jsonb)::text', e, '[]'));
 perform pg_temp.rec(23, 'two plays with one id, or no plays, is refused', v like 'err:22023:%' and v2 like 'err:22023:%', left(v, 50) || ' | ' || left(v2, 50));

 -- The tables and the grants.
 v := pg_temp.val_as(mm, format('select count(*)::text from public.match_strategy where event_id=%L', e));
 v2 := pg_temp.val_as(mm, format('update public.match_strategy_plays set plays=%L where event_id=%L returning 1', '[]', e));
 perform pg_temp.rec(24, 'both tables are closed to clients, even to a manager', v like 'err:42501:%' and v2 like 'err:42501:%', left(v, 40) || ' | ' || left(v2, 40));
 perform pg_temp.rec(25, 'the plan versions counted only the accepted saves (qm12: 3, sf1m1: 1, qm25: none)',
   (select version from public.match_strategy where event_id=e and match_key='qm12') = 3
   and (select version from public.match_strategy where event_id=e and match_key='sf1m1') = 1
   and not exists (select 1 from public.match_strategy where event_id=e and match_key='qm25'), '');
 perform pg_temp.rec(26, 'anon and service_role cannot call the three functions; authenticated can',
   not has_function_privilege('anon', 'public.match_strategy_get(uuid)', 'execute')
   and not has_function_privilege('anon', 'public.match_strategy_save(uuid,text,jsonb,integer)', 'execute')
   and not has_function_privilege('anon', 'public.match_strategy_plays_save(uuid,jsonb)', 'execute')
   and not has_function_privilege('service_role', 'public.match_strategy_save(uuid,text,jsonb,integer)', 'execute')
   and has_function_privilege('authenticated', 'public.match_strategy_get(uuid)', 'execute')
   and has_function_privilege('authenticated', 'public.match_strategy_save(uuid,text,jsonb,integer)', 'execute'), '');
 perform pg_temp.rec(27, 'the helpers are closed to every browser role',
   not has_function_privilege('authenticated', 'scouting_private.strategy_can_edit(uuid,text)', 'execute')
   and not has_function_privilege('authenticated', 'scouting_private.strategy_coach_ranges(uuid)', 'execute')
   and not has_function_privilege('anon', 'scouting_private.strategy_valid_plan(jsonb)', 'execute'), '');
 perform pg_temp.rec(28, 'the security watch wraps the three (save and get are watched)',
   to_regprocedure('public.match_strategy_save__unwatched(uuid,text,jsonb,integer)') is not null
   and to_regprocedure('public.match_strategy_get__unwatched(uuid)') is not null
   and to_regprocedure('public.match_strategy_plays_save__unwatched(uuid,jsonb)') is not null, '');
end
$checks$;

select n, check_name as check, result, detail from t60_results
union all
select 999, 'summary', case when count(*) filter (where result = 'FAIL') = 0 then 'PASS' else 'FAIL' end,
       format('%s PASS, %s FAIL, %s SKIP', count(*) filter (where result = 'PASS'), count(*) filter (where result = 'FAIL'), count(*) filter (where result = 'SKIP'))
  from t60_results
order by 1;
rollback;
