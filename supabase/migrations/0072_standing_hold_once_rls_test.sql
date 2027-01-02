-- ============================================================
-- 0072_standing_hold_once test. Run AFTER 0072. SAFE ON LIVE DATA:
-- one transaction ending in ROLLBACK; its events, sign-ins, settings and
-- evaluation runs never persist.
-- ONE ROW PER CHECK (n, check, result, detail) plus a "summary" row. Each
-- rule is pinned both ways on the same fixture.
-- Actors: students A, B, C, D, a staff member S.
-- ============================================================

begin;

do $applied$
begin
  if to_regclass('public._standing_hold_state') is null then
    raise exception 'Cannot test: 0072 has not been applied';
  end if;
end
$applied$;

create temp table t72_results (n int primary key, check_name text not null, result text not null, detail text) on commit drop;
create temp table t72_fx (a uuid, b uuid, c uuid, d uuid, s uuid,
  ev_rec uuid default gen_random_uuid(), ev_blank uuid default gen_random_uuid()) on commit drop;
grant all on t72_fx, t72_results to anon, authenticated, service_role;

with ns as (
  select p.id, row_number() over (order by p.id) as rn
    from public.profiles p
   where public._standing_member(p.id)
)
insert into t72_fx (a, b, c, d, s)
select (select id from ns where rn = 1), (select id from ns where rn = 2), (select id from ns where rn = 3), (select id from ns where rn = 4),
       (select r.member_id from public.member_roles r where r.role = 'admin' order by r.member_id limit 1);

do $pre$
declare f t72_fx;
begin
  select * into f from t72_fx;
  if f.d is null or f.s is null then raise exception 'Cannot test: need four judged students and an admin'; end if;
end
$pre$;

create function pg_temp.act(p_who uuid) returns void language plpgsql as $fn$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_who::text, true);
  perform set_config('role', 'authenticated', true);
end
$fn$;
create function pg_temp.clear() returns void language plpgsql as $fn$
begin
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end
$fn$;
create function pg_temp.rec(n int, name text, ok boolean, detail text) returns void language sql as $fn$
  insert into t72_results values (n, name, case when ok is null then 'SKIP' when ok then 'PASS' else 'FAIL' end, detail)
$fn$;
create function pg_temp.call_as(p_who uuid, p_sql text) returns text language plpgsql as $fn$
declare v text;
begin
  perform pg_temp.act(p_who);
  begin
    execute p_sql into v;
    v := coalesce(v, 'null');
  exception when others then
    v := 'err:' || sqlstate || ':' || sqlerrm;
  end;
  perform pg_temp.clear();
  return v;
end
$fn$;

-- Every judged student has finished weeks with no hours, so a run is held.
update public.standing_settings set starts_on = (date_trunc('week', public._la_today()) - interval '14 days')::date, hold_over_pct = 25;
update public.member_applications set submitted_at = now() - interval '90 days';
update auth.users set created_at = now() - interval '90 days';
delete from public._standing_hold_state;
delete from public.member_notices where kind = 'standing_hold';
delete from public.notice_outbox where kind = 'standing_hold';
-- The whole test is one transaction, so now() never moves: a day passing is
-- the sent alerts moving back a day.
create function pg_temp.a_day_passes() returns void language sql as $fn$
  update public.member_notices set created_at = created_at - interval '24 hours' where kind = 'standing_hold';
  update public.notice_outbox set created_at = created_at - interval '24 hours' where kind = 'standing_hold';
  update public._standing_hold_state set held_since = held_since - interval '24 hours', emailed_at = emailed_at - interval '24 hours';
$fn$;
create function pg_temp.mails() returns integer language sql as $fn$
  select count(*)::int from public.notice_outbox where kind = 'standing_hold'
$fn$;

