-- Disposable fixtures, one transaction, no changes persist.
-- Run after 0066. Read every PASS/FAIL row and the summary.
begin;
create temp table t66_results(n int primary key, check_name text, result text, detail text) on commit drop;
create temp table t66_fx(s uuid default gen_random_uuid(), o uuid default gen_random_uuid(), u uuid default gen_random_uuid()) on commit drop;
insert into t66_fx default values;
grant all on t66_results, t66_fx to authenticated, anon;
insert into auth.users(id,email) select s, s || '@example.invalid' from t66_fx union all select o,o || '@example.invalid' from t66_fx union all select u,u || '@example.invalid' from t66_fx;
insert into public.profiles(id) select s from t66_fx union all select o from t66_fx union all select u from t66_fx on conflict do nothing;
update public.profiles set approved=true where id in (select s from t66_fx union all select o from t66_fx union all select u from t66_fx);
delete from public.member_roles where member_id in (select s from t66_fx union all select o from t66_fx union all select u from t66_fx);
insert into public.member_roles(member_id,role) select s,'student' from t66_fx union all select o,'student' from t66_fx union all select u,'student' from t66_fx;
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
 insert into t66_results values(n,label,case when coalesce(ok,false) then 'PASS' else 'FAIL' end,detail)
$fn$;
do $checks$
declare x t66_fx; v text; s_in uuid; o_in uuid; u_in uuid; req uuid; asked timestamptz; o_out timestamptz;
begin
 select * into x from t66_fx;
 -- s: yesterday's build session, a sign-out asked for and never approved (the 2026-12-18 meeting).
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.s,'in','nfc','build',now()-interval '30 hours') returning id into s_in;
 asked := now()-interval '29 hours';
 insert into public.signout_requests(member_id,in_event_id,note,cleanup_confirmed,location,requested_at) values(x.s,s_in,'Went to the meeting',true,'shop',asked) returning id into req;
 -- o: a session still open inside 12 hours (the 0046 boundary must hold).
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.o,'in','nfc','build',now()-interval '3 hours') returning id into o_in;
 -- u: yesterday's build session, no request at all (a plain forgotten tap).
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.u,'in','nfc','build',now()-interval '30 hours') returning id into u_in;

 v := pg_temp.call_as(x.s,format($q$insert into public.attendance_events(user_id,type,location,method,category) values(%L,'in','fll-room','nfc','volunteer') returning id::text$q$,x.s));
 perform pg_temp.rec(1,'a volunteer scan the next day goes through over a stale build session',v not like 'err:%' and exists(select 1 from public.attendance_events where id::text=v and type='in' and category='volunteer'),v);
 perform pg_temp.rec(2,'the stale session is closed at the moment the member asked to sign out, note kept',exists(select 1 from public.attendance_events where user_id=x.s and type='out' and method='auto_close' and event_time=asked and note='Went to the meeting' and cleanup_confirmed),v);
 perform pg_temp.rec(3,'the closed session waits for a mentor review, like an auto-close',exists(select 1 from public.session_reviews where checkin_id=s_in and status='pending'));
 perform pg_temp.rec(4,'the waiting request is withdrawn with a reason, not approved',(select status from public.signout_requests where id=req)='withdrawn' and (select reason from public.signout_requests where id=req) like 'Closed when you scanned in%');
 perform pg_temp.rec(5,'exactly IN, OUT, IN: the old session is not orphaned by a second IN',(select string_agg(type,',' order by event_time,id) from public.attendance_events where user_id=x.s)='in,out,in');

 v := pg_temp.call_as(x.o,format($q$insert into public.attendance_events(user_id,type,location,method,category) values(%L,'in','fll-room','nfc','volunteer') returning id::text$q$,x.o));
 perform pg_temp.rec(6,'a session open inside 12 hours still refuses a second IN (0046 boundary)',v='err:22023' and (select count(*) from public.attendance_events where user_id=x.o)=1 and not exists(select 1 from public.session_reviews where checkin_id=o_in),v);

 v := pg_temp.call_as(x.u,format($q$insert into public.attendance_events(user_id,type,location,method,category) values(%L,'in','shop','nfc','build') returning id::text$q$,x.u));
 select event_time into o_out from public.attendance_events where user_id=x.u and type='out';
 perform pg_temp.rec(7,'a shop scan over a stale session with no request closes it after the IN and before now, for review',v not like 'err:%' and o_out > now()-interval '30 hours' and o_out < now() and exists(select 1 from public.session_reviews where checkin_id=u_in and status='pending'),coalesce(o_out::text,'no out'));

 -- A direct auto_close OUT is still a self sign-out and still needs approval.
 delete from public.attendance_events where user_id=x.o and id<>o_in;
 v := pg_temp.call_as(x.o,format($q$insert into public.attendance_events(user_id,type,location,method,note) values(%L,'out','auto','auto_close','Leaving now') returning id::text$q$,x.o));
 perform pg_temp.rec(8,'a student cannot dress a self sign-out as an auto-close',v='err:42501' and (select count(*) from public.attendance_events where user_id=x.o)=1,v);
 perform pg_temp.rec(9,'the internal closer is not callable by clients',not has_function_privilege('authenticated','public._close_stale_session(uuid)','execute') and not has_function_privilege('anon','public._close_stale_session(uuid)','execute'));
end $checks$;
select n,check_name as check,result,detail from t66_results union all select 999,'summary',case when count(*) filter(where result='FAIL')=0 then 'PASS' else 'FAIL' end,format('%s PASS, %s FAIL',count(*) filter(where result='PASS'),count(*) filter(where result='FAIL')) from t66_results order by 1;
rollback;
