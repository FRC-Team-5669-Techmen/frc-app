-- Disposable fixtures, one transaction, no changes persist.
-- Run after 0058. Read every PASS/FAIL row and the summary. The two-phone race
-- itself is concurrent and lives in tools/sql-harness/season-day.mjs.
begin;
create temp table t58_results(n int primary key, check_name text, result text, detail text) on commit drop;
create temp table t58_fx(s1 uuid default gen_random_uuid(), s2 uuid default gen_random_uuid(), m uuid default gen_random_uuid()) on commit drop;
insert into t58_fx default values;
grant all on t58_results, t58_fx to authenticated, anon;
insert into auth.users(id,email) select s1, s1 || '@example.invalid' from t58_fx union all select s2, s2 || '@example.invalid' from t58_fx union all select m, m || '@example.invalid' from t58_fx;
insert into public.profiles(id) select s1 from t58_fx union all select s2 from t58_fx union all select m from t58_fx on conflict do nothing;
update public.profiles set approved=true where id in (select s1 from t58_fx union all select s2 from t58_fx union all select m from t58_fx);
delete from public.member_roles where member_id in (select s1 from t58_fx union all select s2 from t58_fx union all select m from t58_fx);
insert into public.member_roles(member_id,role) select s1,'student' from t58_fx union all select s2,'student' from t58_fx union all select m,'mentor' from t58_fx;
create function pg_temp.call_as(who uuid, sql text) returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims',json_build_object('sub',who,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',coalesce(who::text,''),true);
  perform set_config('role',case when who is null then 'anon' else 'authenticated' end,true);
  begin execute sql into v; exception when others then v := 'err:' || sqlstate; end;
  reset role;
  perform set_config('request.jwt.claims','',true);
  perform set_config('request.jwt.claim.sub','',true);
  return coalesce(v,'null');
end $fn$;
create function pg_temp.rec(n int,label text,ok boolean,detail text default '') returns void language sql as $fn$
 insert into t58_results values(n,label,case when coalesce(ok,false) then 'PASS' else 'FAIL' end,detail)
$fn$;
do $checks$
declare x t58_fx; v text; n int;
begin
  select * into x from t58_fx;
  perform pg_temp.call_as(x.s1, $q$select public.attendance_record('in','shop','nfc','build',true,null,null)$q$);
  perform pg_temp.call_as(x.s2, $q$select public.attendance_record('in','shop','nfc','build',true,null,null)$q$);
  perform pg_temp.call_as(x.s1, $q$select (public.request_signout('Wired the PDH',true,'shop','nfc')).id::text$q$);
  perform pg_temp.call_as(x.s2, $q$select (public.request_signout('Cut tube stock',true,'shop','nfc')).id::text$q$);
  v := pg_temp.call_as(x.s1, 'select public.approve_all_signouts()::text');
  perform pg_temp.rec(1,'a student without the capability cannot Approve all', v='err:42501', v);
  v := pg_temp.call_as(x.m, 'select public.approve_all_signouts()::text');
  perform pg_temp.rec(2,'the first press counts the two it approved', v='2', v);
  select count(*) into n from public.attendance_events where user_id in (x.s1,x.s2) and type='out';
  perform pg_temp.rec(3,'both students have one OUT', n=2, n::text);
  v := pg_temp.call_as(x.m, 'select public.approve_all_signouts()::text');
  perform pg_temp.rec(4,'a second press counts nothing (already decided)', v='0', v);
  select count(*) into n from public.signout_requests where member_id in (x.s1,x.s2) and status='approved' and decided_by=x.m;
  perform pg_temp.rec(5,'both requests are approved by the mentor', n=2, n::text);
  select count(*) into n from pg_proc where proname in ('approve_all_signouts','approve_all_signouts__unwatched') and pg_get_functiondef(oid) like '%decided_at=now()%';
  perform pg_temp.rec(6,'the deployed body counts only rows this call decided', n=1, n::text);
  select count(*) into n from information_schema.routine_privileges where routine_name='approve_all_signouts' and grantee='anon';
  perform pg_temp.rec(7,'anon cannot execute it', n=0, n::text);
end $checks$;
select n, check_name, result, detail from t58_results order by n;
select count(*) filter (where result='PASS') || '/' || count(*) || ' checks passed' as summary from t58_results;
rollback;
