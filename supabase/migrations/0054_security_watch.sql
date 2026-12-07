-- 0054_security_watch.sql
-- A watch for probing attempts (ledger 0040, docs/subsystems/security.md,
-- docs/history/probe-watch-0040.md).
--
-- WHAT IT RECORDS. A privileged function refusing a browser caller (a staff
-- or admin gate raising 42501 or a permission sentence), the same refusal
-- when the call named a member other than the caller, failed parent link
-- requests, and connector misuse noticed by the server (an access token for
-- an account that may not connect). Never a successful call, never an admin,
-- never a scheduled job. Not recorded on purpose: claim_profile answering
-- false (the normal first sign-in of anyone not yet on the roster, so every
-- new parent would look like a probe) and access_request_submit (SECURITY
-- INVOKER: a definer wrapper would run it past the table policies).
--
-- THE PROBLEM THIS SHAPE SOLVES. Almost every gate here refuses by RAISING,
-- and a raise rolls back everything the transaction wrote, an insert into a
-- log table included. There is no dblink or background worker on the
-- project, and pg_net queues inside the same transaction. Two things in
-- PostgreSQL are not rolled back: nextval and setval on a sequence
-- (PostgreSQL manual, Sequence Manipulation Functions: setval changes "are not undone if the
-- calling transaction rolls back"; nextval values are "not reclaimed".) A
-- refusal writes itself into a ring of 64 slots held in sequences: nextval
-- on security_watch_head picks the slot, and two setval calls store the
-- event packed into two bigints (when, which function, which kind, the
-- 23 bit hash of the caller id and of the member the call named, and a
-- check number). A harvester (pg_cron, every minute, and the Security page
-- when it opens) copies the ring into security_attempts, a normal table.
-- More than 64 refusals between harvests is itself recorded, as a flood.
-- No insert, no lock, no network call on the refused path: three sequence
-- calls inside an exception block that swallows its own failure, so a
-- logging fault can never break the caller and the refusal is re-raised
-- exactly as it was (bare RAISE keeps the code and the sentence).
--
-- HOW A FUNCTION IS WATCHED. security_watch_wrap_all() finds every
-- SECURITY DEFINER function a browser role may run whose body gates on a
-- role (is_admin, is_staff, has_role, has_capability or 42501), plus the
-- parent link request, renames each to <name>__unwatched (the
-- body the database holds today kept whole, as 0052 did for
-- event_role_blocker), closes that name to browser roles, and puts a short
-- wrapper under the old name with the same arguments, defaults, result and
-- grants. Admins and calls with no browser claim go straight through with
-- no exception block. The wrapper is VOLATILE so PostgREST runs it in a
-- read-write transaction (a sequence cannot move in a read-only one).
-- Left out: names starting with an underscore, boolean predicates, any
-- function a policy or a view calls (a wrapper per row would cost real
-- time), variadic, polymorphic and OUT-parameter functions.
-- A later migration that replaces a watched function with create or replace
-- replaces the wrapper and leaves that function unwatched: the Security page
-- says how many are unwatched, and select public.security_watch_wrap_all();
-- watches them again.
--
-- Idempotent: it can be pasted twice. Re-defines _merge_member_rules from
-- 0051 (two rows added): paste 0054 again after any re-paste of 0051.
--
-- TO UNDO:
--   select public.security_watch_unwrap_all();
--   unschedule the cron job named security-watch-harvest;
--   drop function public.security_watch_summary(int), public.security_watch_refresh(),
--     public.security_watch_record(text, uuid, text), public._security_watch_harvest(),
--     public._security_watch_note(int, int, uuid), public._security_watch_tag(uuid),
--     public._security_watch_candidates(), public.security_watch_wrap_all(),
--     public.security_watch_unwrap_all();
--   drop table public.security_attempts, public.security_watch_sites,
--     public.security_watch_state, public.security_watch_alerts;
--   drop sequence public.security_watch_head and public.security_watch_a0 .. a63, b0 .. b63;
--   paste _merge_member_rules from 0051 again.

do $pre$
begin
  if to_regprocedure('public.is_staff()') is null or to_regprocedure('public.is_admin()') is null then
    raise exception '0054 needs is_staff() and is_admin() (the frozen foundation)';
  end if;
end
$pre$;

-- ── The log and its bookkeeping. Closed to every browser role. ─────────────

create table if not exists public.security_attempts (
  id         bigserial primary key,
  at         timestamptz not null,
  kind       text not null check (kind in ('privileged', 'other_member', 'request_failed', 'connector', 'flood')),
  site       text not null,
  member_id  uuid,
  target_id  uuid,
  signed_out boolean not null default false,
  detail     text,
  source     text not null default 'database' check (source in ('database', 'connector')),
  recorded_at timestamptz not null default now()
);
create index if not exists security_attempts_at_idx on public.security_attempts (at desc);
create index if not exists security_attempts_member_at_idx on public.security_attempts (member_id, at desc);
alter table public.security_attempts enable row level security;

create table if not exists public.security_watch_sites (
  id    smallint primary key,
  name  text not null unique,
  kind  smallint not null check (kind in (1, 3))
);
alter table public.security_watch_sites enable row level security;

create table if not exists public.security_watch_state (
  id          int primary key check (id = 1),
  harvested   bigint not null default 0,
  pending_h   bigint,
  lost        bigint not null default 0,
  last_harvest timestamptz
);
insert into public.security_watch_state (id) values (1) on conflict do nothing;
alter table public.security_watch_state enable row level security;

create table if not exists public.security_watch_alerts (
  bucket  text not null,
  sent_at timestamptz not null default now(),
  count   int not null,
  primary key (bucket, sent_at)
);
alter table public.security_watch_alerts enable row level security;

-- The default privileges hand every new public table to anon and
-- authenticated, and a missing policy fails at 0 rows rather than raising.
-- Take every privilege back by name.
revoke all on table public.security_attempts, public.security_watch_sites,
  public.security_watch_state, public.security_watch_alerts from public, anon, authenticated, service_role;
revoke all on sequence public.security_attempts_id_seq from public, anon, authenticated, service_role;

-- ── The ring. ──────────────────────────────────────────────────────────────

do $ring$
declare k int;
begin
  -- Starts at 1, so the first refusal is number 1 and 0 means none yet
  -- (harvested starts at 0; a head that handed out 0 first was never read).
  execute 'create sequence if not exists public.security_watch_head minvalue 0 start 1';
  execute 'revoke all on sequence public.security_watch_head from public, anon, authenticated, service_role';
  for k in 0..63 loop
    execute format('create sequence if not exists public.security_watch_a%s minvalue 0 start 0', k);
    execute format('create sequence if not exists public.security_watch_b%s minvalue 0 start 0', k);
    execute format('revoke all on sequence public.security_watch_a%s, public.security_watch_b%s from public, anon, authenticated, service_role', k, k);
  end loop;
end
$ring$;

-- A 23 bit tag of a member id. The harvester finds the member by matching
-- it against profiles; two members sharing a tag (about one chance in 200
-- on a team of 300) leave the attempt unnamed rather than misnamed.
create or replace function public._security_watch_tag(p uuid)
returns int language sql immutable set search_path = public as $fn$
  select case when p is null then 0 else (hashtext(p::text) & 8388607) end
$fn$;

-- Does: Notes one refused call in the ring. Never raises.
create or replace function public._security_watch_note(p_site int, p_kind int, p_target uuid)
returns void language plpgsql volatile security definer set search_path = public as $fn$
declare
  v_uid uuid := auth.uid();
  v_h bigint; v_k int; v_t bigint; v_flags int := 0; v_a bigint; v_b bigint;
begin
  begin
    v_h := nextval('public.security_watch_head');
    v_k := (v_h % 64)::int;
    v_t := greatest(0, floor(extract(epoch from clock_timestamp()) - 1767225600))::bigint;
    if v_uid is null then v_flags := v_flags | 1; end if;
    if p_target is not null then v_flags := v_flags | 2; end if;
    v_a := (v_t << 31) | ((p_site::bigint & 2047) << 20) | ((p_kind::bigint & 15) << 16) | (v_flags::bigint << 12);
    -- Bit 46 is always set, so a slot set to 0 reads as erased.
    v_b := ((v_h & 16383) << 48) | (1::bigint << 46) | (public._security_watch_tag(v_uid)::bigint << 23)
           | public._security_watch_tag(p_target)::bigint;
    perform setval(('public.security_watch_a' || v_k)::regclass, v_a, true);
    perform setval(('public.security_watch_b' || v_k)::regclass, v_b, true);
  exception when others then
    null;  -- a read-only transaction, or anything else: the caller is never broken
  end;
end
$fn$;

-- ── Which functions are watched. ───────────────────────────────────────────

create or replace function public._security_watch_candidates()
returns setof regprocedure language sql stable set search_path = public as $fn$
  select p.oid::regprocedure
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f' and p.prosecdef
    and p.prorettype not in ('trigger'::regtype, 'boolean'::regtype, 'record'::regtype, 'event_trigger'::regtype)
    and p.proname !~ '^_' and p.proname !~ '__unwatched\Z' and length(p.proname) <= 50
    and p.proname not like 'security\_watch\_%' and p.proname not like 'connector\_%'
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
    and (p.prosrc ~* 'is_admin\(|is_staff\(|has_role\(|has_capability\(|42501'
         or p.proname = 'request_parent_link')
    and p.prosrc !~ 'security watch wrapper'
    and p.provariadic = 0
    and (p.proargmodes is null or p.proargmodes <@ array['i', 't']::"char"[])
    and (p.pronargs = 0 or (p.proargnames is not null and not ('' = any (p.proargnames[1:p.pronargs]))))
    and not exists (select 1 from unnest(p.proargtypes::oid[]) t join pg_type ty on ty.oid = t where ty.typtype = 'p')
    and not exists (select 1 from pg_type ty where ty.oid = p.prorettype and ty.typtype = 'p' and ty.oid <> 'void'::regtype)
    and not exists (select 1 from pg_policy pol
      where coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') ~ ('\m' || p.proname || '\(')
         or coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') ~ ('\m' || p.proname || '\('))
    and not exists (select 1 from pg_views v where v.schemaname = 'public' and v.definition ~ ('\m' || p.proname || '\('))
$fn$;

-- Does: Watches every role-gated function not yet watched. Owner only.
create or replace function public.security_watch_wrap_all()
returns int language plpgsql volatile security definer set search_path = public as $fn$
declare
  f regprocedure; r record; v_inner text; v_ident text; v_args text; v_ret text; v_call text;
  v_target text; v_site smallint; v_kind smallint; v_body text; v_exec text; g record; v_n int := 0;
  v_comment text; v_retset boolean; v_void boolean;
begin
  for f in select * from public._security_watch_candidates() loop
    select p.proname, p.pronargs, p.proargnames, p.proargtypes, p.proretset, p.prorettype, p.proacl, p.proowner
      into r from pg_proc p where p.oid = f;
    v_inner := r.proname || '__unwatched';
    v_ident := pg_get_function_identity_arguments(f);
    v_args := pg_get_function_arguments(f);
    v_ret := pg_get_function_result(f);
    v_comment := obj_description(f, 'pg_proc');
    v_retset := r.proretset;
    v_void := r.prorettype = 'void'::regtype;
    -- An orphan from a wrapper that a later create or replace overwrote: the
    -- function under the open name is the newer body, so the old one goes.
    if to_regprocedure(format('public.%I(%s)', v_inner, oidvectortypes(r.proargtypes))) is not null then
      execute format('drop function public.%I(%s)', v_inner, v_ident);
    end if;
    select coalesce(string_agg(format('%I => %I', a.name, a.name), ', ' order by a.ord), '')
      into v_call from unnest(r.proargnames[1:r.pronargs]) with ordinality a(name, ord);
    select a.name into v_target
      from unnest(r.proargnames[1:r.pronargs], r.proargtypes::oid[]) with ordinality a(name, typ, ord)
      where a.typ = 'uuid'::regtype
        and a.name ~ '^(p_)?(member|member_id|student|parent|driver|human_player|drive_coach|from|into|target_member)\Z'
      order by a.ord limit 1;
    v_kind := case when r.proname = 'request_parent_link' then 3 else 1 end;
    insert into public.security_watch_sites (id, name, kind)
      select coalesce((select max(id) from public.security_watch_sites), 0) + 1, f::text, v_kind
      where not exists (select 1 from public.security_watch_sites where name = f::text);
    select id into v_site from public.security_watch_sites where name = f::text;
    v_exec := case
      when v_void then format('perform public.%I(%s); return;', v_inner, v_call)
      when v_retset then format('return query select * from public.%I(%s); return;', v_inner, v_call)
      else format('return public.%I(%s);', v_inner, v_call) end;
    v_body := format($b$
-- security watch wrapper (0054): the body is public.%1$I
begin
  if (select auth.uid()) is null and coalesce(auth.role(), '') not in ('anon', 'authenticated') or public.is_admin() then
    %2$s
  end if;
  begin
    %2$s
  exception when others then
    if %3$s then
      perform public._security_watch_note(%4$s, %5$s, %6$s);
    end if;
    raise;
  end;
end
$b$, v_inner, v_exec,
      case when v_kind = 3 then 'true'
        else $t$(SQLSTATE = '42501' or SQLERRM ~* '^(permission denied|only (parent|staff|admin|mentor|lead)|staff only|admins? only)|not yours|role required')$t$ end,
      v_site,
      case when v_kind = 3 then '3'
        when v_target is null then '1'
        else format('case when %1$I is distinct from (select auth.uid()) and %1$I is not null then 2 else 1 end', v_target) end,
      case when v_target is null then 'null::uuid'
        else format('case when %1$I is distinct from (select auth.uid()) then %1$I end', v_target) end);
    execute format('alter function %s rename to %I', f, v_inner);
    execute format('create function public.%I(%s) returns %s language plpgsql volatile security definer set search_path = public as %L',
      r.proname, v_args, v_ret, v_body);
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', r.proname, v_ident);
    for g in select distinct a.grantee from aclexplode(coalesce(r.proacl, acldefault('f', r.proowner))) a
             where a.privilege_type = 'EXECUTE' loop
      if g.grantee = 0 then
        execute format('grant execute on function public.%I(%s) to public', r.proname, v_ident);
      else
        execute format('grant execute on function public.%I(%s) to %I', r.proname, v_ident, g.grantee::regrole::text);
      end if;
    end loop;
    if v_comment is not null then
      execute format('comment on function public.%I(%s) is %L', r.proname, v_ident, v_comment);
    end if;
    -- The hidden body is closed to every role but its owner: only the
    -- wrapper (a definer owned by the same role) reaches it.
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', v_inner, v_ident);
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$fn$;

-- Does: Puts every watched function back as it was. Owner only.
create or replace function public.security_watch_unwrap_all()
returns int language plpgsql volatile security definer set search_path = public as $fn$
declare r record; v_open text; v_ident text; g record; v_n int := 0; v_acl aclitem[]; v_owner oid;
begin
  for r in select p.oid, p.proname, p.proargtypes from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname ~ '__unwatched\Z' loop
    v_open := regexp_replace(r.proname, '__unwatched\Z', '');
    v_ident := pg_get_function_identity_arguments(r.oid);
    select p.proacl, p.proowner into v_acl, v_owner from pg_proc p
      where p.oid = to_regprocedure(format('public.%I(%s)', v_open, oidvectortypes(r.proargtypes)));
    if found and (select prosrc from pg_proc where oid = to_regprocedure(format('public.%I(%s)', v_open, oidvectortypes(r.proargtypes)))) ~ 'security watch wrapper' then
      execute format('drop function public.%I(%s)', v_open, v_ident);
      execute format('alter function public.%I(%s) rename to %I', r.proname, v_ident, v_open);
      execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', v_open, v_ident);
      for g in select distinct a.grantee from aclexplode(coalesce(v_acl, acldefault('f', v_owner))) a where a.privilege_type = 'EXECUTE' loop
        if g.grantee = 0 then execute format('grant execute on function public.%I(%s) to public', v_open, v_ident);
        else execute format('grant execute on function public.%I(%s) to %I', v_open, v_ident, g.grantee::regrole::text); end if;
      end loop;
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end
$fn$;

-- ── The harvester and the alert. ───────────────────────────────────────────

-- Does: Copies the refusal ring into the log, and pushes the admins one alert for a burst.
create or replace function public._security_watch_harvest()
returns int language plpgsql volatile security definer set search_path = public as $fn$
declare
  st public.security_watch_state; v_last bigint; v_called boolean; v_head bigint; h bigint; v_from bigint;
  v_a bigint; v_b bigint; v_b2 bigint; v_k int; v_site int; v_kind int; v_flags int; v_who int; v_tgt int;
  v_member uuid; v_target uuid; v_n int := 0; v_lost bigint := 0; v_detail text; v_name text; v_cnt int; b record;
begin
  select * into st from public.security_watch_state where id = 1 for update;
  select last_value, is_called into v_last, v_called from public.security_watch_head;
  v_head := case when v_called then v_last else 0 end;
  v_from := st.harvested + 1;
  if v_head - st.harvested > 64 then
    v_lost := (v_head - 64) - st.harvested;
    v_from := v_head - 63;
    insert into public.security_attempts (at, kind, site, detail)
      values (now(), 'flood', 'ring', format('%s refusals arrived faster than the watch could keep them', v_lost));
    v_n := v_n + 1;
  end if;
  h := v_from;
  while h <= v_head loop
    v_k := (h % 64)::int;
    execute format('select last_value from public.security_watch_b%s', v_k) into v_b;
    if v_b = 0 then h := h + 1; continue; end if;  -- erased on purpose (the rollback test does this)
    if ((v_b >> 48) & 16383) <> (h & 16383) then
      -- Not written yet (a refusal in flight) or already overwritten.
      if st.pending_h is not distinct from h or v_head - h >= 64 then
        v_lost := v_lost + 1; h := h + 1; continue;
      end if;
      update public.security_watch_state set pending_h = h where id = 1;
      exit;
    end if;
    execute format('select last_value from public.security_watch_a%s', v_k) into v_a;
    execute format('select last_value from public.security_watch_b%s', v_k) into v_b2;
    if v_b2 <> v_b then v_lost := v_lost + 1; h := h + 1; continue; end if;
    v_site := ((v_a >> 20) & 2047)::int; v_kind := ((v_a >> 16) & 15)::int; v_flags := ((v_a >> 12) & 15)::int;
    v_who := ((v_b >> 23) & 8388607)::int; v_tgt := (v_b & 8388607)::int;
    v_member := null; v_target := null; v_detail := null;
    if v_flags & 1 = 0 then
      select case when count(*) = 1 then min(id::text)::uuid end, count(*) into v_member, v_cnt
        from public.profiles where public._security_watch_tag(id) = v_who;
      if v_member is null then v_detail := 'caller not matched to one member'; end if;
    end if;
    if v_flags & 2 = 2 then
      select case when count(*) = 1 then min(id::text)::uuid end into v_target
        from public.profiles where public._security_watch_tag(id) = v_tgt;
    end if;
    select name into v_name from public.security_watch_sites where id = v_site;
    insert into public.security_attempts (at, kind, site, member_id, target_id, signed_out, detail)
      values (timestamptz '2026-01-01 00:00:00+00' + make_interval(secs => (v_a >> 31)),
              case v_kind when 2 then 'other_member' when 3 then 'request_failed' else 'privileged' end,
              coalesce(regexp_replace(v_name, '\(.*', ''), 'unknown'), v_member, v_target, v_flags & 1 = 1, v_detail);
    v_n := v_n + 1;
    h := h + 1;
  end loop;
  update public.security_watch_state
     set harvested = h - 1, lost = lost + v_lost, last_harvest = now(),
         pending_h = case when h - 1 >= coalesce(pending_h, 0) then null else pending_h end
   where id = 1;
  delete from public.security_attempts where at < now() - interval '180 days';

  -- One alert per burst, never for a single refusal: five or more from one
  -- caller in ten minutes, or three different functions refused to one
  -- caller in ten minutes (breadth, the shape of an enumeration), twenty or
  -- more from everyone, or a flood. At most one per bucket per hour. Counts
  -- only: the push names nobody.
  if v_n > 0 and to_regprocedure('public._push_one(uuid,text,text,text,text,text,text)') is not null then
    for b in
      select coalesce(member_id::text, case when signed_out then 'signed-out' else 'unmatched' end) as bucket, count(*)::int as n
        from public.security_attempts where at > now() - interval '10 minutes' and kind <> 'flood'
        group by 1 having count(*) >= 5 or count(distinct site) >= 3
      union all
      select 'everyone', count(*)::int from public.security_attempts
        where at > now() - interval '10 minutes' and kind <> 'flood' having count(*) >= 20
      union all
      select 'flood', count(*)::int from public.security_attempts
        where at > now() - interval '10 minutes' and kind = 'flood' having count(*) >= 1
    loop
      continue when exists (select 1 from public.security_watch_alerts
        where bucket = b.bucket and sent_at > now() - interval '1 hour');
      insert into public.security_watch_alerts (bucket, count) values (b.bucket, b.n);
      perform public._push_one(mr.member_id, 'security_alert', 'security_alert',
          b.bucket || ':' || to_char(now(), 'YYYYMMDDHH24'), 'Security watch',
          case when b.bucket = 'everyone' then b.n || ' refused attempts across the team in 10 minutes.'
               when b.bucket = 'flood' then 'A flood of refused attempts in the last few minutes.'
               else b.n || ' refused attempts from one account in 10 minutes.' end || ' Open Security to see them.',
          '/security')
        from (select distinct member_id from public.member_roles where role = 'admin') mr;
    end loop;
  end if;
  return v_n;
end
$fn$;

-- Does: Records connector misuse the server noticed. Service role only.
create or replace function public.security_watch_record(p_kind text, p_member uuid, p_detail text)
returns void language plpgsql volatile security definer set search_path = public as $fn$
begin
  if p_kind is distinct from 'connector' then raise exception 'Unknown kind' using errcode = '22023'; end if;
  insert into public.security_attempts (at, kind, site, member_id, detail, source)
    values (now(), 'connector', 'connector', p_member, left(p_detail, 200), 'connector');
end
$fn$;

-- Does: Brings the security watch up to the minute. Staff only.
create or replace function public.security_watch_refresh()
returns int language plpgsql volatile security definer set search_path = public as $fn$
begin
  if not public.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  return public._security_watch_harvest();
end
$fn$;

-- Does: Shows refused attempts to reach what someone may not, by day, kind and person. Staff only.
create or replace function public.security_watch_summary(p_days int default 14)
returns jsonb language plpgsql stable security definer set search_path = public as $fn$
declare v_since timestamptz; v_days int := least(greatest(coalesce(p_days, 14), 1), 180);
begin
  if not public.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  v_since := date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles'
             - make_interval(days => v_days - 1);
  return jsonb_build_object(
    'since', v_since,
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'privileged', d.p, 'other_member', d.o,
                'request_failed', d.r, 'connector', d.c, 'flood', d.f) order by d.day), '[]'::jsonb)
             from (select g.day::date as day,
                     count(a.id) filter (where a.kind = 'privileged') p, count(a.id) filter (where a.kind = 'other_member') o,
                     count(a.id) filter (where a.kind = 'request_failed') r, count(a.id) filter (where a.kind = 'connector') c,
                     count(a.id) filter (where a.kind = 'flood') f
                   from generate_series((v_since at time zone 'America/Los_Angeles')::date,
                                        (now() at time zone 'America/Los_Angeles')::date, interval '1 day') g(day)
                   left join public.security_attempts a on (a.at at time zone 'America/Los_Angeles')::date = g.day::date
                   group by g.day) d),
    'kinds', (select coalesce(jsonb_object_agg(k.kind, k.n), '{}'::jsonb)
              from (select kind, count(*) n from public.security_attempts where at >= v_since group by kind) k),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('member_id', x.member_id, 'name', x.name, 'signed_out', x.signed_out,
                  'count', x.n, 'kinds', x.kinds, 'last_at', x.last_at) order by x.n desc, x.last_at desc), '[]'::jsonb)
               from (select a.member_id, bool_or(a.signed_out) signed_out,
                       coalesce(max(nullif(btrim(p.full_name), '')), max(p.nickname)) as name, count(*) n, max(a.at) last_at,
                       (select jsonb_object_agg(z.kind, z.n) from (select kind, count(*) n from public.security_attempts b
                          where b.at >= v_since and b.member_id is not distinct from a.member_id and b.kind <> 'flood' group by kind) z) kinds
                     from public.security_attempts a left join public.profiles p on p.id = a.member_id
                     where a.at >= v_since and a.kind <> 'flood' group by a.member_id) x),
    'sites', (select coalesce(jsonb_agg(jsonb_build_object('site', s.site, 'count', s.n) order by s.n desc), '[]'::jsonb)
              from (select site, count(*) n from public.security_attempts where at >= v_since group by site limit 30) s),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('at', r.at, 'kind', r.kind, 'site', r.site, 'member_id', r.member_id,
                  'name', r.name, 'target_id', r.target_id, 'target_name', r.target_name, 'signed_out', r.signed_out,
                  'detail', r.detail, 'source', r.source) order by r.at desc), '[]'::jsonb)
               from (select a.*, coalesce(nullif(btrim(p.full_name), ''), p.nickname) as name,
                       coalesce(nullif(btrim(t.full_name), ''), t.nickname) as target_name
                     from public.security_attempts a
                     left join public.profiles p on p.id = a.member_id left join public.profiles t on t.id = a.target_id
                     where a.at >= v_since order by a.at desc limit 300) r),
    'watched', (select count(*) from public.security_watch_sites s where to_regprocedure(s.name) is not null
                  and (select prosrc from pg_proc where oid = to_regprocedure(s.name)) ~ 'security watch wrapper'),
    'unwatched', (select count(*) from public._security_watch_candidates()),
    'lost', (select lost from public.security_watch_state where id = 1),
    'last_harvest', (select last_harvest from public.security_watch_state where id = 1));
