-- ============================================================
-- 0053_scout_shift_pings test. Run AFTER 0053. SAFE ON LIVE DATA: one
-- transaction ending in ROLLBACK. ONE ROW PER CHECK plus a "summary" row.
-- Actors: a mentor (M, a scouting manager), two approved students (S, T) and
-- a parent-only account (P). Every refusal is paired with an accepted call
-- on the same fixture, and every "no ping" with a ping in the same run.
-- The timing cases are the ones tests/scouting-shift-pings.test.js runs
-- against src/scouting/shiftPings.js (lead 2, end window 2, gap lead + 2).
-- ============================================================
begin;

do $applied$
begin
  if to_regprocedure('public.scouting_shift_pings_run(timestamptz)') is null then
    raise exception 'Cannot test: 0053_scout_shift_pings.sql has not been applied';
  end if;
end
$applied$;

create temp table t53_results(n int primary key, check_name text, result text, detail text) on commit drop;
create function pg_temp.rec(n int, label text, ok boolean, detail text default '') returns void language sql as $fn$
 insert into t53_results values(n, label, case when ok is null then 'SKIP' when ok then 'PASS' else 'FAIL' end, detail);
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

do $checks$
#variable_conflict use_variable
declare m uuid; s uuid; t uuid; p uuid; e uuid := gen_random_uuid(); e2 uuid := gen_random_uuid(); old uuid := gen_random_uuid();
  v text; v2 text; n int; k text;
