-- Disposable fixtures, one transaction, no changes persist.
-- Run after 0070. Addresses are the documentation ranges (RFC 5737, RFC 3849).
begin;
create temp table t70_results(n int primary key, check_name text, result text, detail text) on commit drop;
create temp table t70_fx(s uuid default gen_random_uuid(), l uuid default gen_random_uuid(), m uuid default gen_random_uuid(), p uuid default gen_random_uuid()) on commit drop;
insert into t70_fx default values;
grant all on t70_results, t70_fx to authenticated, anon;
create temp table t70_ids(id uuid) on commit drop;
insert into t70_ids select unnest(array[s,l,m,p]) from t70_fx;
insert into auth.users(id,email) select id, id || '@example.invalid' from t70_ids;
insert into public.profiles(id) select id from t70_ids on conflict do nothing;
update public.profiles set approved=true, status='active' where id in (select id from t70_ids);
delete from public.member_roles where member_id in (select id from t70_ids);
insert into public.member_roles(member_id,role) select s,'student' from t70_fx union all select l,'lead' from t70_fx union all select m,'mentor' from t70_fx union all select p,'parent' from t70_fx;
delete from public.school_networks;
delete from public.checkin_signals;
create function pg_temp.call_as(who uuid, headers text, sql text) returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.headers',coalesce(headers,''),true);
  perform set_config('request.jwt.claims',json_build_object('sub',who,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',coalesce(who::text,''),true);
  perform set_config('role',case when who is null then 'anon' else 'authenticated' end,true);
  begin execute sql into v; exception when others then v := 'err:' || sqlstate; end;
  reset role;
  perform set_config('request.headers','',true);
  perform set_config('request.jwt.claims','',true);
  perform set_config('request.jwt.claim.sub','',true);
  return coalesce(v,'null');
end $fn$;
-- One tag check-in with those headers; answers what was kept about it.
create function pg_temp.scan(who uuid, headers text, meth text default 'nfc') returns text language plpgsql as $fn$
declare v text; k text;
begin
  delete from public.attendance_events where user_id=who;
  v := pg_temp.call_as(who,headers,format('insert into public.attendance_events(user_id,type,location,method,category) values(%L,''in'',''shop'',%L,''build'') returning id::text',who,meth));
  if v like 'err:%' then return v; end if;
  select network into k from public.checkin_signals where event_id=v::uuid;
  return coalesce(k,'nothing');
end $fn$;
create function pg_temp.rec(n int,label text,ok boolean,detail text default '') returns void language sql as $fn$
 insert into t70_results values(n,label,case when coalesce(ok,false) then 'PASS' else 'FAIL' end,detail)
$fn$;
do $checks$
declare x t70_fx; v text; r jsonb; cols text; school text := '{"cf-connecting-ip":"198.51.100.7","x-forwarded-for":"203.0.113.9, 192.0.2.1"}'; other text := '{"cf-connecting-ip":"203.0.113.50"}';
begin
 select * into x from t70_fx;
 perform pg_temp.rec(1,'before a school network is named, a scan is kept as not checked',pg_temp.scan(x.s,school)='unset');
 v := pg_temp.call_as(x.s,school,'select public.school_network_add()');
 perform pg_temp.rec(2,'a student cannot name the school network',v='err:42501' and not exists(select 1 from public.school_networks),v);
 v := pg_temp.call_as(x.l,school,'select public.school_network_add()');
 perform pg_temp.rec(3,'a student lead cannot either',v='err:42501' and not exists(select 1 from public.school_networks),v);
 v := pg_temp.call_as(x.m,'{"cf-connecting-ip":"10.1.2.3"}','select public.school_network_add()');
 perform pg_temp.rec(4,'a private address is never taken for the school',v='err:22023' and not exists(select 1 from public.school_networks),v);
 v := pg_temp.call_as(x.m,school,'select public.school_network_add()');
 perform pg_temp.rec(5,'a mentor names it in one tap, as a network and not one address',v='198.51.100.0/24',v);
 perform pg_temp.rec(6,'another phone on the school network reads school',pg_temp.scan(x.s,'{"cf-connecting-ip":"198.51.100.201"}')='school');
 perform pg_temp.rec(7,'a phone elsewhere reads other, and still checks in',pg_temp.scan(x.s,other)='other' and exists(select 1 from public.attendance_events where user_id=x.s and type='in'));
 perform pg_temp.rec(8,'without the edge header the LAST forwarded address counts',pg_temp.scan(x.s,'{"x-forwarded-for":"203.0.113.9, 198.51.100.8"}')='school');
 perform pg_temp.rec(9,'a made-up first forwarded address does not pass as school',pg_temp.scan(x.s,'{"x-forwarded-for":"198.51.100.8, 203.0.113.9"}')='other');
 perform pg_temp.rec(10,'unreadable headers never stop a scan',pg_temp.scan(x.s,'not json')='unset' and pg_temp.scan(x.s,'{"cf-connecting-ip":"nonsense"}')='unset' and pg_temp.scan(x.s,null)='unset');
 v := pg_temp.call_as(x.m,'{"cf-connecting-ip":"2001:db8:12:34::9"}','select public.school_network_add()');
 perform pg_temp.rec(11,'IPv6 is kept as a site prefix and matches',v='2001:db8:12::/48' and pg_temp.scan(x.s,'{"cf-connecting-ip":"2001:db8:12:ffff::1"}')='school',v);
 perform pg_temp.rec(12,'only tag check-ins are noted',pg_temp.scan(x.s,other,'manual')='nothing');
 delete from public.attendance_events where user_id=x.s;
 v := pg_temp.call_as(null,other,'select 1::text');
 insert into public.attendance_events(user_id,type,method,category) values(x.s,'in','nfc','build');
 perform pg_temp.rec(13,'a row written for a member by the server or staff is not noted',not exists(select 1 from public.checkin_signals where member_id=x.s));
 select string_agg(column_name,',' order by ordinal_position) into cols from information_schema.columns where table_schema='public' and table_name='checkin_signals';
 perform pg_temp.rec(14,'nothing but the word, the check-in and the time is kept',cols='event_id,member_id,network,created_at',cols);

 v := pg_temp.scan(x.s,other); v := pg_temp.scan(x.l,'{"cf-connecting-ip":"198.51.100.30"}');
 r := pg_temp.call_as(x.m,school,'select public.checkin_network_report(14)::text')::jsonb;
 perform pg_temp.rec(15,'a mentor reads the day: who was off the network, out of how many',(r->'days'->0->>'checked')::int=2 and jsonb_array_length(r->'days'->0->'other')=1 and r->'days'->0->'other'->0->>'member_id'=x.s::text and r->>'here'='school',r::text);
 perform pg_temp.rec(16,'students, student leads, parents and signed-out visitors cannot',pg_temp.call_as(x.s,school,'select public.checkin_network_report(14)::text')='err:42501' and pg_temp.call_as(x.l,school,'select public.checkin_network_report(14)::text')='err:42501' and pg_temp.call_as(x.p,school,'select public.checkin_network_report(14)::text')='err:42501' and pg_temp.call_as(null,school,'select public.checkin_network_report(14)::text')='err:42501');
 perform pg_temp.rec(17,'nobody reads or writes the tables directly, a mentor included',pg_temp.call_as(x.m,school,'select count(*)::text from public.checkin_signals')='err:42501' and pg_temp.call_as(x.m,school,'select count(*)::text from public.school_networks')='err:42501' and pg_temp.call_as(x.s,school,format('insert into public.checkin_signals(event_id,member_id,network) select id,user_id,''school'' from public.attendance_events where user_id=%L returning ''x''',x.s))='err:42501');
 v := pg_temp.call_as(x.s,school,format('select public.school_network_remove(%L)::text',(select id from public.school_networks limit 1)));
 perform pg_temp.rec(18,'a student cannot remove a school network',v='err:42501' and (select count(*) from public.school_networks)=2,v);
 v := pg_temp.call_as(x.m,school,format('select public.school_network_remove(%L)::text',(select id from public.school_networks where family(net)=6)));
 perform pg_temp.rec(19,'a mentor can',v not like 'err:%' and (select count(*) from public.school_networks)=1,v);
 update public.checkin_signals set created_at=now()-interval '46 days' where member_id=x.s;
 v := public.checkin_signals_purge()::text;
 perform pg_temp.rec(20,'after 45 days the mark is deleted, the check-in and newer marks stay',v='1' and not exists(select 1 from public.checkin_signals where member_id=x.s) and exists(select 1 from public.checkin_signals where member_id=x.l) and exists(select 1 from public.attendance_events where user_id=x.s));
 perform pg_temp.rec(21,'the internal helpers are closed to clients',not has_function_privilege('authenticated','public._request_network()','execute') and not has_function_privilege('authenticated','public._on_school_network()','execute') and not has_function_privilege('authenticated','public.checkin_signals_purge()','execute') and not has_function_privilege('anon','public.school_network_add()','execute'));
end $checks$;
select n,check_name as check,result,detail from t70_results union all select 999,'summary',case when count(*) filter(where result='FAIL')=0 then 'PASS' else 'FAIL' end,format('%s PASS, %s FAIL',count(*) filter(where result='PASS'),count(*) filter(where result='FAIL')) from t70_results order by 1;
rollback;
