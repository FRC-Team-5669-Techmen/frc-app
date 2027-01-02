-- Disposable fixtures, one transaction, no changes persist.
-- Run after 0068. Read every PASS/FAIL row and the summary.
begin;
create temp table t68_results(n int primary key, check_name text, result text, detail text) on commit drop;
create temp table t68_fx(a uuid default gen_random_uuid(), b uuid default gen_random_uuid(), c uuid default gen_random_uuid(), d uuid default gen_random_uuid()) on commit drop;
insert into t68_fx default values;
grant all on t68_results, t68_fx to authenticated, anon;
insert into auth.users(id,email) select a, a || '@example.invalid' from t68_fx union all select b,b || '@example.invalid' from t68_fx union all select c,c || '@example.invalid' from t68_fx union all select d,d || '@example.invalid' from t68_fx;
insert into public.profiles(id) select a from t68_fx union all select b from t68_fx union all select c from t68_fx union all select d from t68_fx on conflict do nothing;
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
 insert into t68_results values(n,label,case when coalesce(ok,false) then 'PASS' else 'FAIL' end,detail)
$fn$;
do $checks$
declare x t68_fx; a_in uuid; b_in uuid; c_in uuid; asked timestamptz; n int; v text;
begin
 select * into x from t68_fx;
 -- Close everyone else's sessions first, so the count below is only this fixture's.
 perform public.auto_close_open_checkins();
 -- a: 30 hours ago, sign-out waiting. b: 3 days ago, nothing waiting. c: signed in just now, so the 22:00 cutoff can never fall inside it (an hour ago failed every night from 10 to 11 PM). d: closed normally.
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.a,'in','nfc','build',now()-interval '30 hours') returning id into a_in;
 asked := now()-interval '29 hours';
 insert into public.signout_requests(member_id,in_event_id,note,cleanup_confirmed,location,requested_at) values(x.a,a_in,'Wired the panel',true,'shop',asked);
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.b,'in','nfc','build',now()-interval '3 days') returning id into b_in;
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.c,'in','nfc','volunteer',now()) returning id into c_in;
 insert into public.attendance_events(user_id,type,method,category,event_time,note) values(x.d,'in','nfc','build',now()-interval '30 hours',null),(x.d,'out','nfc','build',now()-interval '27 hours','Done');
 n := public.auto_close_open_checkins();
 perform pg_temp.rec(1,'the nightly run closes exactly the two sessions that are over',n=2,n::text);
 perform pg_temp.rec(2,'a waiting sign-out closes at the time it was asked, note kept, for review',exists(select 1 from public.attendance_events where user_id=x.a and type='out' and method='auto_close' and event_time=asked and note='Wired the panel') and exists(select 1 from public.session_reviews where checkin_id=a_in and status='pending'));
 perform pg_temp.rec(3,'a session missed for days is closed too, before now, for review',exists(select 1 from public.attendance_events where user_id=x.b and type='out' and method='auto_close' and event_time>now()-interval '3 days' and event_time<now()) and exists(select 1 from public.session_reviews where checkin_id=b_in and status='pending'));
 perform pg_temp.rec(4,'a session open now is left alone',(select count(*) from public.attendance_events where user_id=x.c)=1 and not exists(select 1 from public.session_reviews where checkin_id=c_in));
 perform pg_temp.rec(5,'a session already closed gets no second OUT',(select count(*) from public.attendance_events where user_id=x.d)=2);
 n := public.auto_close_open_checkins();
 perform pg_temp.rec(6,'a second run closes nothing more',n=0,n::text);
 v := pg_temp.call_as(x.c,'select public.auto_close_open_checkins()::text');
 perform pg_temp.rec(7,'clients cannot run it',v like 'err:%' and not has_function_privilege('authenticated','public.auto_close_open_checkins()','execute') and not has_function_privilege('anon','public.auto_close_open_checkins()','execute'),v);
 perform pg_temp.rec(8,'it is scheduled once, at 08:00 UTC',(select count(*) from cron.job where jobname='auto-close-checkins' and schedule='0 8 * * *')=1);
end $checks$;
select n,check_name as check,result,detail from t68_results union all select 999,'summary',case when count(*) filter(where result='FAIL')=0 then 'PASS' else 'FAIL' end,format('%s PASS, %s FAIL',count(*) filter(where result='PASS'),count(*) filter(where result='FAIL')) from t68_results order by 1;
rollback;
