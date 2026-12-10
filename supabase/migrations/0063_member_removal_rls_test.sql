-- ============================================================
-- 0063_member_removal_rls_test.sql
--
-- Run in the Supabase SQL editor AFTER 0063_member_removal.sql.
-- SAFE ON LIVE DATA: one transaction ending in ROLLBACK. It removes one
-- existing school-domain student as an existing admin, checks that sign-in
-- refuses them while another student still signs in, then lets them back;
-- It then deletes that student permanently and signs the same address up
-- again. Every change is rolled back. One row per check and a SUMMARY row.
--
-- MUTATION TEST: drop the 'removed' guard from claim_profile and the
-- "removed member is refused at sign-in" rows turn red; drop the is_admin()
-- check and the "student cannot remove" row turns red; keep the roles and
-- the "roles taken" row turns red. Each refusal has a positive control.
-- ============================================================

begin;

create temp table _mr (seq serial primary key, "check" text not null, result text not null, detail text) on commit drop;
grant select, insert on _mr to anon, authenticated;
grant usage on sequence _mr_seq_seq to anon, authenticated;

create function pg_temp.rec(p_check text, p_pass boolean, p_detail text default null) returns void
language sql as $f$ insert into _mr ("check", result, detail) values (p_check, case when p_pass then 'PASS' else 'FAIL' end, p_detail); $f$;