end
$fn$;

-- ── The merge knows the log. ───────────────────────────────────────────────
-- security_attempts.member_id names a member, so admin_merge_member must know
-- it (0020 refuses to run otherwise). An attempt follows the person to the
-- account that is kept, as both columns name. The complete 0051 catalog,
-- with the two security_attempts rows added at the end.
create or replace function public._merge_member_rules()
returns table (tbl text, col text, rule text) language sql immutable set search_path = public as $fn$
  select x.tbl, x.col, x.rule from (values
    ('profiles', 'id', 'profile'),
    ('parent_service_people', 'student_id', 'move'),
    ('event_geo_exemptions', 'member_id', 'move'),
    ('role_rotation_members', 'member_id', 'move'),
    ('scouting_records', 'member_id', 'keep'),
    ('scouting_revisions', 'member_id', 'keep'),
    ('scouting_revisions', 'changed_by', 'keep'),
    ('scouting_operations', 'member_id', 'keep'),
    ('member_roles', 'member_id', 'roles'),
    ('member_permissions', 'member_id', 'grants'),
    ('member_permissions', 'granted_by', 'move'),
    ('connector_codes', 'user_id', 'drop'),
    ('connector_tokens', 'user_id', 'drop'),
    ('connector_confirmations', 'user_id', 'drop'),
    ('connector_audit', 'user_id', 'keep'),
    ('connector_audit', 'undone_by', 'keep'),
    ('connector_settings', 'allowed_member', 'refuse'),
    ('connector_settings', 'updated_by', 'move'),
    ('member_admin_log', 'member_id', 'keep'),
    ('member_admin_log', 'actor_id', 'keep'),
    ('absence_requests', 'member_id', 'move'),
    ('absence_requests', 'decided_by', 'move'),
    ('access_requests', 'reviewed_by', 'move'),
    ('allowed_domains', 'added_by', 'move'),
    ('approved_emails', 'added_by', 'move'),
    ('attendance_audit', 'member_id', 'move'),
    ('attendance_audit', 'actor_id', 'move'),
    ('attendance_events', 'user_id', 'move'),
    ('attendance_events', 'overridden_by', 'move'),
    ('auto_routines', 'created_by', 'move'),
    ('auto_routines', 'updated_by', 'move'),
    ('auto_runs', 'member_id', 'move'),
    ('auto_runs', 'updated_by', 'move'),
    ('batteries', 'charge_set_by', 'move'),
    ('batteries', 'created_by', 'move'),
    ('batteries', 'updated_by', 'move'),
    ('battery_runs', 'member_id', 'move'),
    ('battery_runs', 'updated_by', 'move'),
    ('cert_requests', 'member_id', 'move'),
    ('cert_requests', 'reviewed_by', 'move'),
    ('discipline_records', 'member_id', 'move'),
    ('discipline_records', 'created_by', 'move'),
    ('discipline_records', 'appeal_by', 'move'),
    ('discord_announce_roles', 'created_by', 'move'),
    ('discord_announcements', 'sent_by', 'move'),
    ('drive_sessions', 'member_id', 'move'),
    ('drive_sessions', 'logged_by', 'move'),
    ('drive_sessions', 'updated_by', 'move'),
    ('drive_sessions', 'voided_by', 'move'),
    ('driver_ratings', 'driver_id', 'move'),
    ('driver_ratings', 'coach_id', 'move'),
    ('driver_documents', 'owner_id', 'move'),
    ('driver_document_views', 'viewer_id', 'move'),
    ('event_attendance', 'member_id', 'move'),
    ('event_attendance', 'marked_by', 'move'),
    ('event_roles', 'member_id', 'move'),
    ('event_roles', 'assigned_by', 'move'),
    ('event_rosters', 'posted_by', 'move'),
    ('event_signup_reminders', 'student_id', 'move'),
    ('event_signup_reminders', 'reminded_by', 'move'),
    ('event_signups', 'member_id', 'move'),
    ('events', 'created_by', 'move'),
    ('feedback', 'member_id', 'move'),
    ('feedback', 'reviewed_by', 'move'),
    ('feedback_replies', 'author_id', 'move'),
    ('fll_mentors', 'member_id', 'move'),
    ('grade_checks', 'member_id', 'move'),
    ('grade_checks', 'set_by', 'move'),
    ('guardian_links', 'parent_id', 'move'),
    ('guardian_links', 'student_id', 'move'),
    ('guardian_links', 'created_by', 'move'),
    ('handbook_acknowledgments', 'member_id', 'move'),
    ('handbook_versions', 'published_by', 'move'),
    ('hour_adjustments', 'member_id', 'move'),
    ('hour_adjustments', 'created_by', 'move'),
    ('hour_goals', 'member_id', 'move'),
    ('hour_goals', 'updated_by', 'move'),
    ('hp_attempts', 'member_id', 'move'),
    ('hp_attempts', 'logged_by', 'move'),
    ('hp_attempts', 'updated_by', 'move'),
    ('hp_attempts', 'voided_by', 'move'),
    ('hub_cars', 'minor_override_by', 'move'),
    ('hub_days', 'captain_id', 'move'),
    ('hub_events', 'created_by', 'move'),
    ('hub_invites', 'student_id', 'move'),
    ('hub_responses', 'driver_paperwork_by', 'move'),
    ('hub_responses', 'staff_updated_by', 'move'),
    ('hub_seats', 'placed_by', 'move'),
    ('incident_reports', 'member_id', 'move'),
    ('incident_reports', 'reported_by', 'move'),
    ('incident_reports', 'closed_by', 'move'),
    ('letter_contributions', 'member_id', 'move'),
    ('letter_contributions', 'confirmed_by', 'move'),
    ('logged_hours', 'member_id', 'move'),
    ('logged_hours', 'reviewed_by', 'move'),
    ('logged_hours', 'verified_by', 'move'),
    ('logged_hours_corrections', 'member_id', 'move'),
    ('logged_hours_corrections', 'reviewed_by', 'move'),
    ('media_exceptions', 'member_id', 'move'),
    ('media_exceptions', 'set_by', 'move'),
    ('meeting_checkins', 'member_id', 'move'),
    ('member_applications', 'member_id', 'move'),
    ('member_conflicts', 'member_id', 'move'),
    ('member_medical', 'member_id', 'move'),
    ('member_medical', 'updated_by', 'move'),
    ('member_notices', 'member_id', 'move'),
    ('member_notices', 'created_by', 'move'),
    ('member_skills', 'member_id', 'move'),
    ('member_skills', 'certified_by', 'move'),
    ('notice_outbox', 'member_id', 'move'),
    ('notifications_sent', 'member_id', 'move'),
    ('onboarding_items', 'member_id', 'move'),
    ('onboarding_items', 'marked_by', 'move'),
    ('parent_acknowledgments', 'member_id', 'move'),
    ('parent_link_requests', 'parent_id', 'move'),
    ('parent_link_requests', 'student_id', 'move'),
    ('parent_link_requests', 'reviewed_by', 'move'),
    ('position_assignments', 'member_id', 'move'),
    ('position_assignments', 'assigned_by', 'move'),
    ('push_subscriptions', 'member_id', 'move'),
    ('event_match_clock', 'set_by', 'move'),
    ('role_requests', 'member_id', 'move'),
    ('role_requests', 'status_by', 'move'),
    ('role_slot_templates', 'created_by', 'move'),
    ('role_slots', 'created_by', 'move'),
    ('safety_violations', 'member_id', 'move'),
    ('safety_violations', 'logged_by', 'move'),
    ('session_corrections', 'member_id', 'move'),
    ('session_corrections', 'reviewed_by', 'move'),
    ('session_reviews', 'user_id', 'move'),
    ('session_reviews', 'reviewed_by', 'move'),
    ('signout_requests', 'member_id', 'move'),
    ('signout_requests', 'decided_by', 'move'),
    ('sim_matches', 'member_id', 'move'),
    ('sim_matches', 'driver_id', 'move'),
    ('sim_matches', 'operator_id', 'move'),
    ('sim_matches', 'human_player_id', 'move'),
    ('sim_matches', 'drive_coach_id', 'move'),
    ('standing_months', 'member_id', 'move'),
    ('standing_records', 'member_id', 'move'),
    ('standing_records', 'confirmed_by', 'move'),
    ('standing_settings', 'updated_by', 'move'),
    ('standing_weeks', 'member_id', 'move'),
    ('study_sessions', 'member_id', 'move'),
    ('subteam_status_reports', 'reported_by', 'move'),
    ('surveys', 'created_by', 'move'),
    ('survey_responses', 'member_id', 'move'),
    ('task_claims', 'member_id', 'move'),
    ('task_claims', 'verified_by', 'move'),
    ('task_idea_cert_requirements', 'set_by', 'move'),
    ('task_updates', 'member_id', 'move'),
    ('tasks', 'claimed_by', 'move'),
    ('tasks', 'created_by', 'move'),
    ('tasks', 'verified_by', 'move'),
    ('team_weeks', 'posted_by', 'move'),
    ('team_connections', 'member_id', 'move'),
    ('team_connections', 'updated_by', 'move'),
    ('scouting_options', 'requested_by', 'move'),
    ('scouting_options', 'decided_by', 'move'),
    ('robot_matches', 'driver_id', 'move'),
    ('robot_matches', 'operator_id', 'move'),
    ('robot_matches', 'coach_id', 'move'),
    ('robot_matches', 'human_player_id', 'move'),
    ('robot_matches', 'created_by', 'move'),
    ('robot_matches', 'updated_by', 'move'),
    ('tour_completions', 'member_id', 'move'),
    ('member_participation', 'member_id', 'move'),
    ('member_participation', 'override_by', 'keep'),
    ('account_classifications', 'member_id', 'keep'),
    ('account_transfer_codes', 'source_id', 'keep'),
    ('account_transfer_requests', 'source_id', 'keep'),
    ('account_transfer_requests', 'target_id', 'keep'),
    ('account_transfer_requests', 'reviewed_by', 'keep'),
    ('security_attempts', 'member_id', 'move'),
    ('security_attempts', 'target_id', 'move')
  ) as x(tbl, col, rule)
