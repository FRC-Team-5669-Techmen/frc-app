-- Disposable fixtures, one transaction, no changes persist.
-- Run after 0069. Read every PASS/FAIL row and the summary.
begin;
create temp table t69_results(n int primary key, check_name text, result text, detail text) on commit drop;
create temp table t69_fx(s uuid default gen_random_uuid(), o uuid default gen_random_uuid(), u uuid default gen_random_uuid(), w uuid default gen_random_uuid(), m uuid default gen_random_uuid()) on commit drop;
insert into t69_fx default values;
grant all on t69_results, t69_fx to authenticated, anon;
create temp table t69_ids(id uuid) on commit drop;
insert into t69_ids select unnest(array[s,o,u,w,m]) from t69_fx;
insert into auth.users(id,email) select id, id || '@example.invalid' from t69_ids;
insert into public.profiles(id) select id from t69_ids on conflict do nothing;
update public.profiles set approved=true where id in (select id from t69_ids);
update public.profiles set approved=false where id in (select u from t69_fx);
delete from public.member_roles where member_id in (select id from t69_ids);
insert into public.member_roles(member_id,role) select s,'student' from t69_fx union all select o,'student' from t69_fx union all select u,'student' from t69_fx union all select w,'student' from t69_fx union all select m,'mentor' from t69_fx;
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
 insert into t69_results values(n,label,case when coalesce(ok,false) then 'PASS' else 'FAIL' end,detail)
