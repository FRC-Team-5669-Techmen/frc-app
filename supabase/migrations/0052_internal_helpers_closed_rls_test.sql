-- Fictional harness actors only. No change survives this transaction.
begin;
create temp table ih_results(n int primary key, check_name text, result text, detail text);
create temp table ih_fx(admin uuid, student uuid, other uuid);
grant all on ih_results, ih_fx to authenticated, anon;
insert into ih_fx(admin, student, other) select
 (select member_id from public.member_roles where role = 'admin' order by member_id limit 1),
 (select member_id from public.member_roles m where role = 'student'
    and not exists (select 1 from public.member_roles s where s.member_id = m.member_id and s.role in ('mentor', 'lead', 'admin'))
    order by member_id limit 1),
 (select member_id from public.member_roles where role = 'mentor' order by member_id limit 1);
create function pg_temp.ih_rec(n int, name text, ok boolean, detail text default null) returns void language sql as $fn$
 insert into ih_results values (n, name, case when ok then 'PASS' else 'FAIL' end, detail);
$fn$;
create function pg_temp.ih_as(who uuid, sql text) returns text language plpgsql as $fn$
declare v text;
begin
 if who is null then
   perform set_config('request.jwt.claim.sub', '', true);
   perform set_config('request.jwt.claims', '', true);
   set local role anon;
 else
   perform set_config('request.jwt.claim.sub', who::text, true);
   perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
   set local role authenticated;
 end if;
 begin execute sql into v; v := coalesce(v, 'null'); exception when others then v := 'err:' || sqlstate; end;
 reset role;
 perform set_config('request.jwt.claim.sub', '', true);
 perform set_config('request.jwt.claims', '', true);
 return v;
end $fn$;
-- Definer functions a browser role may run whose body never asks who is calling.
create function pg_temp.ih_unchecked() returns setof text language sql as $fn$
 select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosecdef and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
   and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
   and p.prosrc !~* 'auth\.uid|auth\.email|auth\.jwt|auth\.role|is_admin|is_staff|has_role|_can_see|token|_ok\(\)|_ops_mentor|_writer\(\)|_reader\(\)|scouting_private\.|connector_may_connect|p_secret'
 order by 1;
$fn$;

do $tests$
declare f ih_fx; v text; n int; names text;
begin
 select * into f from ih_fx;

 select count(*), string_agg(p.proname, ', ') into n, names from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'public' and p.proname in ('_absence_excused','_holds_cert','_member_email','_member_name','_member_since',
    '_member_suspended','_missed_kickoff','_onboarding_json','_open_probation','_parent_emails','_propose_removal',
    '_standing_member','_training_list','study_strip','study_current_streak')
   and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
 perform pg_temp.ih_rec(1, 'no browser role can run any of the fifteen helpers', n = 0, names);
 select count(*) into n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'public' and p.proname in ('_member_email','_open_probation','_propose_removal','study_strip');
 perform pg_temp.ih_rec(2, 'positive: the helpers exist, so check 1 is not counting nothing', n = 4);

 v := pg_temp.ih_as(null, format('select public._member_email(%L)', f.student));
 perform pg_temp.ih_rec(3, 'signed out: reading a member email is refused', v = 'err:42501', v);
 v := pg_temp.ih_as(f.student, format('select public._parent_emails(%L)::text', f.other));
 perform pg_temp.ih_rec(4, 'a student cannot read parent emails', v = 'err:42501', v);
 v := pg_temp.ih_as(f.student, format('select public._open_probation(%L, ''meetings'', ''forged'', current_date)', f.other));
 perform pg_temp.ih_rec(5, 'a student cannot open a probation on someone', v = 'err:42501'
   and not exists (select 1 from public.standing_records where reason = 'forged'), v);
 v := pg_temp.ih_as(null, format('select public._propose_removal(%L, ''forged'', current_date)', f.student));
 perform pg_temp.ih_rec(6, 'signed out: proposing a removal is refused', v = 'err:42501'
   and not exists (select 1 from public.standing_records where reason = 'forged'), v);

 -- Positive: the owner path the scheduled evaluation uses still works.
 perform public._open_probation(f.student, 'meetings', 'ih harness reason', current_date);
 perform pg_temp.ih_rec(7, 'positive: the internal path still opens a probation',
   exists (select 1 from public.standing_records where member_id = f.student and reason = 'ih harness reason'));
 perform pg_temp.ih_rec(8, 'positive: the owner still reads a name', public._member_name(f.admin) is not null);
 v := pg_temp.ih_as(f.student, 'select (public.study_summary() is not null)::text');
 perform pg_temp.ih_rec(9, 'positive: a student''s own study summary still loads', v = 'true', v);

 -- event_role_blocker: staff about anyone, a member about themselves, nobody else.
 v := pg_temp.ih_as(f.other, format('select coalesce(public.event_role_blocker(%L, gen_random_uuid(), ''scout''), ''none'')', f.student));
 perform pg_temp.ih_rec(10, 'positive: staff can check a member', v = 'Event not found', v);
 v := pg_temp.ih_as(f.student, format('select coalesce(public.event_role_blocker(%L, gen_random_uuid(), ''scout''), ''none'')', f.student));
 perform pg_temp.ih_rec(11, 'positive: a member can check themselves', v = 'Event not found', v);
 v := pg_temp.ih_as(f.student, format('select coalesce(public.event_role_blocker(%L, gen_random_uuid(), ''scout''), ''none'')', f.other));
 perform pg_temp.ih_rec(12, 'a student cannot check another member''s standing', v = 'err:42501', v);
 v := pg_temp.ih_as(null, format('select coalesce(public.event_role_blocker(%L, gen_random_uuid(), ''scout''), ''none'')', f.student));
 perform pg_temp.ih_rec(13, 'signed out: the role check is refused', v = 'err:42501', v);

 -- THE CENSUS. A new definer function that a browser role can run and that
 -- never asks who is calling fails here until it is closed or named below
 -- with its reason. hub_join_info and trip_join_contact answer the holder of
 -- an event's sign-up link by design (0007); _connector_registered and
 -- _connector_rows_written read the connector's own bookkeeping for
 -- connector_call, which checks its caller first.
 select count(*), string_agg(u, ', ') into n, names from pg_temp.ih_unchecked() u
  where u not in ('hub_join_info', 'trip_join_contact', '_connector_registered', '_connector_rows_written');
 perform pg_temp.ih_rec(14, 'census: no unchecked definer function is open to a browser role', n = 0, names);
 create function public.zz_ih_planted(p_member uuid) returns text language sql security definer set search_path = public
   as $p$ select 'open'::text $p$;
 select count(*) into n from pg_temp.ih_unchecked() u where u = 'zz_ih_planted';
 perform pg_temp.ih_rec(15, 'positive: the census sees a planted open function', n = 1);
 drop function public.zz_ih_planted(uuid);
end $tests$;

select n, check_name, result, detail from ih_results order by n;
rollback;
