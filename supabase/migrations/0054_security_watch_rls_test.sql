-- 0054_security_watch_rls_test.sql
-- Fictional harness actors. Every table change is rolled back. The ring
-- lives in sequences, which a rollback does not undo, so the last check
-- erases every slot this test wrote: nothing it did is ever harvested later.
begin;
create temp table sw_results(n int primary key, check_name text, result text, detail text);
create temp table sw_fx(admin uuid, mentor uuid, student uuid, other uuid, head0 bigint);
grant all on sw_results, sw_fx to authenticated, anon;
insert into sw_fx(admin, mentor, student, other, head0) select
 (select member_id from public.member_roles where role = 'admin' order by member_id limit 1),
 (select member_id from public.member_roles m where role = 'mentor'
    and not exists (select 1 from public.member_roles a where a.member_id = m.member_id and a.role = 'admin')
    order by member_id limit 1),
 (select member_id from public.member_roles m where role = 'student'
    and not exists (select 1 from public.member_roles s where s.member_id = m.member_id and s.role in ('mentor', 'lead', 'admin'))
    order by member_id limit 1),
 (select member_id from public.member_roles m where role = 'student'
    and not exists (select 1 from public.member_roles s where s.member_id = m.member_id and s.role in ('mentor', 'lead', 'admin'))
    order by member_id offset 1 limit 1),
 (select case when is_called then last_value else 0 end from public.security_watch_head);
-- Start from an empty log so every count below is this test alone.
delete from public.security_attempts;
delete from public.security_watch_alerts;
update public.security_watch_state set harvested = (select head0 from sw_fx), pending_h = null, lost = 0;

create function pg_temp.sw_rec(n int, name text, ok boolean, detail text default null) returns void language sql as $fn$
 insert into sw_results values (n, name, case when ok then 'PASS' else 'FAIL' end, detail);
$fn$;
-- Runs sql as a caller: a member id, or null for a signed-out browser.
create function pg_temp.sw_as(who uuid, sql text) returns text language plpgsql as $fn$
declare v text;
begin
 if who is null then
   perform set_config('request.jwt.claim.sub', '', true);
   perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
   set local role anon;
 else
   perform set_config('request.jwt.claim.sub', who::text, true);
   perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
   set local role authenticated;
 end if;
 begin execute sql into v; v := coalesce(v, 'null'); exception when others then v := 'err:' || sqlstate || ':' || sqlerrm; end;
 reset role;
 perform set_config('request.jwt.claim.sub', '', true);
 perform set_config('request.jwt.claims', '', true);
 return v;
end $fn$;
-- The same call straight to the body the wrapper hides, as the same member.
create function pg_temp.sw_inner(who uuid, sql text) returns text language plpgsql as $fn$
declare v text;
begin
 perform set_config('request.jwt.claim.sub', who::text, true);
 perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
 begin execute sql into v; v := coalesce(v, 'null'); exception when others then v := 'err:' || sqlstate || ':' || sqlerrm; end;
 perform set_config('request.jwt.claim.sub', '', true);
 perform set_config('request.jwt.claims', '', true);
 return v;
end $fn$;