$fn$;
do $checks$
declare x t69_fx; v text; req uuid; s_in uuid; o_in uuid; w_in uuid; w_out uuid; d date; h numeric; wk date; team uuid; mrow uuid;
begin
 select * into x from t69_fx;
 -- s: the Friday path. FRC hours open since the meeting, a sign-out already asked for.
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.s,'in','nfc','build',now()-interval '80 minutes') returning id into s_in;
 v := pg_temp.call_as(x.s,$q$select (public.request_signout('Wired the intake',true,'shop','nfc')).id::text$q$); req := v::uuid;
 v := pg_temp.call_as(x.s,$q$select public.switch_to_fll('fll-room',null,'  ')::text$q$);
 perform pg_temp.rec(1,'the switch needs a work note, and a refusal changes nothing',v='err:22023' and (select count(*) from public.attendance_events where user_id=x.s)=1 and (select status from public.signout_requests where id=req)='pending',v);
 v := pg_temp.call_as(x.s,$q$select public.switch_to_fll('fll-room',null,'Wired the intake')::text$q$);
 perform pg_temp.rec(2,'a student with FRC hours open starts FLL in one step, no approval',v not like 'err:%' and (select string_agg(type||':'||coalesce(category,'-'),',' order by event_time,id) from public.attendance_events where user_id=x.s)='in:build,out:build,in:volunteer',v);
 perform pg_temp.rec(3,'the FRC session ends now, with its note, counting and not waiting for review',exists(select 1 from public.attendance_events where user_id=x.s and type='out' and note='Wired the intake' and event_time between now()-interval '1 minute' and now()+interval '1 minute') and public._member_hours(x.s,now()-interval '1 day',now()+interval '1 day')=1.33 and not exists(select 1 from public.session_reviews where checkin_id=s_in),public._member_hours(x.s,now()-interval '1 day',now()+interval '1 day')::text);
 perform pg_temp.rec(4,'the waiting sign-out request is withdrawn with a reason',(select status from public.signout_requests where id=req)='withdrawn' and (select reason from public.signout_requests where id=req) like 'Switched to FLL%');
 v := pg_temp.call_as(x.s,$q$select public.switch_to_fll('fll-room',null,'Wired the intake')::text$q$);
 perform pg_temp.rec(5,'a second switch after a lost answer writes nothing',v='err:P0002' and (select count(*) from public.attendance_events where user_id=x.s)=3,v);

 -- o: the guard still holds outside the switch.
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.o,'in','nfc','build',now()-interval '3 hours') returning id into o_in;
 v := pg_temp.call_as(x.o,format($q$insert into public.attendance_events(user_id,type,method,note) values(%L,'out','nfc','Leaving now') returning id::text$q$,x.o));
 perform pg_temp.rec(6,'a direct sign-out of FRC hours still needs approval',v='err:42501' and (select count(*) from public.attendance_events where user_id=x.o)=1,v);
 delete from public.attendance_events where user_id=x.o and id<>o_in;
 -- The switch flag is off again after a switch in the same transaction.
 perform pg_temp.rec(7,'the switch flag does not outlive the switch',coalesce(current_setting('app.signout_switch',true),'off')<>'on',current_setting('app.signout_switch',true));

 -- u: not approved, with an open session.
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.u,'in','nfc','build',now()-interval '1 hour');
 v := pg_temp.call_as(x.u,$q$select public.switch_to_fll('fll-room',null,'Not on the team')::text$q$);
 perform pg_temp.rec(8,'an account nobody approved cannot switch',v='err:42501' and (select count(*) from public.attendance_events where user_id=x.u)=1,v);
 v := pg_temp.call_as(null,$q$select public.switch_to_fll('fll-room',null,'No account')::text$q$);
 perform pg_temp.rec(9,'anon cannot call the switch',v='err:42501' and not has_function_privilege('anon','public.switch_to_fll(text,boolean,text)','execute') and has_function_privilege('authenticated','public.switch_to_fll(text,boolean,text)','execute'),v);

 -- m: a session forgotten yesterday, then a switch.
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.m,'in','nfc','build',now()-interval '30 hours') returning id into w_in;
 v := pg_temp.call_as(x.m,$q$select public.switch_to_fll('fll-room',null,'Coached FLL')::text$q$);
 perform pg_temp.rec(10,'a session forgotten yesterday closes for review, never as worked until now',v not like 'err:%' and exists(select 1 from public.session_reviews where checkin_id=w_in and status='pending') and exists(select 1 from public.attendance_events where user_id=x.m and type='out' and method='auto_close' and event_time<now()) and exists(select 1 from public.attendance_events where id::text=v and category='volunteer'),v);

 -- w: the letter's volunteer hours follow the same review rule as My Hours.
 d := public._la_date(now()-interval '10 days');
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.w,'in','nfc','volunteer',now()-interval '9 days') returning id into w_in;
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.w,'out','auto_close','volunteer',now()-interval '9 days'+interval '2 hours') returning id into w_out;
 h := public._volunteer_hours(x.w,d);
 insert into public.session_reviews(user_id,checkin_id,checkout_id,status) values(x.w,w_in,w_out,'pending');
 perform pg_temp.rec(11,'volunteer hours leave out a session waiting for review',round(h,2)=2 and public._volunteer_hours(x.w,d)=0,h || ' then ' || public._volunteer_hours(x.w,d));
 update public.session_reviews set status='voided' where checkout_id=w_out;
 perform pg_temp.rec(12,'volunteer hours leave out a voided session',public._volunteer_hours(x.w,d)=0,public._volunteer_hours(x.w,d)::text);
 delete from public.session_reviews where checkout_id=w_out;
 perform pg_temp.rec(13,'an ordinary FLL session counts',round(public._volunteer_hours(x.w,d),2)=2,public._volunteer_hours(x.w,d)::text);

 -- The two-week mentor check, with everything else about standing left alone.
 delete from public.attendance_events where category='volunteer';
 delete from public.team_weeks;
 wk := date_trunc('week',public._la_today())::date-14;
 insert into public.fll_teams(name) values('t0069 FLL') returning id into team;
 insert into public.fll_mentors(team_id,member_id,joined_at) values(team,x.o,now()-interval '60 days') returning id into mrow;
 perform pg_temp.rec(14,'two weeks in which nobody had an FLL session are not FLL weeks',not public._fll_weeks_held(wk));
 perform public._standing_evaluate_run();
 perform pg_temp.rec(15,'the daily check keeps an FLL mentor over a break with no FLL',(select removed_at from public.fll_mentors where id=mrow) is null);
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.w,'in','nfc','volunteer',public._la_start(wk+4)+interval '17 hours'),(x.w,'out','nfc','volunteer',public._la_start(wk+4)+interval '18 hours');
 perform pg_temp.rec(16,'FLL in only one of the two weeks is not two held weeks',not public._fll_weeks_held(wk));
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.w,'in','nfc','volunteer',public._la_start(wk+11)+interval '17 hours'),(x.w,'out','nfc','volunteer',public._la_start(wk+11)+interval '18 hours');
 insert into public.team_weeks(week_start,kind) values(wk+7,'break');
 perform pg_temp.rec(17,'a posted break week does not count',not public._fll_weeks_held(wk));
 delete from public.team_weeks;
 perform pg_temp.rec(18,'two ordinary FLL weeks count',public._fll_weeks_held(wk));
 perform public._standing_evaluate_run();
 perform pg_temp.rec(19,'the check still takes off a mentor who missed two held FLL weeks',(select removed_reason from public.fll_mentors where id=mrow)='two weeks with no FLL session');
 perform pg_temp.rec(20,'the internal helpers are closed to clients',not has_function_privilege('authenticated','public._fll_weeks_held(date)','execute') and not has_function_privilege('anon','public._fll_weeks_held(date)','execute') and not has_function_privilege('authenticated','public._volunteer_hours(uuid,date)','execute') and not has_function_privilege('authenticated','public.attendance_events_self_out_guard()','execute'));
end $checks$;
select n,check_name as check,result,detail from t69_results union all select 999,'summary',case when count(*) filter(where result='FAIL')=0 then 'PASS' else 'FAIL' end,format('%s PASS, %s FAIL',count(*) filter(where result='PASS'),count(*) filter(where result='FAIL')) from t69_results order by 1;
rollback;
