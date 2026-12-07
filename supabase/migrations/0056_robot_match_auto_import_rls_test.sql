-- ============================================================
-- 0056_robot_match_auto_import test. Run AFTER 0056. SAFE ON LIVE DATA: one
-- transaction ending in ROLLBACK. ONE ROW PER CHECK plus a "summary" row.
-- Actors: a mentor (M, staff, pinned as the account the connector acts as),
-- an approved student (S), a student holding robot.matches (L), a parent-only
-- account (P), anon, and service_role (the scheduled sync). Every refusal is
-- paired with an accepted call on the same fixture.
-- ============================================================
begin;

do $applied$
begin
  if to_regprocedure('public.robot_match_auto_import(text,jsonb,jsonb,jsonb)') is null then
    raise exception 'Cannot test: 0056_robot_match_auto_import.sql has not been applied';
  end if;
end
$applied$;

create temp table t56_results(n int primary key, check_name text, result text, detail text) on commit drop;
create function pg_temp.rec(n int, label text, ok boolean, detail text default '') returns void language sql as $fn$
 insert into t56_results values(n, label, case when coalesce(ok, false) then 'PASS' else 'FAIL' end, detail);
$fn$;
-- Run q as a role: 'service' (the sync), 'anon', or a member id (authenticated).
create function pg_temp.val_as(who text, q text) returns text language plpgsql as $fn$
declare v text;
begin
 if who = 'service' then
   perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
   perform set_config('request.jwt.claim.sub', '', true);
   perform set_config('request.jwt.claim.role', 'service_role', true);
   perform set_config('role', 'service_role', true);
 elsif who = 'anon' then
   perform set_config('request.jwt.claims', '{"role":"anon"}', true);
   perform set_config('request.jwt.claim.sub', '', true);
   perform set_config('role', 'anon', true);
 else
   perform set_config('request.jwt.claim.sub', who, true);
   perform set_config('request.jwt.claims', jsonb_build_object('sub', who, 'role', 'authenticated')::text, true);
   perform set_config('role', 'authenticated', true);
 end if;
 begin execute q into v; v := coalesce(v, 'null'); exception when others then v := 'err:' || sqlstate || ':' || sqlerrm; end;
 reset role;
 perform set_config('request.jwt.claim.sub', '', true);
 perform set_config('request.jwt.claims', '', true);
 perform set_config('request.jwt.claim.role', '', true);
 return v;
end
$fn$;
create function pg_temp.jp(v text, path text[]) returns text language plpgsql as $fn$
begin return v::jsonb #>> path; exception when others then return null; end
$fn$;
create temp table t56_file(raw jsonb) on commit drop;
insert into t56_file values ($json${"schema": 1, "kind": "practice", "robotMatch": 9, "startedAt": "2026-10-28T10:36:05.893", "fms": false, "alliance": "blue", "station": 2,
 "autoName": "T56 Auto", "driver": "", "operator": "", "coach": "", "batteryLabel": "", "durationSeconds": 150.0,
 "scoring": {"autoBalls": 2, "ballsHubOpen": 8, "ballsHubClosed": 1, "passes": 3, "ballsTotal": 14, "readyWhileRtHeldPct": 71.5, "notReadySecondsByReason": {"hood": 2.5}},
 "battery": {"start": 12.9, "end": 12.0, "min": 10.2, "brownouts": 0},
 "can": {"busOffEvents": 0, "utilizationMaxPct": 61.2}, "phases": [{"phase": "AUTO", "seconds": 20, "shots": 2}], "events": [{"t": 0.1, "text": "aim ON"}]}$json$::jsonb);
create function pg_temp.f(started text) returns jsonb language sql as $fn$
 select jsonb_set(raw, '{startedAt}', to_jsonb(started)) from t56_file
$fn$;
grant select on t56_file to authenticated, service_role;
-- An import, then who the request is, in one transaction (the leak a missing restore would cause).
create function pg_temp.after_import(raw jsonb) returns text language plpgsql as $fn$
declare r jsonb;
begin
 r := public.robot_match_auto_import('t56_auto_practice_9.json', raw, '{}', '[]');
 return (r ->> 'status') || ' ' || coalesce(auth.uid()::text, 'none') || ' ' || coalesce(auth.role(), 'none');
end
$fn$;

