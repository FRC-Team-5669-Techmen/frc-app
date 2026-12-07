-- ============================================================
-- 0062_build_role_weeks_rls_test.sql
--
-- Run in the Supabase SQL editor AFTER 0062_build_role_weeks.sql.
-- SAFE ON LIVE DATA: one transaction ending in ROLLBACK. It swaps in a
-- throwaway sync secret generated at run time, sends fictional snapshots and
-- reads them back as two existing members; every change is rolled back.
-- One row per check (PASS or FAIL) and a SUMMARY row.
--
-- MUTATION TEST: drop 'roles' from the read and two rows turn red. Also: grant select on idea_build_mirror to authenticated, return
-- the snapshot's leads with their email, drop the email match on "mine", or
-- accept any secret, and a row turns red. Each refusal has a positive control.
-- ============================================================

begin;

create temp table _bm (seq serial primary key, "check" text not null, result text not null, detail text) on commit drop;
grant select, insert on _bm to anon, authenticated;
grant usage on sequence _bm_seq_seq to anon, authenticated;

create function pg_temp.rec(p_check text, p_pass boolean, p_detail text default null) returns void
language sql as $f$ insert into _bm ("check", result, detail) values (p_check, case when p_pass then 'PASS' else 'FAIL' end, p_detail); $f$;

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
  a uuid; b uuid; a_email text; b_email text;
  secret text := encode(extensions.gen_random_bytes(32), 'hex');
  snap jsonb; r jsonb; v text;
begin
  select u.id, lower(u.email) into a, a_email from auth.users u join public.profiles p on p.id = u.id where u.email is not null order by u.id limit 1;
  select u.id, lower(u.email) into b, b_email from auth.users u join public.profiles p on p.id = u.id where u.email is not null and u.id <> a order by u.id limit 1;
  if b is null then raise exception 'harness: needs two members with an email'; end if;

  delete from public.idea_cert_sync_key;
  insert into public.idea_cert_sync_key (id, secret_hash) values (true, extensions.crypt(secret, extensions.gen_salt('bf')));

  snap := jsonb_build_object(
    'source_revision', '2027-01-22T22:00:00Z',
    'season', jsonb_build_object('year', 2027, 'kickoff_on', '2027-01-09', 'functional_on', '2027-02-06', 'integrated_on', '2027-02-20'),
    'robots', '[{"code":"A","name":"Competition robot"},{"code":"B","name":"Practice robot"}]'::jsonb,
    'subsystems', '[{"code":"DT","name":"Drivetrain"}]'::jsonb,
    'milestones', '[{"kind":"gate","title":"Both robots functional","due_on":"2027-02-06","done":false}]'::jsonb,
    'leads', jsonb_build_array(jsonb_build_object('area', 'manufacturing', 'name', 'Lead A', 'email', a_email)),
    'parts', '[{"part_number":"5669-27-DT-0101","subsystem":"DT","robots":[]}]'::jsonb,
    'roles', '[{"area":"media","week":2,"title":"Cut the robot reveal video","done_when":"Posted","due_on":"2027-01-22","state":"open","task_number":12},{"area":"design","week":2,"title":"Sketch the climber","done_when":"Reviewed","due_on":"2027-01-22","state":"unposted","task_number":null}]'::jsonb,
    'making', jsonb_build_array(jsonb_build_object('part_number', '5669-27-DT-0101', 'robot', 'B', 'email', a_email, 'made', 1)));

  -- The secret.
  v := pg_temp.as_member(null, format('select public.idea_build_sync(%L, %L::jsonb)::text', 'wrong', snap));
  perform pg_temp.rec('a wrong secret is refused', v = 'err:28000', v);
  v := pg_temp.as_member(null, format('select public.idea_build_sync(%L, %L::jsonb)::text', secret, snap));
  perform pg_temp.rec('positive: the shared secret is taken', (v::jsonb ->> 'ok') = 'true', v);
  v := pg_temp.as_member(null, format('select public.idea_build_sync(%L, %L::jsonb)::text', secret, (snap - 'parts')::text));
  perform pg_temp.rec('a snapshot missing its parts is refused and keeps the last one', (v::jsonb ->> 'ok') = 'false'
    and (select jsonb_array_length(snapshot -> 'parts') from public.idea_build_mirror) = 1, v);

  -- The table is closed.
  v := pg_temp.as_member(a, 'select count(*)::text from public.idea_build_mirror');
  perform pg_temp.rec('a member cannot read the mirror table', v = 'err:42501', v);

  -- The read.
  v := pg_temp.as_member(null, 'select public.build_season_read()::text');
  perform pg_temp.rec('signed out cannot read the season', v = 'err:42501', v);
  r := pg_temp.as_member(a, 'select public.build_season_read()::text')::jsonb;
  perform pg_temp.rec('positive: a member reads the season', (r -> 'season' ->> 'year') = '2027' and jsonb_array_length(r -> 'parts') = 1, r::text);
  perform pg_temp.rec('no address leaves in the read', position('@' in r::text) = 0, r::text);
  perform pg_temp.rec('the maker gets their own work and area', jsonb_array_length(r -> 'mine') = 1 and (r -> 'my_areas') ? 'manufacturing', r::text);
  perform pg_temp.rec('every role item reaches the read', jsonb_array_length(r -> 'roles') = 2
    and (r -> 'roles' -> 0 ->> 'state') = 'open' and (r -> 'roles' -> 0 ->> 'task_number') = '12', r -> 'roles' #>> '{}');
  r := pg_temp.as_member(b, 'select public.build_season_read()::text')::jsonb;
  perform pg_temp.rec('positive: every member reads the same role items', jsonb_array_length(r -> 'roles') = 2, r::text);
  perform pg_temp.rec('another member gets none of it', jsonb_array_length(r -> 'mine') = 0 and jsonb_array_length(r -> 'my_areas') = 0, r::text);

  -- No key at all refuses like a wrong one.
  delete from public.idea_cert_sync_key;
  v := pg_temp.as_member(null, format('select public.idea_build_sync(%L, %L::jsonb)::text', secret, snap));
  perform pg_temp.rec('with no key configured every secret is refused', v = 'err:28000', v);
end $tests$;

select "check", result, detail from _bm
union all
select 'SUMMARY', case when bool_and(result = 'PASS') then 'PASS' else 'FAIL' end, count(*) filter (where result = 'PASS') || '/' || count(*) from _bm;

rollback;