do $c$
declare f t72_fx; v_admins int; v_ret int; v_rec int; v_wk int; a int; b int; c int; v_state int; v_title text; r text; v jsonb; v_extra uuid;
begin
  select * into f from t72_fx;
  perform pg_temp.clear();
  select count(*) into v_admins from public.member_roles r join auth.users u on u.id = r.member_id where r.role = 'admin' and u.email is not null;

  v_ret := public.standing_evaluate();
  a := pg_temp.mails();
  select count(*) into v_rec from public.standing_records where created_at = now();
  select count(*) into v_wk from public.standing_weeks where evaluated_at = now();
  perform pg_temp.rec(1, 'a hold that starts emails every admin once and saves nothing',
    v_admins >= 1 and a = v_admins and v_ret = 0 and v_rec = 0 and v_wk = 0,
    format('%s mails for %s admins, records %s, weeks %s', a, v_admins, v_rec, v_wk));

  for i in 1..3 loop
    perform pg_temp.a_day_passes();
    v_ret := public.standing_evaluate();
  end loop;
  b := pg_temp.mails();
  select count(*) into v_rec from public.standing_records where created_at = now();
  perform pg_temp.rec(2, 'the same hold on the next three days emails nobody and still saves nothing',
    a >= 1 and b = a and v_ret = 0 and v_rec = 0, format('%s mails after day 1, %s after day 4, records %s', a, b, v_rec));

  perform pg_temp.a_day_passes();
  -- One more judged student, or one fewer where a live roster has enough.
  select p.id into v_extra from public.profiles p where not public._standing_member(p.id)
     and not exists (select 1 from public.member_roles r where r.member_id = p.id and r.role in ('mentor', 'admin')) limit 1;
  if v_extra is null then
    update public.profiles set status = 'inactive' where id = f.d;
  else
    update public.profiles set status = 'active', approved = true where id = v_extra;
    insert into public.member_roles (member_id, role) values (v_extra, 'student') on conflict do nothing;
  end if;
  perform public.standing_evaluate();
  c := pg_temp.mails();
  perform pg_temp.rec(3, 'the hold emails once more when the number held changes', c = b + v_admins, format('%s then %s', b, c));
  perform pg_temp.a_day_passes();
  perform public.standing_evaluate();
  perform pg_temp.rec(4, 'and is quiet again the day after that change', pg_temp.mails() = c, format('%s then %s', c, pg_temp.mails()));

  perform pg_temp.act(f.s);
  v := public.admin_preview_folding();
  perform pg_temp.clear();
  select count(*) into v_state from public._standing_hold_state;
  perform pg_temp.rec(5, 'the folding preview still sees the hold, and leaves mail and memory alone',
    (v->>'held')::boolean and pg_temp.mails() = c and v_state = 1, format('held %s, mails %s, state %s', v->>'held', pg_temp.mails(), v_state));

  -- The start date moves to this week: nothing is left to judge.
  perform pg_temp.a_day_passes();
  update public.standing_settings set starts_on = public._la_today();
  perform public.standing_evaluate();
  select count(*) into v_state from public._standing_hold_state;
  select title into v_title from public.member_notices where kind = 'standing_hold' and created_at = now() limit 1;
  perform pg_temp.rec(6, 'the run that goes through says so once and forgets the hold',
    pg_temp.mails() = c + v_admins and v_state = 0 and v_title = 'Standing check running again', format('mails %s, state %s, %s', pg_temp.mails(), v_state, v_title));
  perform public.standing_evaluate();
  perform pg_temp.rec(7, 'an ordinary run with no hold behind it emails no admin', pg_temp.mails() = c + v_admins, pg_temp.mails()::text);

  update public.standing_settings set starts_on = (date_trunc('week', public._la_today()) - interval '14 days')::date;
  perform public.standing_evaluate();
  perform pg_temp.rec(8, 'a later hold is a new hold and emails again', pg_temp.mails() = c + 2 * v_admins, pg_temp.mails()::text);

  r := pg_temp.call_as(f.a, 'select count(*)::text from public._standing_hold_state');
  perform pg_temp.rec(9, 'the memory and the guarded run are closed to every client',
    r like 'err:42501:%' and not has_table_privilege('anon', 'public._standing_hold_state', 'SELECT')
    and not has_function_privilege('authenticated', 'public._standing_evaluate_guarded()', 'EXECUTE'), r);
  r := pg_temp.call_as(f.a, 'select public.standing_evaluate()::text');
  perform pg_temp.rec(10, 'a student still cannot run the check', r like 'err:42501:%', r);
end
$c$;

select n, check_name as check, result, detail from t72_results
union all
select 999, 'summary', case when count(*) filter (where result = 'FAIL') = 0 then 'PASS' else 'FAIL' end,
       format('%s PASS, %s FAIL, %s SKIP', count(*) filter (where result = 'PASS'), count(*) filter (where result = 'FAIL'), count(*) filter (where result = 'SKIP'))
  from t72_results
order by 1;

rollback;
