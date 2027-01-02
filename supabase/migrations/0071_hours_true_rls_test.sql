-- Disposable fixtures, one transaction, no changes persist.
-- Run after 0071. Read every PASS/FAIL row and the summary.
begin;
create temp table t71_results(n int primary key, check_name text, result text, detail text) on commit drop;
create temp table t71_fx(s uuid default gen_random_uuid(), l uuid default gen_random_uuid(), m uuid default gen_random_uuid(), a uuid default gen_random_uuid(),
  p uuid default gen_random_uuid(), q uuid default gen_random_uuid(), r uuid default gen_random_uuid(),
  d1 uuid default gen_random_uuid(), d2 uuid default gen_random_uuid(), d3 uuid default gen_random_uuid(), d4 uuid default gen_random_uuid(), d5 uuid default gen_random_uuid(), d6 uuid default gen_random_uuid()) on commit drop;
insert into t71_fx default values;
grant all on t71_results, t71_fx to authenticated, anon;
create temp table t71_ids(id uuid) on commit drop;
insert into t71_ids select unnest(array[s,l,m,a,p,q,r,d1,d2,d3,d4,d5,d6]) from t71_fx;
insert into auth.users(id,email) select id, id || '@example.invalid' from t71_ids;
insert into public.profiles(id) select id from t71_ids on conflict do nothing;
update public.profiles set approved=true where id in (select id from t71_ids);
delete from public.member_roles where member_id in (select id from t71_ids);
insert into public.member_roles(member_id,role) select id,'student' from t71_ids;
update public.member_roles set role='lead' where member_id=(select l from t71_fx);
update public.member_roles set role='mentor' where member_id=(select m from t71_fx);
update public.member_roles set role='admin' where member_id=(select a from t71_fx);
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
 insert into t71_results values(n,label,case when coalesce(ok,false) then 'PASS' else 'FAIL' end,detail)
$fn$;
-- A refused call answers 'err:<code>'; as an id that is simply no id, so one
-- broken rule turns its own check red without stopping the rest.
create function pg_temp.uid(v text) returns uuid language sql as $fn$
 select case when v ~ '^[0-9a-f-]{36}$' then v::uuid end
$fn$;
create function pg_temp.kinds(who uuid) returns text language sql as $fn$
 select coalesce(string_agg(type,',' order by event_time,id),'') from public.attendance_events where user_id=who
$fn$;
-- One transaction has one now(), and a client scan is stamped with it: move a
-- member's events back so the next one is later, as it is between real taps.
create function pg_temp.age(who uuid, by interval default interval '1 minute') returns void language sql as $fn$
 update public.attendance_events set event_time = event_time - by where user_id=who
$fn$;
create function pg_temp.day_hours(who uuid, d date) returns numeric language sql as $fn$
 select public._member_hours(who, public._la_start(d), public._la_start(d+1))
$fn$;
do $checks$
declare x t71_fx; v text; v2 text; e1 uuid; e2 uuid; req uuid; req2 uuid; d date := date '2027-01-09'; n int;
  scan text; scan_out text; ask text := $q$select (public.request_signout('Wired the intake',true,'shop','nfc')).id::text$q$;