$fn$;

revoke all on function public._merge_member_rules() from public, anon, authenticated, service_role;

-- Named role sets on every function (the security recheck rule).
revoke all on function public._security_watch_tag(uuid) from public, anon, authenticated, service_role;
revoke all on function public._security_watch_note(int, int, uuid) from public, anon, authenticated, service_role;
revoke all on function public._security_watch_candidates() from public, anon, authenticated, service_role;
revoke all on function public.security_watch_wrap_all() from public, anon, authenticated, service_role;
revoke all on function public.security_watch_unwrap_all() from public, anon, authenticated, service_role;
revoke all on function public._security_watch_harvest() from public, anon, authenticated, service_role;
grant execute on function public._security_watch_harvest() to service_role;
revoke all on function public.security_watch_record(text, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.security_watch_record(text, uuid, text) to service_role;
revoke all on function public.security_watch_refresh() from public, anon, authenticated, service_role;
grant execute on function public.security_watch_refresh() to authenticated;
revoke all on function public.security_watch_summary(int) from public, anon, authenticated, service_role;
grant execute on function public.security_watch_summary(int) to authenticated;

-- Watch everything that qualifies today.
select public.security_watch_wrap_all();

do $cron$
begin
  if to_regnamespace('cron') is not null then
    perform cron.unschedule('security-watch-harvest') where exists (select 1 from cron.job where jobname = 'security-watch-harvest');
    perform cron.schedule('security-watch-harvest', '* * * * *', $c$ select public._security_watch_harvest() $c$);
  end if;
end
$cron$;

notify pgrst, 'reload schema';