create function pg_temp.as_member(p_sub uuid, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', case when p_sub is null then 'anon' else 'authenticated' end)::text, true);
  execute format('set local role %I', case when p_sub is null then 'anon' else 'authenticated' end);
  begin
    execute p_sql into v;
  exception when others then
    v := 'err:' || sqlstate;
  end;
  execute 'reset role';
  return v;
end
$f$;

do $tests$
declare
  adm uuid; vic uuid; ctl uuid; v text; n int; att_before int; att_after int;
  vic_email text; again uuid := gen_random_uuid(); a_about uuid := gen_random_uuid(); a_actor uuid := gen_random_uuid();
begin
  select r.member_id into adm from public.member_roles r where r.role = 'admin' order by r.member_id limit 1;
  select p.id into vic from public.profiles p join auth.users u on u.id = p.id
   where p.approved and coalesce(p.status, 'active') = 'active' and p.id <> adm
     and exists (select 1 from public.allowed_domains d where d.domain = split_part(lower(u.email), '@', 2))
     and exists (select 1 from public.member_roles r where r.member_id = p.id and r.role = 'student')
     and not exists (select 1 from public.member_roles r where r.member_id = p.id and r.role <> 'student')
   order by p.id limit 1;
  select p.id into ctl from public.profiles p join auth.users u on u.id = p.id
   where p.approved and coalesce(p.status, 'active') = 'active' and p.id not in (adm, vic)
     and exists (select 1 from public.allowed_domains d where d.domain = split_part(lower(u.email), '@', 2))
     and exists (select 1 from public.member_roles r where r.member_id = p.id and r.role = 'student')
   order by p.id limit 1;
  if adm is null or vic is null or ctl is null then raise exception 'harness: needs an admin and two school-domain students'; end if;

  -- Refusals first, each with its positive control later.
  v := pg_temp.as_member(null, format('select public.admin_remove_member(%L, %L)::text', vic, 'x'));
  perform pg_temp.rec('anon cannot remove a member', v like 'err:%', v);
  v := pg_temp.as_member(ctl, format('select public.admin_remove_member(%L, %L)::text', vic, 'x'));
  perform pg_temp.rec('a student cannot remove a member', v = 'err:42501', v);
  perform pg_temp.rec('...and the member is untouched', (select status from public.profiles where id = vic) = 'active');
  v := pg_temp.as_member(adm, format('select public.admin_remove_member(%L, %L)::text', adm, 'x'));
  perform pg_temp.rec('an admin cannot remove themselves', v like 'err:%', v);
  v := pg_temp.as_member(adm, format('select public.admin_remove_member(%L, %L)::text', vic, ' '));
  perform pg_temp.rec('a reason is required', v like 'err:%', v);

  select count(*) into att_before from public.attendance_events where user_id = vic;

  -- The removal itself.
  v := pg_temp.as_member(adm, format('select public.admin_remove_member(%L, %L)->>''to''', vic, 'Removed from team'));
  perform pg_temp.rec('an admin removes the member', v = 'removed', v);
  perform pg_temp.rec('status is removed and approval cleared',
    (select status = 'removed' and not approved from public.profiles where id = vic));
  select count(*) into n from public.member_roles where member_id = vic;
  perform pg_temp.rec('every role is taken', n = 0, n::text);
  perform pg_temp.rec('one remove row in the admin log',
    (select count(*) from public.member_admin_log where member_id = vic and action = 'remove') = 1);
  select count(*) into att_after from public.attendance_events where user_id = vic;
  perform pg_temp.rec('attendance records are kept', att_after = att_before, att_before || ' -> ' || att_after);

  -- Sign-in: the removed member is refused, another student is not.
  v := pg_temp.as_member(vic, 'select public.claim_profile()::text');
  perform pg_temp.rec('a removed member is refused at sign-in', v = 'false', v);
  perform pg_temp.rec('...and stays unapproved with no role',
    (select not approved from public.profiles where id = vic)
    and not exists (select 1 from public.member_roles where member_id = vic));
  v := pg_temp.as_member(ctl, 'select public.claim_profile()::text');
  perform pg_temp.rec('another school-domain student still signs in', v = 'true', v);

  -- Letting them back: status active, then the ordinary domain rule.
  update public.profiles set status = 'active' where id = vic;
  v := pg_temp.as_member(vic, 'select public.claim_profile()::text');
  perform pg_temp.rec('set active again, the member signs in', v = 'true', v);
  perform pg_temp.rec('...approved with the student role again',
    (select approved from public.profiles where id = vic)
    and exists (select 1 from public.member_roles where member_id = vic and role = 'student'));
  select lower(email) into vic_email from auth.users where id = vic;
  perform pg_temp.rec('setting active again clears the kept address',
    not exists (select 1 from public.removed_emails where email = vic_email));

  -- Permanent delete after a removal: rows about the member go, rows where
  -- they only acted keep the row, and the address cannot come back as new.
  insert into public.attendance_audit (id, member_id, actor_id, action) values (a_about, vic, ctl, 'edit');
  insert into public.attendance_audit (id, member_id, actor_id, action) values (a_actor, ctl, vic, 'edit');
  v := pg_temp.as_member(adm, format('select public.admin_remove_member(%L, %L)->>''to''', vic, 'Removed from team'));
  perform pg_temp.rec('removed again before the delete', v = 'removed', v);
  perform pg_temp.rec('the address is kept on removal',
    exists (select 1 from public.removed_emails where email = vic_email));
  v := pg_temp.as_member(ctl, format('select public.admin_delete_member(%L)::text', vic));
  perform pg_temp.rec('a student cannot delete a member', v like 'err:%', v);
  v := pg_temp.as_member(adm, format('select public.admin_delete_member(%L)::text', vic));
  perform pg_temp.rec('an admin deletes a member a newer table names', v is null or v not like 'err:%', coalesce(v, 'ok'));
  perform pg_temp.rec('profile and sign-in account are gone',
    not exists (select 1 from public.profiles where id = vic) and not exists (select 1 from auth.users where id = vic));
  perform pg_temp.rec('a row about the member is deleted', not exists (select 1 from public.attendance_audit where id = a_about));
  perform pg_temp.rec('a row they only acted on is kept, name cleared',
    exists (select 1 from public.attendance_audit where id = a_actor and actor_id is null and member_id = ctl));
  perform pg_temp.rec('the other student is untouched', exists (select 1 from public.profiles where id = ctl and approved));

  insert into auth.users (id, email) values (again, vic_email);
  v := pg_temp.as_member(again, 'select public.claim_profile()::text');
  perform pg_temp.rec('the deleted address signing up fresh is refused', v = 'false', v);
  perform pg_temp.rec('...marked removed, unapproved, no role',
    (select status = 'removed' and not approved from public.profiles where id = again)
    and not exists (select 1 from public.member_roles where member_id = again));
  update public.profiles set status = 'active' where id = again;
  v := pg_temp.as_member(again, 'select public.claim_profile()::text');
  perform pg_temp.rec('let back in, the fresh account signs in', v = 'true', v);
end
$tests$;

select "check", result, detail from _mr order by seq;
select 'SUMMARY' as "check",
       count(*) filter (where result = 'PASS') || '/' || count(*) || ' passed' as result,
       null as detail
  from _mr;

rollback;