do $tests$
declare f sw_fx; v text; w text; n int; m int; names text; j jsonb; k int;
begin
 select * into f from sw_fx;

 -- 1-4: the log and the ring are closed to every browser role.
 select count(*), string_agg(t || ':' || r || ':' || pr, ', ') into n, names
   from unnest(array['security_attempts', 'security_watch_sites', 'security_watch_state', 'security_watch_alerts']) t,
        unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete']) pr
  where has_table_privilege(r, 'public.' || t, pr);
 perform pg_temp.sw_rec(1, 'no browser role can read or write the log tables', n = 0, names);
 perform pg_temp.sw_rec(2, 'positive: the owner can read the log', has_table_privilege('postgres', 'public.security_attempts', 'select'));
 select count(*) into n from unnest(array['security_watch_head', 'security_watch_a0', 'security_watch_b63']) s,
        unnest(array['anon', 'authenticated']) r, unnest(array['usage', 'select', 'update']) pr
  where has_sequence_privilege(r, 'public.' || s, pr);
 perform pg_temp.sw_rec(3, 'no browser role can touch the ring', n = 0);
 select count(*), string_agg(fn::text, ', ') into n, names from unnest(array[
     'public._security_watch_note(int,int,uuid)', 'public._security_watch_harvest()', 'public.security_watch_wrap_all()',
     'public.security_watch_unwrap_all()', 'public.security_watch_record(text,uuid,text)', 'public._security_watch_candidates()',
     'public._security_watch_tag(uuid)']::regprocedure[]) fn, unnest(array['anon', 'authenticated']) r
  where has_function_privilege(r, fn, 'execute');
 perform pg_temp.sw_rec(4, 'no browser role can run a watch helper', n = 0, names);
 perform pg_temp.sw_rec(5, 'positive: a signed-in member may call the summary and refresh (they check staff inside)',
   has_function_privilege('authenticated', 'public.security_watch_summary(int)', 'execute')
   and has_function_privilege('authenticated', 'public.security_watch_refresh()', 'execute')
   and not has_function_privilege('anon', 'public.security_watch_summary(int)', 'execute'));

 -- 6-7: every wrapped body is closed, every wrapper kept its grants.
 select count(*), string_agg(p.proname, ', ') into n, names from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'public' and p.proname ~ '__unwatched\Z'
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
 select count(*) into m from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'public' and p.proname ~ '__unwatched\Z';
 perform pg_temp.sw_rec(6, 'no browser role can run a hidden body, of ' || m, n = 0 and m >= 100, names);
 select count(*) into n from public.security_watch_sites s
  where not has_function_privilege('authenticated', to_regprocedure(s.name), 'execute')
    and not has_function_privilege('anon', to_regprocedure(s.name), 'execute');
 perform pg_temp.sw_rec(7, 'every wrapper is still callable from the browser as before', n = 0);

 -- 8-9: a refusal comes back exactly as before, and is noted.
 v := pg_temp.sw_as(f.student, 'select public.staff_void_event(gen_random_uuid(), ''probe'')::text');
 w := pg_temp.sw_inner(f.student, 'select public.staff_void_event__unwatched(gen_random_uuid(), ''probe'')::text');
 perform pg_temp.sw_rec(8, 'a student refusal is unchanged: same code, same sentence', v like 'err:%' and v = w, v || ' / ' || w);
 perform public._security_watch_harvest();
 select count(*) into n from public.security_attempts where kind = 'privileged' and site = 'staff_void_event' and member_id = f.student;
 perform pg_temp.sw_rec(9, 'the refusal is in the log, named', n = 1, n::text);

 -- 10: a call that names another member.
 v := pg_temp.sw_as(f.student, format('select public.admin_set_member_name(%L, ''Forged'', null)::text', f.other));
 perform public._security_watch_harvest();
 select count(*) into n from public.security_attempts where kind = 'other_member' and member_id = f.student and target_id = f.other;
 perform pg_temp.sw_rec(10, 'a refusal naming another member records both', v like 'err:%' and n = 1, v);

 -- 11: signed out.
 v := pg_temp.sw_as(null, 'select public.staff_void_event(gen_random_uuid(), ''probe'')::text');
 perform public._security_watch_harvest();
 select count(*) into n from public.security_attempts where signed_out and member_id is null and site = 'staff_void_event';
 perform pg_temp.sw_rec(11, 'a signed-out refusal is noted as signed out', v like 'err:%' and n = 1, v);

 -- 12-14: what is NOT noted.
 select count(*) into m from public.security_attempts;
 v := pg_temp.sw_as(f.mentor, 'select public.staff_void_event(gen_random_uuid(), ''probe'')::text');
 w := pg_temp.sw_as(f.admin, 'select public.staff_void_event(gen_random_uuid(), ''probe'')::text');
 perform public._security_watch_harvest();
 select count(*) into n from public.security_attempts;
 perform pg_temp.sw_rec(12, 'staff errors that are not refusals are not noted (positive: both calls ran and failed for another reason)',
   n = m and v like 'err:%' and v !~* 'permission|staff' and w like 'err:%', v || ' / ' || w);
 v := pg_temp.sw_as(f.student, 'select (public.security_watch_summary(14) is not null)::text');
 perform pg_temp.sw_rec(13, 'a student cannot read the watch', v like 'err:42501%', v);
 v := pg_temp.sw_as(f.mentor, 'select public.security_watch_summary(14)::text');
 j := v::jsonb;
 perform pg_temp.sw_rec(14, 'positive: staff read the watch, by kind, person and day',
   (j->'kinds'->>'privileged')::int = 2 and (j->'kinds'->>'other_member')::int = 1
   and jsonb_array_length(j->'days') = 14 and exists (select 1 from jsonb_array_elements(j->'people') p where (p->>'member_id')::uuid = f.student and (p->>'count')::int = 2),
   left(v, 300));

 -- 15-16: a logging fault never breaks the caller, and never turns the refusal into success.
 alter sequence public.security_watch_head rename to security_watch_head_away;
 v := pg_temp.sw_as(f.student, 'select public.staff_void_event(gen_random_uuid(), ''probe'')::text');
 alter sequence public.security_watch_head_away rename to security_watch_head;
 perform pg_temp.sw_rec(15, 'with the ring broken the refusal still comes back as itself', v = w or v like 'err:42501%' or v ~* 'permission denied', v);
 v := pg_temp.sw_as(f.admin, format('select public.admin_set_member_name(%L, ''Fixture Name'', null)::text', f.other));
 perform pg_temp.sw_rec(16, 'positive: an admin call goes straight through the wrapper', v not like 'err:%', v);

 -- 17-18: a single refusal never alerts; five in ten minutes do, once.
 perform pg_temp.sw_rec(17, 'two refusals from one student raised no alert', not exists (select 1 from public.security_watch_alerts));
 for k in 1..4 loop
   perform pg_temp.sw_as(f.student, 'select public.staff_void_event(gen_random_uuid(), ''probe'')::text');
 end loop;
 perform public._security_watch_harvest();
 perform public._security_watch_harvest();
 select count(*) into n from public.security_watch_alerts where bucket = f.student::text;
 perform pg_temp.sw_rec(18, 'a burst of refusals from one account alerts once', n = 1, n::text);

 -- 19: a failed parent link request is noted as a failed request.
 v := pg_temp.sw_as(f.student, format('select public.request_parent_link(%L, null)::text', f.other));
 perform public._security_watch_harvest();
 select count(*) into n from public.security_attempts where kind = 'request_failed' and member_id = f.student;
 perform pg_temp.sw_rec(19, 'a refused parent link request is noted', v like 'err:%' and n = 1, v);

 -- 20: a flood is counted even when the ring cannot keep each one.
 for k in 1..70 loop
   perform pg_temp.sw_as(f.other, 'select public.staff_void_event(gen_random_uuid(), ''probe'')::text');
 end loop;
 perform public._security_watch_harvest();
 select count(*) into n from public.security_attempts where kind = 'flood';
 select count(*) into m from public.security_attempts where member_id = f.other and kind = 'privileged';
 perform pg_temp.sw_rec(20, 'seventy refusals in a minute: a flood row and the last 64 kept', n = 1 and m = 64, n || '/' || m);

 -- 21: connector misuse is the server path only.
 v := pg_temp.sw_as(f.student, format('select public.security_watch_record(''connector'', %L, ''x'')::text', f.student));
 perform public.security_watch_record('connector', f.student, 'token for an account that may not connect');
 perform pg_temp.sw_rec(21, 'only the server records connector misuse (positive: the owner path writes)',
   v like 'err:42501%' and exists (select 1 from public.security_attempts where kind = 'connector'), v);

 -- 22: a second paste watches nothing new and loses nothing.
 n := public.security_watch_wrap_all();
 select count(*) into m from public._security_watch_candidates();
 perform pg_temp.sw_rec(22, 'wrapping again changes nothing', n = 0 and m = 0, n || '/' || m);
 -- 23: refresh is staff only too (positive: staff may run it).
 v := pg_temp.sw_as(f.student, 'select public.security_watch_refresh()::text');
 w := pg_temp.sw_as(f.mentor, 'select public.security_watch_refresh()::text');
 perform pg_temp.sw_rec(23, 'a student cannot run the harvest; staff can', v like 'err:42501%' and w not like 'err:%', v || ' / ' || w);
 -- 24: the wrapper kept the default arguments of the body it hides.
 perform pg_temp.sw_rec(24, 'a wrapper keeps its default arguments',
   pg_get_function_arguments('public.admin_set_member_name(uuid,text,text)'::regprocedure)
     = pg_get_function_arguments('public.admin_set_member_name__unwatched(uuid,text,text)'::regprocedure)
   and pg_get_function_arguments('public.admin_set_member_name(uuid,text,text)'::regprocedure) ~ 'DEFAULT',
   pg_get_function_arguments('public.admin_set_member_name(uuid,text,text)'::regprocedure));
end $tests$;

-- Erase every ring slot this test wrote, so nothing here is harvested later.
do $erase$
declare h bigint; h1 bigint;
begin
  select case when is_called then last_value else 0 end into h1 from public.security_watch_head;
  for h in (select head0 from sw_fx) + 1 .. h1 loop
    perform setval(('public.security_watch_b' || (h % 64))::regclass, 0, true);
  end loop;
end $erase$;

select n, check_name, result, detail from sw_results order by n;
rollback;