do $checks$
#variable_conflict use_variable
declare m uuid; s uuid; l uuid; p uuid; b uuid; rt uuid; v text; v2 text; n int; t0 text; t1 text; t2 text; rid uuid; v_rows jsonb;
begin
 select member_id into m from public.member_roles where role='mentor' order by member_id limit 1;
 select p0.id into s from public.profiles p0 where p0.approved and exists(select 1 from public.member_roles r where r.member_id=p0.id and role='student') and not exists(select 1 from public.member_roles r where r.member_id=p0.id and role in ('parent','admin','mentor','lead')) order by p0.id limit 1;
 select p0.id into l from public.profiles p0 where p0.approved and p0.id<>s and exists(select 1 from public.member_roles r where r.member_id=p0.id and role='student') and not exists(select 1 from public.member_roles r where r.member_id=p0.id and role in ('parent','admin','mentor','lead')) order by p0.id limit 1;
 select member_id into p from public.member_roles where role='parent' and not exists(select 1 from public.member_roles r where r.member_id=member_roles.member_id and r.role in ('admin','mentor','lead','student')) order by member_id limit 1;
 if m is null or s is null or l is null or p is null then raise exception '0056 test needs a mentor, two approved students and a parent-only account'; end if;
 update public.profiles set status='active', approved=true where id in (s,l,m);
 insert into public.member_permissions (member_id, capability, granted_by) values (l, 'robot.matches', m) on conflict do nothing;
 insert into public.connector_settings (id, allowed_member) values (true, m) on conflict (id) do update set allowed_member = excluded.allowed_member;
 insert into public.batteries (label, status, charge_state) values ('T56', 'competition', 'charged') returning id into b;
 insert into public.auto_routines (name, description, created_by, updated_by) values ('T56 Auto', 'test', m, m) returning id into rt;
 update public.robot_match_sync set enabled = true, last_commit = null, requested_at = null;
 update private.robot_match_sync_config set url = null, secret = null;
 t0 := to_char((now() - interval '1 hour') at time zone 'America/Los_Angeles', 'YYYY-MM-DD"T"HH24:MI:SS');
 t1 := to_char((now() - interval '3 hours') at time zone 'America/Los_Angeles', 'YYYY-MM-DD"T"HH24:MI:SS');
 t2 := to_char((now() - interval '5 hours') at time zone 'America/Los_Angeles', 'YYYY-MM-DD"T"HH24:MI:SS');

 perform pg_temp.rec(1, 'the account an automatic import acts as is the one the connector acts as (an approved mentor)', public._rm_sync_actor() = m, coalesce(public._rm_sync_actor()::text, 'null'));

 -- Who may call the service-only writes.
 v := pg_temp.val_as(s::text, format($q$select public.robot_match_auto_import('t56_s_practice_1.json', %L, '{}', '[]')::text$q$, pg_temp.f(t0)));
 v2 := pg_temp.val_as(m::text, format($q$select public.robot_match_auto_import('t56_m_practice_1.json', %L, '{}', '[]')::text$q$, pg_temp.f(t0)));
 perform pg_temp.rec(2, 'a student and even a mentor cannot call the automatic import from the browser (permission denied)', v like 'err:42501:%' and v2 like 'err:42501:%', left(v, 40) || ' | ' || left(v2, 40));
 v := pg_temp.val_as('anon', format($q$select public.robot_match_auto_import('t56_a_practice_1.json', %L, '{}', '[]')::text$q$, pg_temp.f(t0)));
 perform pg_temp.rec(3, 'anon cannot call it either; nothing was stored by any refused call', v like 'err:42501:%'
   and not exists(select 1 from public.robot_matches where file_name in ('t56_s_practice_1.json', 't56_m_practice_1.json', 't56_a_practice_1.json')), left(v, 40));

 -- The service role: positive control for all of the above.
 v := pg_temp.val_as('service', format($q$select public.robot_match_auto_import('t56_auto_practice_9.json', %L, %L, %L)::text$q$,
        pg_temp.f(t0), jsonb_build_object('driver', s, 'battery', b, 'routine', rt), '["operator \"Sam\" could be two members"]'));
 rid := (pg_temp.jp(v, '{match_id}'))::uuid;
 perform pg_temp.rec(4, 'the service role imports a file: one match row, the whole file kept, stamped as the mentor (positive control)',
   pg_temp.jp(v, '{status}') = 'imported' and exists(select 1 from public.robot_matches where id = rid and file_name = 't56_auto_practice_9.json' and created_by = m
     and raw #>> '{can,utilizationMaxPct}' = '61.2' and ready_pct = 71.5 and passes = 3), left(v, 120));
 perform pg_temp.rec(5, 'the same rules as a writer''s import: the battery run and the driver''s drive time, once each, logged by the mentor',
   exists(select 1 from public.battery_runs where notes = 'Robot match file t56_auto_practice_9.json' and battery_id = b and member_id = m)
   and exists(select 1 from public.drive_sessions where notes = 'Robot match file t56_auto_practice_9.json' and member_id = s and logged_by = m), '');
 perform pg_temp.rec(6, 'the outcome is recorded per file with the crew names that need a choice',
   exists(select 1 from public.robot_match_sync_files where file_name = 't56_auto_practice_9.json' and status = 'imported' and match_id = rid and tries = 1 and jsonb_array_length(needs) = 1), '');
 v := pg_temp.val_as('service', format($q$select pg_temp.after_import(%L)$q$, pg_temp.f(t2)));
 perform pg_temp.rec(7, 'in the same request, right after an import, the caller is the service role again, not the mentor', v = 'already none service_role', v);

 -- Idempotent.
 v := pg_temp.val_as('service', format($q$select public.robot_match_auto_import('t56_auto_practice_9.json', %L, %L, '[]')::text$q$, pg_temp.f(t0), jsonb_build_object('driver', s, 'battery', b)));
 select count(*) into n from public.battery_runs where notes = 'Robot match file t56_auto_practice_9.json';
 perform pg_temp.rec(8, 'the same file again changes nothing: status already, one row, one battery run, still imported with its needs, tries 3',
   pg_temp.jp(v, '{status}') = 'already' and n = 1 and (select count(*) from public.robot_matches where file_name = 't56_auto_practice_9.json') = 1
   and exists(select 1 from public.robot_match_sync_files where file_name = 't56_auto_practice_9.json' and tries = 3 and status = 'imported' and jsonb_array_length(needs) = 1), left(v, 60) || ' runs ' || n);

 -- A file the database refuses is recorded as failed, nothing stored.
 v := pg_temp.val_as('service', format($q$select public.robot_match_auto_import('t56_bad_practice_2.json', %L, '{}', '[]')::text$q$, pg_temp.f(t0) - 'schema'));
 perform pg_temp.rec(9, 'a file with no schema version fails with the reason, and no match row is written',
   pg_temp.jp(v, '{status}') = 'failed' and not exists(select 1 from public.robot_matches where file_name = 't56_bad_practice_2.json')
   and exists(select 1 from public.robot_match_sync_files where file_name = 't56_bad_practice_2.json' and status = 'failed' and error like '%schema version%'), left(v, 100));

 -- Auto runs: written only when the file says how the auto went.
 perform pg_temp.rec(10, 'a schema 1 file (no auto result) logs no auto run even with the routine linked', exists(select 1 from public.robot_matches where id = rid and routine_id = rt and auto_run_id is null), '');
 v := pg_temp.val_as('service', format($q$select public.robot_match_auto_import('t56_autorun_practice_3.json', %L, %L, '[]')::text$q$,
        jsonb_set(pg_temp.f(t1), '{auto}', '{"result": "partial", "problem": "missed the second piece"}'), jsonb_build_object('routine', rt, 'battery', b)));
 perform pg_temp.rec(11, 'a file that carries auto.result partial logs one auto run at the match time, by the mentor, with the problem (positive control)',
   exists(select 1 from public.robot_matches x join public.auto_runs a on a.id = x.auto_run_id where x.file_name = 't56_autorun_practice_3.json'
     and a.result = 'partial' and a.problem = 'missed the second piece' and a.member_id = m and a.routine_id = rt and a.ran_at = x.started_at), left(v, 80));

 -- On and off.
 v := pg_temp.val_as(s::text, 'select public.robot_match_sync_set(false)::text');
 v2 := pg_temp.val_as(l::text, 'select public.robot_match_sync_set(false)::text');
 perform pg_temp.rec(12, 'a plain student cannot turn the automatic import off; a robot.matches holder can', v like 'err:42501:%' and pg_temp.jp(v2, '{enabled}') = 'false', left(v, 40) || ' | ' || left(v2, 60));
 v := pg_temp.val_as('service', format($q$select public.robot_match_auto_import('t56_off_practice_4.json', %L, '{}', '[]')::text$q$, pg_temp.f(t2)));
 perform pg_temp.rec(13, 'while it is off, the sync imports nothing', pg_temp.jp(v, '{status}') = 'paused' and not exists(select 1 from public.robot_matches where file_name = 't56_off_practice_4.json'), left(v, 40));
 v := pg_temp.val_as(m::text, 'select public.robot_match_sync_set(true)::text');
 v2 := pg_temp.val_as('service', format($q$select public.robot_match_auto_import('t56_off_practice_4.json', %L, '{}', '[]')::text$q$, pg_temp.f(t2)));
 perform pg_temp.rec(14, 'turned back on, the same file imports', pg_temp.jp(v2, '{status}') = 'imported', left(v2, 40));

 -- Reading the status.
 v := pg_temp.val_as(s::text, 'select count(*)::text from public.robot_match_sync_files');
 v2 := pg_temp.val_as(p::text, 'select count(*)::text from public.robot_match_sync_files');
 perform pg_temp.rec(15, 'an approved student reads the per-file outcomes; a parent-only account reads none', v::int >= 4 and v2 = '0', v || ' vs ' || v2);
 v := pg_temp.val_as('anon', 'select count(*)::text from public.robot_match_sync');
 v2 := pg_temp.val_as(s::text, 'select count(*)::text from public.robot_match_sync');
 perform pg_temp.rec(16, 'anon cannot read the sync state; a student reads its one row', v like 'err:42501:%' and v2 = '1', v || ' | ' || v2);
 v := pg_temp.val_as(m::text, $q$update public.robot_match_sync set enabled = false returning 1$q$);
 v2 := pg_temp.val_as(m::text, $q$insert into public.robot_match_sync_files (file_name, status) values ('t56_x.json', 'imported') returning 1$q$);
 perform pg_temp.rec(17, 'nobody writes the two tables directly, staff included', v like 'err:42501:%' and v2 like 'err:42501:%' and (select enabled from public.robot_match_sync), left(v, 30) || ' | ' || left(v2, 30));

 -- A run's summary and the files the sync could not read.
 v := pg_temp.val_as(m::text, $q$select public.robot_match_sync_finish('abc1234', '{"imported": 2}', '[]')::text$q$);
 v2 := pg_temp.val_as('service', $q$select public.robot_match_sync_finish('abc1234', '{"imported": 2, "checked": 5}', '[{"file": "t56_unreadable_practice_5.json", "error": "This file is not valid JSON."}]')::text$q$);
 perform pg_temp.rec(18, 'only the service role records a run: the commit, the import time and count, and the unreadable file with its reason',
   v like 'err:42501:%' and exists(select 1 from public.robot_match_sync where last_commit = 'abc1234' and last_imported_count = 2 and last_imported_at is not null and last_change_at is not null)
   and exists(select 1 from public.robot_match_sync_files where file_name = 't56_unreadable_practice_5.json' and status = 'failed' and error = 'This file is not valid JSON.'), left(v, 30) || ' | ' || left(v2, 60));
 v2 := pg_temp.val_as('service', $q$select public.robot_match_sync_finish(null, '{"imported": 0}', '[{"file": "t56_auto_practice_9.json", "error": "x"}]')::text$q$);
 perform pg_temp.rec(19, 'a failure report never overwrites a file that already imported; a run with nothing new keeps the last import time and commit',
   exists(select 1 from public.robot_match_sync_files where file_name = 't56_auto_practice_9.json' and status = 'imported')
   and exists(select 1 from public.robot_match_sync where last_commit = 'abc1234' and last_imported_count = 2), left(v2, 60));

 -- Load tests through the sync.
 v_rows := jsonb_build_array(jsonb_build_object('time', t1, 'kind', 'load_test', 'battery', 't 56', 'rest_v', '12.9', 'resistance_mohm', '19.5', 'min_v', '11.4', 'verdict', 'normal'));
 v := pg_temp.val_as(s::text, format($q$select public.robot_match_auto_load_tests(%L)::text$q$, v_rows));
 v2 := pg_temp.val_as('service', format($q$select public.robot_match_auto_load_tests(%L)::text$q$, v_rows));
 perform pg_temp.rec(20, 'pit load tests: refused from the browser, imported by the sync as the mentor (one bench test, robot R 19.5)',
   v like 'err:42501:%' and jsonb_array_length((v2::jsonb) -> 'imported') = 1
   and exists(select 1 from public.battery_runs where battery_id = b and kind = 'bench_test' and robot_resistance_mohm = 19.5 and member_id = m), left(v, 30) || ' | ' || left(v2, 100));
 v2 := pg_temp.val_as('service', format($q$select public.robot_match_auto_load_tests(%L)::text$q$, v_rows));
 perform pg_temp.rec(21, 'the same rows again import nothing (deduped on battery and time)', pg_temp.jp(v2, '{already}') = '1' and jsonb_array_length((v2::jsonb) -> 'imported') = 0, left(v2, 80));

 -- Check now, and the schedule.
 v := pg_temp.val_as(s::text, 'select public.robot_match_sync_check_now()::text');
 v2 := pg_temp.val_as(m::text, 'select public.robot_match_sync_check_now()::text');
 perform pg_temp.rec(22, 'a plain student cannot start a check; staff can, and with no URL set it says not configured and sends nothing',
   v like 'err:42501:%' and pg_temp.jp(v2, '{status}') = 'not_configured', left(v, 30) || ' | ' || v2);
 update private.robot_match_sync_config set url = 'https://example.test/api/robot-match-sync', secret = 'test-secret-0123456789abcdef';
 select count(*) into n from net._requests;
 v := pg_temp.val_as(l::text, 'select public.robot_match_sync_check_now()::text');
 v2 := pg_temp.val_as(m::text, 'select public.robot_match_sync_check_now()::text');
 perform pg_temp.rec(23, 'configured: one request to the URL with the secret header; a second within a minute is too soon',
   pg_temp.jp(v, '{status}') = 'requested' and pg_temp.jp(v2, '{status}') = 'too_soon'
   and (select count(*) from net._requests) = n + 1
   and exists(select 1 from net._requests where url = 'https://example.test/api/robot-match-sync' and headers ->> 'x-sync-secret' = 'test-secret-0123456789abcdef' and body ->> 'force' = 'true'), v || ' | ' || v2);
 perform pg_temp.rec(24, 'the 10-minute schedule exists (where pg_cron is present)', to_regnamespace('cron') is null or exists(select 1 from cron.job where jobname = 'robot-match-sync' and schedule = '*/10 * * * *'), '');

 -- Internal helpers are closed to every browser role.
 perform pg_temp.rec(25, 'the helpers that act as staff, post the secret or run as a trigger are closed to every API role (and the config table too)',
   not has_function_privilege('authenticated', 'public._rm_sync_become(uuid)', 'execute') and not has_function_privilege('anon', 'public._rm_sync_become(uuid)', 'execute')
   and not has_function_privilege('authenticated', 'public._rm_sync_actor()', 'execute') and not has_function_privilege('authenticated', 'public.invoke_robot_match_sync(boolean)', 'execute')
   and not has_function_privilege('authenticated', 'public.robot_match_sync_finish(text,jsonb,jsonb)', 'execute')
   and not has_table_privilege('authenticated', 'private.robot_match_sync_config', 'select')
   and not has_function_privilege('service_role', 'public._rm_auto_run()', 'execute') and not has_function_privilege('service_role', 'public._rm_sync_become(uuid)', 'execute'), '');
 perform pg_temp.rec(26, 'positive: the service role may run the three sync writes, and authenticated the two writer calls',
   has_function_privilege('service_role', 'public.robot_match_auto_import(text,jsonb,jsonb,jsonb)', 'execute')
   and has_function_privilege('service_role', 'public.robot_match_sync_finish(text,jsonb,jsonb)', 'execute')
   and has_function_privilege('service_role', 'public.robot_match_auto_load_tests(jsonb)', 'execute')
   and has_function_privilege('authenticated', 'public.robot_match_sync_set(boolean)', 'execute')
   and has_function_privilege('authenticated', 'public.robot_match_sync_check_now()', 'execute'), '');
end
$checks$;

select n, check_name as check, result, detail from t56_results
union all
select 999, 'summary', case when count(*) filter (where result = 'FAIL') = 0 then 'PASS' else 'FAIL' end,
       format('%s PASS, %s FAIL, %s SKIP', count(*) filter (where result = 'PASS'), count(*) filter (where result = 'FAIL'), count(*) filter (where result = 'SKIP'))
  from t56_results
order by 1;
rollback;