begin
 select member_id into m from public.member_roles where role='mentor' order by member_id limit 1;
 select p0.id into s from public.profiles p0 where p0.approved and exists(select 1 from public.member_roles r where r.member_id=p0.id and role='student') and not exists(select 1 from public.member_roles r where r.member_id=p0.id and role in ('parent','admin','mentor','lead')) order by p0.id limit 1;
 select p0.id into t from public.profiles p0 where p0.approved and p0.id<>s and exists(select 1 from public.member_roles r where r.member_id=p0.id and role='student') and not exists(select 1 from public.member_roles r where r.member_id=p0.id and role in ('parent','admin','mentor','lead')) order by p0.id limit 1;
 select member_id into p from public.member_roles where role='parent' and not exists(select 1 from public.member_roles r where r.member_id=member_roles.member_id and r.role in ('admin','mentor','lead','student')) order by member_id limit 1;
 if m is null or s is null or t is null or p is null then raise exception '0053 test needs a mentor, two approved students and a parent-only account'; end if;
 update public.profiles set status='active', approved=true where id in (s,t,m);
 insert into public.events(id,title,kind,starts_at,ends_at) values
   (e,'0053 test','competition',now()-interval '1 hour',now()+interval '8 hours'),
   (e2,'0053 second','competition',now()-interval '1 hour',now()+interval '8 hours'),
   (old,'0053 last week','competition',now()-interval '9 days',now()-interval '8 days');
 -- S: Q5 to Q8 (one shift), Q13 (a gap of 5 is a new shift), Q21. T: super
 -- scout on Q6's red alliance, and a CANCELLED robot in Q20.
 insert into public.scouting_records(id,event_id,member_id,kind,team_number,match_key,payload,version) values
   (gen_random_uuid(),e,m,'assignment',254,'2026cabl_qm5',jsonb_build_object('assignee',s,'status','assigned'),1),
   (gen_random_uuid(),e,m,'assignment',1678,'qm6',jsonb_build_object('assignee',s,'status','assigned'),1),
   (gen_random_uuid(),e,m,'assignment',973,'Q7',jsonb_build_object('assignee',s,'status','assigned'),1),
   (gen_random_uuid(),e,m,'assignment',118,'8',jsonb_build_object('assignee',s,'status','assigned'),1),
   (gen_random_uuid(),e,m,'assignment',2056,'qm13',jsonb_build_object('assignee',s,'status','assigned'),1),
   (gen_random_uuid(),e,m,'assignment',4414,'qm21',jsonb_build_object('assignee',s,'status','assigned'),1),
   (gen_random_uuid(),e,m,'assignment',4414,'qm6',jsonb_build_object('assignee',t,'status','assigned','role','super','alliance','red','teams',jsonb_build_array(4414,1538,5669)),1),
   (gen_random_uuid(),e,m,'assignment',604,'qm20',jsonb_build_object('assignee',t,'status','cancelled'),1);

 -- Reading and settings.
 v := pg_temp.val_as(s, format('select public.scouting_pings_get(%L)::text', e));
 perform pg_temp.rec(1, 'a student reads the ping settings: on, 2 matches ahead (positive control)', pg_temp.jp(v,'{pings_on}') = 'true' and pg_temp.jp(v,'{ping_lead}') = '2', left(v, 120));
 v := pg_temp.val_as(p, format('select public.scouting_pings_get(%L)::text', e));
 perform pg_temp.rec(2, 'a parent-only account cannot read them', v like 'err:42501:%', left(v, 80));
 v := pg_temp.val_as(s, format('select public.scouting_ping_settings_set(%L,null,3,%L)::text', e, 'Section 104'));
 v2 := pg_temp.val_as(m, format('select public.scouting_ping_settings_set(%L,null,null,%L)::text', e, 'Section 104, row 3'));
 perform pg_temp.rec(3, 'a student cannot change settings; a scouting manager can, on the same event',
   v like 'err:42501:%' and pg_temp.jp(v2,'{meet_at}') = 'Section 104, row 3' and pg_temp.jp(v2,'{ping_lead}') = '2', left(v, 40) || ' | ' || left(v2, 80));
 v := pg_temp.val_as(m, format('select public.scouting_ping_settings_set(%L,null,5,null)::text', e));
 v2 := pg_temp.val_as(m, format('select public.scouting_ping_settings_set(%L,null,null,null)::text', e));
 perform pg_temp.rec(4, 'a lead of 5 matches and an empty change are refused', v like 'err:22023:%' and v2 like 'err:22023:%', left(v, 40) || ' | ' || left(v2, 40));

 -- Field reports.
 v := pg_temp.val_as(s, format('select public.scouting_field_seen(%L,3,%L,%L)::text', e, 'tba', '2026cabl'));
 perform pg_temp.rec(5, 'a student''s panel reports Q3 from The Blue Alliance, and the event key is kept',
   pg_temp.jp(v,'{field_match}') = '3' and pg_temp.jp(v,'{field_via}') = 'tba' and pg_temp.jp(v,'{tba_key}') = '2026cabl', left(v, 160));
 v := pg_temp.val_as(s, format('select public.scouting_field_seen(%L,2,%L,null)::text', e, 'nexus'));
 perform pg_temp.rec(6, 'a report behind the field never moves it back', pg_temp.jp(v,'{field_match}') = '3', left(v, 80));
 v := pg_temp.val_as(s, format('select public.scouting_field_seen(%L,10,%L,null)::text', e, 'nexus'));
 v2 := pg_temp.val_as(p, format('select public.scouting_field_seen(%L,4,%L,null)::text', e, 'tba'));
 perform pg_temp.rec(7, 'a student cannot jump it 7 matches; a parent-only account cannot report at all', v like 'err:22023:%' and v2 like 'err:42501:%', left(v, 60) || ' | ' || left(v2, 40));
 v := pg_temp.val_as(s, format('select public.scouting_field_seen(%L,4,%L,null)::text', old, 'tba'));
 v2 := pg_temp.val_as(s, format('select public.scouting_field_seen(%L,4,%L,%L)::text', e2, 'carrier pigeon', null));
 perform pg_temp.rec(8, 'an event that ended last week, and an unknown source, are refused', v like 'err:22023:%' and v2 like 'err:22023:%', left(v, 40) || ' | ' || left(v2, 40));

 -- Pings at Q3: S's shift (Q5) starts in 2 matches; T's (Q6) is 3 away.
 n := public.scouting_shift_pings_run(now());
 perform pg_temp.rec(9, 'at Q3 one ping: S, shift Q5 to Q8 starting in 2', n = 1 and exists(select 1 from public.schedule_reminders_sent where key = 'scoutshift:start:' || e || ':' || s || ':5'), n::text);
 perform pg_temp.rec(10, 'T, 3 matches away, is not pinged yet', not exists(select 1 from public.schedule_reminders_sent where key like 'scoutshift:%:' || e || ':' || t || ':%'), '');
 n := public.scouting_shift_pings_run(now() + interval '1 minute');
 perform pg_temp.rec(11, 'a minute later nothing goes out again (one ping per shift)', n = 0, n::text);
 perform pg_temp.val_as(s, format('select public.scouting_field_seen(%L,4,%L,null)::text', e, 'nexus'));
 n := public.scouting_shift_pings_run(now());
 perform pg_temp.rec(12, 'at Q4 the super scout T is pinged for Q6', n = 1 and exists(select 1 from public.schedule_reminders_sent where key = 'scoutshift:start:' || e || ':' || t || ':6'), n::text);

 -- Q9: S's Q5 to Q8 is done (end ping); T's Q6 ended 3 matches ago (stale, nothing); S's Q13 is 4 away.
 v := pg_temp.val_as(m, format('select public.scouting_field_seen(%L,9,%L,null)::text', e, 'tba'));
 n := public.scouting_shift_pings_run(now());
 perform pg_temp.rec(13, 'a manager may move it 5 ahead; at Q9 S gets the end of Q5 to Q8 and nothing else',
   pg_temp.jp(v,'{field_match}') = '9' and n = 1 and exists(select 1 from public.schedule_reminders_sent where key = 'scoutshift:end:' || e || ':' || s || ':8'), n::text || ' ' || left(v, 60));
 perform pg_temp.rec(14, 'a shift ended further back than the window (T, Q6, at Q9) sends no stale ping, and a gap of 5 is a new shift (no start for Q13 yet)',
   not exists(select 1 from public.schedule_reminders_sent where key = 'scoutshift:end:' || e || ':' || t || ':6')
   and not exists(select 1 from public.schedule_reminders_sent where key = 'scoutshift:start:' || e || ':' || s || ':13'), '');

 -- Q19: S's Q21 starts in 2; T's cancelled Q20 never counts.
 update public.scouting_now set field_at = now() - interval '20 minutes' where event_id = e;
 v := pg_temp.val_as(s, format('select public.scouting_field_seen(%L,19,%L,null)::text', e, 'nexus'));
 n := public.scouting_shift_pings_run(now());
 perform pg_temp.rec(15, 'after 15 quiet minutes a student may report a long jump; at Q19 S is pinged for Q21',
   pg_temp.jp(v,'{field_match}') = '19' and n = 1 and exists(select 1 from public.schedule_reminders_sent where key = 'scoutshift:start:' || e || ':' || s || ':21'), n::text || ' ' || left(v, 60));
 perform pg_temp.rec(16, 'a cancelled assignment (T, Q20) is never pinged', not exists(select 1 from public.schedule_reminders_sent where key like 'scoutshift:%:' || e || ':' || t || ':20'), '');

 -- Pings off, then on.
 perform pg_temp.val_as(m, format('select public.scouting_ping_settings_set(%L,false,null,null)::text', e));
 perform public.scouting_field_push('2026cabl', 22, 'nexus');
 n := public.scouting_shift_pings_run(now());
 perform pg_temp.rec(17, 'with pings off, Q22 (the end of S''s Q21) sends nothing', n = 0, n::text);
 perform pg_temp.val_as(m, format('select public.scouting_ping_settings_set(%L,true,null,null)::text', e));
 n := public.scouting_shift_pings_run(now());
 perform pg_temp.rec(18, 'turned back on, the same match sends the end ping', n = 1 and exists(select 1 from public.schedule_reminders_sent where key = 'scoutshift:end:' || e || ':' || s || ':21'), n::text);

 -- The webhook path and who may run things.
 n := public.scouting_field_push('2026zzzz', 30, 'nexus');
 k := n::text || ',' || public.scouting_field_push('2026cabl', 30, 'nexus');
 k := k || ',' || public.scouting_field_push('2026cabl', 25, 'nexus');
 perform pg_temp.rec(19, 'the webhook push moves only the event with that key, and only forward (0 for another key, then 1 row, then 0 backwards)',
   k = '0,1,0' and (select field_match from public.scouting_now where event_id = e) = 30, k);
 v := pg_temp.val_as(m, 'select public.scouting_shift_pings_run(now())::text');
 v2 := pg_temp.val_as(m, $q$select public.scouting_field_push('2026cabl', 40, 'nexus')::text$q$);
 perform pg_temp.rec(20, 'no signed-in member, even a mentor, can run the pings or push the field', v like 'err:42501:%' and v2 like 'err:42501:%', left(v, 40) || ' | ' || left(v2, 40));
 perform pg_temp.rec(21, 'anon cannot read, set or report; members can; only the service role runs and pushes',
   not has_function_privilege('anon', 'public.scouting_pings_get(uuid)', 'execute')
   and not has_function_privilege('anon', 'public.scouting_field_seen(uuid,integer,text,text)', 'execute')
   and not has_function_privilege('anon', 'public.scouting_ping_settings_set(uuid,boolean,integer,text)', 'execute')
   and has_function_privilege('authenticated', 'public.scouting_field_seen(uuid,integer,text,text)', 'execute')
   and not has_function_privilege('authenticated', 'public.scouting_shift_pings_run(timestamptz)', 'execute')
   and has_function_privilege('service_role', 'public.scouting_shift_pings_run(timestamptz)', 'execute'), '');
 v := pg_temp.val_as(s, format('select count(*)::text from public.scouting_now where event_id = %L', e));
 perform pg_temp.rec(22, 'the scouting_now table stays closed to clients (its row exists: check 19)', v like 'err:42501:%', left(v, 60));

 -- A brand-new event: the first report is taken whatever its number.
 v := pg_temp.val_as(s, format('select public.scouting_field_seen(%L,40,%L,null)::text', e2, 'tba'));
 perform pg_temp.rec(23, 'the first report on an event with no current match is taken (Q40)', pg_temp.jp(v,'{field_match}') = '40', left(v, 80));
 v2 := pg_temp.val_as(s, format('select public.scouting_field_seen(%L,12,%L,null)::text', e2, 'tba'));
 v := pg_temp.val_as(m, format('select public.scouting_field_seen(%L,12,%L,null)::text', e2, 'tba'));
 perform pg_temp.rec(25, 'a bad report is undone by a manager (Q40 back to Q12); a student''s same report leaves it at Q40',
   pg_temp.jp(v2,'{field_match}') = '40' and pg_temp.jp(v,'{field_match}') = '12', left(v2, 60) || ' | ' || left(v, 60));
 perform pg_temp.rec(24, 'the match key forms read as shifts.matchNumber reads them',
   scouting_private.qual_number('2026cabl_qm12') = 12 and scouting_private.qual_number('Q7') = 7 and scouting_private.qual_number('8') = 8
   and scouting_private.qual_number('qm012') = 12 and scouting_private.qual_number('sf1m1') is null and scouting_private.qual_number('pm3') is null
   and scouting_private.qual_number('2026cabl_12') is null and scouting_private.qual_number('1000') is null, '');
end
$checks$;

select n, check_name as check, result, detail from t53_results
union all
select 999, 'summary', case when count(*) filter (where result = 'FAIL') = 0 then 'PASS' else 'FAIL' end,
       format('%s PASS, %s FAIL, %s SKIP', count(*) filter (where result = 'PASS'), count(*) filter (where result = 'FAIL'), count(*) filter (where result = 'SKIP'))
  from t53_results
order by 1;
rollback;