begin
 select * into x from t71_fx;
 scan := $q$insert into public.attendance_events(user_id,type,method,category) values(auth.uid(),'in','nfc','build') returning id::text$q$;
 scan_out := $q$insert into public.attendance_events(user_id,type,method,note) values(auth.uid(),'out','nfc','Cleaned the bench') returning id::text$q$;

 -- 1. Weekly hours: a sign-out written long after the day still pairs.
 insert into public.attendance_events(user_id,type,method,category,event_time) values
   (x.p,'in','nfc','build',public._la_start(d)+interval '23 hours'),(x.p,'out','manual','build',public._la_start(d+1)+interval '14 hours');
 perform pg_temp.rec(1,'a session signed out 15 hours later counts its capped 12 hours on the day it began',pg_temp.day_hours(x.p,d)=12,pg_temp.day_hours(x.p,d)::text);
 perform pg_temp.rec(2,'and nothing on the next day',pg_temp.day_hours(x.p,d+1)=0,pg_temp.day_hours(x.p,d+1)::text);
 insert into public.attendance_events(user_id,type,method,category,event_time) values
   (x.q,'in','nfc','build',public._la_start(d)+interval '15 hours') returning id into e1;
 insert into public.attendance_events(user_id,type,method,category,event_time) values
   (x.q,'out','nfc','build',public._la_start(d)+interval '17 hours') returning id into e2;
 perform pg_temp.rec(3,'an ordinary two hour session still counts two',pg_temp.day_hours(x.q,d)=2,pg_temp.day_hours(x.q,d)::text);
 insert into public.session_reviews(user_id,checkin_id,checkout_id,status) values(x.q,e1,e2,'pending');
 perform pg_temp.rec(4,'a session waiting for review still counts nothing',pg_temp.day_hours(x.q,d)=0,pg_temp.day_hours(x.q,d)::text);

 -- 2. A lead is staff: two taps are one check-in.
 v := pg_temp.call_as(x.l,scan); perform pg_temp.age(x.l); v2 := pg_temp.call_as(x.l,scan);
 perform pg_temp.rec(5,'a lead who taps twice has one check-in',v not like 'err:%' and v2='err:22023' and pg_temp.kinds(x.l)='in',v2 || ' ' || pg_temp.kinds(x.l));
 v := pg_temp.call_as(x.s,scan); perform pg_temp.age(x.s); v2 := pg_temp.call_as(x.s,scan);
 perform pg_temp.rec(6,'a student who taps twice still has one check-in',v2='err:22023' and pg_temp.kinds(x.s)='in',v2);
 v := pg_temp.call_as(x.l,$q$insert into public.attendance_events(user_id,type,method,category,manual_entry) values(auth.uid(),'in','nfc','build',true) returning id::text$q$);
 perform pg_temp.rec(7,'no client can mark its own scan as a staff correction',v='err:42501' and pg_temp.kinds(x.l)='in',v);
 -- A correction through the staff tool is still allowed to write a second IN.
 v := pg_temp.call_as(x.m,format($q$select public.staff_add_event(%L,'in',now()-interval '5 minutes','build','Backfilled a missed scan')::text$q$,x.m));
 v2 := pg_temp.call_as(x.m,format($q$select public.staff_add_event(%L,'in',now()-interval '4 minutes','build','Backfilled a missed scan')::text$q$,x.m));
 perform pg_temp.rec(8,'an audited staff correction is not blocked',v not like 'err:%' and v2 not like 'err:%' and pg_temp.kinds(x.m)='in,in',v2);
 delete from public.attendance_events where user_id=x.m;

 -- 3. A lead signs out once.
 v := pg_temp.call_as(x.l,scan_out); perform pg_temp.age(x.l); v2 := pg_temp.call_as(x.l,scan_out);
 perform pg_temp.rec(9,'a lead signs out directly with a note',v not like 'err:%' and pg_temp.kinds(x.l)='in,out',v);
 perform pg_temp.rec(10,'a second sign-out has nothing to close and writes nothing',v2='err:P0002' and pg_temp.kinds(x.l)='in,out',v2);
 v := pg_temp.call_as(x.s,scan_out);
 perform pg_temp.rec(11,'a student''s direct sign-out of FRC hours still needs approval',v='err:42501' and pg_temp.kinds(x.s)='in',v);
 -- A lead's session forgotten yesterday closes for review on the next tap.
 perform pg_temp.age(x.l, interval '40 hours');
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.l,'in','nfc','build',now()-interval '30 hours') returning id into e1;
 v := pg_temp.call_as(x.l,scan);
 perform pg_temp.rec(12,'a lead''s session forgotten yesterday closes for review, then the new one starts',v not like 'err:%' and pg_temp.kinds(x.l)='in,out,in,out,in'
   and exists(select 1 from public.session_reviews where checkin_id=e1 and status='pending'),v || ' ' || pg_temp.kinds(x.l));

 -- 4. A request belongs to the session that is open now.
 req := pg_temp.uid(pg_temp.call_as(x.s,ask));
 perform pg_temp.rec(13,'asking twice in one session is one request',pg_temp.call_as(x.s,ask)=req::text and (select count(*) from public.signout_requests where member_id=x.s)=1);
 v := pg_temp.call_as(x.m,format($q$select public.staff_add_event(%L,'out',now()-interval '30 seconds','build','Reconstructed a missing checkout')::text$q$,x.s));
 v := pg_temp.call_as(x.s,scan);
 v2 := pg_temp.call_as(x.s,ask);
 perform pg_temp.rec(14,'after a staff correction and a new check-in, asking makes a new request for the new session',v2 not like 'err:%' and v2<>req::text
   and (select in_event_id::text from public.signout_requests where id=pg_temp.uid(v2))=v,v2);
 perform pg_temp.rec(15,'the old request is withdrawn with a reason',(select status||'|'||coalesce(reason,'') from public.signout_requests where id=req) like 'withdrawn|That session already ended%',
   (select status from public.signout_requests where id=req));
 req2 := pg_temp.uid(v2);
 v := pg_temp.call_as(x.m,format($q$select (public.approve_signout(%L)).status$q$,req2));
 perform pg_temp.rec(16,'approving it signs the student out',v='approved' and pg_temp.kinds(x.s)='in,out,in,out',v || ' ' || pg_temp.kinds(x.s));
 v := pg_temp.call_as(x.s,ask);
 perform pg_temp.rec(17,'asking while signed out is refused',v='err:P0002',v);

 -- 5. Quick pulse.
 v := pg_temp.call_as(x.s,format($q$select public.staff_pulse(%L,'in',null)::text$q$,x.r));
 perform pg_temp.rec(18,'a student cannot pulse anyone',v='err:42501' and pg_temp.kinds(x.r)='',v);
 perform pg_temp.rec(19,'anon cannot call it, a signed-in member can reach its check',not has_function_privilege('anon','public.staff_pulse(uuid,text,uuid)','execute') and has_function_privilege('authenticated','public.staff_pulse(uuid,text,uuid)','execute'));
 v := pg_temp.call_as(x.m,format($q$select public.staff_pulse(%L,'in',null)::text$q$,x.r)); e1 := pg_temp.uid(v);
 perform pg_temp.rec(20,'a mentor signs a student in, marked as a staff entry and audited',e1 is not null
   and exists(select 1 from public.attendance_events where id=e1 and manual_entry and overridden_by=x.m and type='in')
   and exists(select 1 from public.attendance_audit where event_id=e1 and actor_id=x.m and reason='Staff override from the presence board'),v);
 v := pg_temp.call_as(x.l,format($q$select public.staff_pulse(%L,'in',null)::text$q$,x.r));
 perform pg_temp.rec(21,'a second staff tap from a screen that read nothing is refused',v='err:22023' and pg_temp.kinds(x.r)='in',v);
 v := pg_temp.call_as(x.l,format($q$select public.staff_pulse(%L,'in',%L)::text$q$,x.r,e1));
 perform pg_temp.rec(22,'signing in someone already in is refused',v='err:22023' and pg_temp.kinds(x.r)='in',v);
 v := pg_temp.call_as(x.l,format($q$select public.staff_pulse(%L,'out',%L)::text$q$,x.r,gen_random_uuid()));
 perform pg_temp.rec(23,'a sign-out aimed at an event that is not the newest is refused',v='err:22023' and pg_temp.kinds(x.r)='in',v);
 req := pg_temp.uid(pg_temp.call_as(x.r,ask));
 v := pg_temp.call_as(x.l,format($q$select public.staff_pulse(%L,'out',%L)::text$q$,x.r,e1));
 perform pg_temp.rec(24,'a staff sign-out never skips a waiting note',v='err:22023' and pg_temp.kinds(x.r)='in' and (select status from public.signout_requests where id=req)='pending',v);
 v := pg_temp.call_as(x.r,$q$select public.withdraw_signout()::text$q$);
 v := pg_temp.call_as(x.l,format($q$select public.staff_pulse(%L,'out',%L)::text$q$,x.r,e1)); e2 := pg_temp.uid(v);
 perform pg_temp.rec(25,'with nothing waiting, the sign-out is written after the sign-in',e2 is not null and pg_temp.kinds(x.r)='in,out'
   and (select o.event_time > i.event_time from public.attendance_events o, public.attendance_events i where o.id=e2 and i.id=e1),v);
 v := pg_temp.call_as(x.l,format($q$select public.staff_pulse(%L,'out',%L)::text$q$,x.r,e2));
 perform pg_temp.rec(26,'signing out someone already out is refused',v='err:22023' and pg_temp.kinds(x.r)='in,out',v);
 delete from public.attendance_events where user_id=x.r;
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.r,'in','nfc','build',now()-interval '30 hours') returning id into e1;
 v := pg_temp.call_as(x.m,format($q$select public.staff_pulse(%L,'in',%L)::text$q$,x.r,e1));
 perform pg_temp.rec(27,'a pulse over a session forgotten yesterday closes it for review first',v not like 'err:%' and pg_temp.kinds(x.r)='in,out,in'
   and exists(select 1 from public.session_reviews where checkin_id=e1 and status='pending'),v || ' ' || pg_temp.kinds(x.r));

 -- 6. Merging accounts whose sign-ins overlap.
 perform pg_temp.call_as(x.a,format($q$select public.staff_add_manual_session(%L,%L,%L,'build','Fictional session')::text$q$,x.d1,'2027-01-09 08:00-08','2027-01-09 11:00-08'));
 perform pg_temp.call_as(x.a,format($q$select public.staff_add_manual_session(%L,%L,%L,'build','Fictional session')::text$q$,x.d2,'2027-01-09 09:00-08','2027-01-09 10:00-08'));
 v := pg_temp.call_as(x.a,format($q$select public.admin_merge_member(%L,%L,'Duplicate account')::text$q$,x.d1,x.d2));
 perform pg_temp.rec(28,'two accounts signed in at the same time do not merge, and both keep their hours',v='err:22023' and pg_temp.day_hours(x.d1,d)=3 and pg_temp.day_hours(x.d2,d)=1,v);
 perform pg_temp.rec(29,'the refusal names the day',public._merge_attendance_overlap(x.d1,x.d2)='January 9, 2027' and public._merge_attendance_overlap(x.d2,x.d1)='January 9, 2027',public._merge_attendance_overlap(x.d1,x.d2));
 perform pg_temp.call_as(x.a,format($q$select public.staff_add_manual_session(%L,%L,%L,'build','Fictional session')::text$q$,x.d3,'2027-01-09 08:00-08','2027-01-09 09:00-08'));
 perform pg_temp.call_as(x.a,format($q$select public.staff_add_manual_session(%L,%L,%L,'build','Fictional session')::text$q$,x.d4,'2027-01-09 10:00-08','2027-01-09 12:00-08'));
 v := pg_temp.call_as(x.a,format($q$select public.admin_merge_member(%L,%L,'Duplicate account')::text$q$,x.d3,x.d4));
 perform pg_temp.rec(30,'two accounts with sessions one after the other merge into three hours',v not like 'err:%' and pg_temp.day_hours(x.d4,d)=3 and pg_temp.kinds(x.d3)='',v);
 -- An IN nobody closed counts nothing before or after; it is no reason to stop.
 insert into public.attendance_events(user_id,type,method,category,event_time) values(x.d5,'in','nfc','build','2027-01-08 15:00-08');
 perform pg_temp.call_as(x.a,format($q$select public.staff_add_manual_session(%L,%L,%L,'build','Fictional session')::text$q$,x.d6,'2027-01-09 10:00-08','2027-01-09 12:00-08'));
 v := pg_temp.call_as(x.a,format($q$select public.admin_merge_member(%L,%L,'Duplicate account')::text$q$,x.d5,x.d6));
 perform pg_temp.rec(31,'a sign-in nobody closed does not block a merge',v not like 'err:%' and pg_temp.day_hours(x.d6,d)=2,v);
 perform pg_temp.rec(32,'the internal helpers are closed to clients',not has_function_privilege('authenticated','public._merge_attendance_overlap(uuid,uuid)','execute')
   and not has_function_privilege('anon','public._merge_attendance_overlap(uuid,uuid)','execute')
   and not has_function_privilege('authenticated','public._member_hours(uuid,timestamptz,timestamptz)','execute'));
end $checks$;
select n,check_name as check,result,detail from t71_results union all select 999,'summary',case when count(*) filter(where result='FAIL')=0 then 'PASS' else 'FAIL' end,format('%s PASS, %s FAIL',count(*) filter(where result='PASS'),count(*) filter(where result='FAIL')) from t71_results order by 1;
rollback;
