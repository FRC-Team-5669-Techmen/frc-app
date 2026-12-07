-- ============================================================
-- 0056_robot_match_auto_import: robot match files arrive in the app by
-- themselves (ledger 0042). Needs 0026, 0028, 0038 and 0041.
--
-- WHY. Mr. Pina, 2026-12-07: every match the robot plays, practice and real,
-- logged with its full telemetry and readable by Claude, with nobody pressing
-- anything. Until now the robot's files reached the app only when a writer
-- pressed Pull and Import on /robot/matches.
--
-- HOW IT RUNS. pg_cron calls public.invoke_robot_match_sync() every 10
-- minutes. That posts (pg_net) to the Vercel function api/robot-match-sync.js
-- with a shared secret. The function asks GitHub once whether match-data/ in
-- the public robot repo changed since the last run; only then it downloads
-- the new files, plans each with the SAME rules as the manual import
-- (src/robotMatches.js planImport and importLinks: exact crew names only,
-- never a guess) and hands each to robot_match_auto_import below, which runs
-- the existing robot_match_import (0041's definition, unchanged) as a staff
-- account. Nothing about a match is decided twice.
--
-- WHO AN AUTOMATIC IMPORT ACTS AS. robot_match_import, battery_log_run and the
-- drive session all check and stamp auth.uid(). The automatic path has no
-- signed-in person, so it acts as _rm_sync_actor(): the member the connector
-- acts as (connector_settings.allowed_member, Mr. Pina) when that member is
-- approved staff, else the first approved admin, mentor or lead. It is
-- derived each time, never stored, so no new column names a member and the
-- account merge list (_merge_member_rules) is untouched.
--
-- WHAT THIS DOES.
--   public.robot_match_sync        one row: on/off, last check, last change,
--                 last commit seen, last import, the last run's summary.
--   public.robot_match_sync_files  one row per file the automatic import
--                 tried: imported, merged, already, or failed with the reason,
--                 and the crew names it could not match exactly (needs).
--                 Both: approved members read (the match log's rule), no
--                 client writes.
--   private.robot_match_sync_config   the Vercel URL and the shared secret.
--                 Null keeps the cron a no-op. Filled by hand (see below).
--   robot_match_auto_import(file, raw, links, needs)   service_role only.
--   robot_match_auto_load_tests(rows)   service_role only: 0041's
--                 battery_import_load_tests as the same staff account.
--   robot_match_sync_finish(commit, result, failures)   service_role only.
--   robot_match_sync_set(enabled)       staff or robot.matches: on or off.
--   robot_match_sync_check_now()        staff or robot.matches: ask now
--                 (at most once a minute).
--   A before-insert trigger on robot_matches logs one auto run through
--                 _auto_insert_run (0028) when the file carries an auto result
--                 (auto.result or autoResult: success, partial or fail) and the
--                 routine is linked. Schema 1 files do not carry one yet.
--
-- SETUP BY HAND (once): set ROBOT_MATCH_SYNC_SECRET in Vercel, then
--   update private.robot_match_sync_config set
--     url = 'https://frc-app-liard.vercel.app/api/robot-match-sync',
--     secret = '<the same value>';
--
-- Re-runnable. TO UNDO: select cron.unschedule('robot-match-sync');
-- drop trigger robot_matches_auto_run on public.robot_matches; drop function
-- public.robot_match_auto_import(text, jsonb, jsonb, jsonb),
-- public.robot_match_auto_load_tests(jsonb), public.robot_match_sync_finish(text,
-- jsonb, jsonb), public.robot_match_sync_set(boolean),
-- public.robot_match_sync_check_now(), public.invoke_robot_match_sync(boolean),
-- public._rm_sync_actor(), public._rm_sync_become(uuid),
-- public._rm_sync_restore(jsonb), public._rm_auto_run(); drop table
-- public.robot_match_sync_files, public.robot_match_sync,
-- private.robot_match_sync_config. Imported matches stay.
-- ============================================================

do $prereq$
begin
  if to_regprocedure('public.robot_match_import(text,jsonb,jsonb)') is null
     or to_regprocedure('public.battery_import_load_tests(jsonb)') is null
     or to_regprocedure('public._auto_insert_run(uuid,text,text,uuid,text,uuid)') is null then
    raise exception '0056 needs 0028, 0038 and 0041 applied first';
  end if;
end
$prereq$;

-- ── 1. State ─────────────────────────────────────────────────────────────────
create table if not exists public.robot_match_sync (
  id                  boolean     primary key default true check (id),
  enabled             boolean     not null default true,
  last_checked_at     timestamptz,
  last_change_at      timestamptz,
  last_commit         text        check (last_commit is null or last_commit ~ '^[0-9a-f]{7,64}$'),
  last_imported_at    timestamptz,
  last_imported_count integer,
  last_result         jsonb       not null default '{}'::jsonb check (jsonb_typeof(last_result) = 'object'),
  last_error          text        check (last_error is null or length(last_error) <= 1000),
  requested_at        timestamptz,
  updated_at          timestamptz not null default now()
);
insert into public.robot_match_sync (id) values (true) on conflict (id) do nothing;

create table if not exists public.robot_match_sync_files (
  file_name     text        primary key check (file_name ~ '^[A-Za-z0-9._-]{1,120}\.json$'),
  status        text        not null check (status in ('imported', 'merged', 'already', 'failed')),
  error         text        check (error is null or length(error) <= 1000),
  needs         jsonb       not null default '[]'::jsonb check (jsonb_typeof(needs) = 'array'),
  match_id      uuid        references public.robot_matches(id) on delete set null,
  tries         integer     not null default 1,
  first_seen_at timestamptz not null default now(),
  last_tried_at timestamptz not null default now()
);
create index if not exists robot_match_sync_files_tried_idx on public.robot_match_sync_files (last_tried_at desc);

alter table public.robot_match_sync enable row level security;
alter table public.robot_match_sync_files enable row level security;
revoke all on public.robot_match_sync, public.robot_match_sync_files from public, anon, authenticated;
grant select on public.robot_match_sync, public.robot_match_sync_files to authenticated;
grant select on public.robot_match_sync, public.robot_match_sync_files to service_role;
drop policy if exists robot_match_sync_read on public.robot_match_sync;
create policy robot_match_sync_read on public.robot_match_sync for select to authenticated using ((select public._driver_member_ok()));
drop policy if exists robot_match_sync_files_read on public.robot_match_sync_files;
create policy robot_match_sync_files_read on public.robot_match_sync_files for select to authenticated using ((select public._driver_member_ok()));

create schema if not exists private;
create table if not exists private.robot_match_sync_config (
  id     boolean primary key default true check (id),
  url    text check (url is null or url ~ '^https://[^[:space:]]+$'),
  secret text check (secret is null or length(secret) >= 24)
);
insert into private.robot_match_sync_config (id) values (true) on conflict (id) do nothing;
revoke all on private.robot_match_sync_config from public, anon, authenticated;

-- ── 2. Acting as a staff account ─────────────────────────────────────────────
-- The account an automatic import is stamped with. Derived, never stored.
create or replace function public._rm_sync_actor()
returns uuid language plpgsql stable security definer set search_path = public as $fn$
declare v_pref uuid; v uuid;
begin
  if to_regclass('public.connector_settings') is not null then
    execute 'select allowed_member from public.connector_settings where id' into v_pref;
  end if;
  select p.id into v from public.profiles p
   where p.approved and coalesce(p.status, 'active') = 'active'
     and exists (select 1 from public.member_roles r where r.member_id = p.id and r.role in ('admin', 'mentor', 'lead'))
   order by (p.id = v_pref) desc nulls last,
            (select min(case r.role when 'admin' then 0 when 'mentor' then 1 else 2 end) from public.member_roles r where r.member_id = p.id),
            p.id
   limit 1;
  return v;
end
$fn$;
revoke all on function public._rm_sync_actor() from public, anon, authenticated, service_role;

-- Become that account for the rest of this transaction's call; answers what
-- to put back. The same GUCs PostgREST sets for a signed-in request.
create or replace function public._rm_sync_become(p_actor uuid)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare old jsonb := jsonb_build_object('claims', coalesce(current_setting('request.jwt.claims', true), ''),
  'sub', coalesce(current_setting('request.jwt.claim.sub', true), ''), 'role', coalesce(current_setting('request.jwt.claim.role', true), ''));
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_actor, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_actor::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  return old;
end
$fn$;
revoke all on function public._rm_sync_become(uuid) from public, anon, authenticated, service_role;

create or replace function public._rm_sync_restore(p_old jsonb)
returns void language plpgsql security definer set search_path = public as $fn$
begin
  perform set_config('request.jwt.claims', coalesce(p_old ->> 'claims', ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(p_old ->> 'sub', ''), true);
  perform set_config('request.jwt.claim.role', coalesce(p_old ->> 'role', ''), true);
end
$fn$;
revoke all on function public._rm_sync_restore(jsonb) from public, anon, authenticated, service_role;

-- ── 3. The service-only writes ───────────────────────────────────────────────
-- Does: Import one robot match file automatically (the scheduled sync from GitHub), as a staff account, with the same rules as a writer's import; records the outcome per file.
create or replace function public.robot_match_auto_import(p_file_name text, p_raw jsonb, p_links jsonb default '{}'::jsonb, p_needs jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare v_actor uuid; v_old jsonb; r jsonb; v_status text; v_err text; v_needs jsonb := case when jsonb_typeof(p_needs) = 'array' then p_needs else '[]'::jsonb end;
begin
  if p_file_name is null or p_file_name !~ '^[A-Za-z0-9._-]{1,120}\.json$' then raise exception 'A match file name ends in .json and has no spaces or slashes.' using errcode = '22023'; end if;
  if not exists (select 1 from public.robot_match_sync where enabled) then return jsonb_build_object('status', 'paused'); end if;
  v_actor := public._rm_sync_actor();
  if v_actor is null then
    v_status := 'failed'; v_err := 'No approved staff account to import as. Approve a mentor or admin first.';
  else
    v_old := public._rm_sync_become(v_actor);
    begin
      r := public.robot_match_import(p_file_name, p_raw, coalesce(p_links, '{}'::jsonb));
      v_status := r ->> 'status';
    exception when others then
      v_status := 'failed'; v_err := left(sqlerrm, 1000);
    end;
    perform public._rm_sync_restore(v_old);
  end if;
  insert into public.robot_match_sync_files (file_name, status, error, needs, match_id)
  values (p_file_name, v_status, v_err, case when v_status = 'failed' then '[]'::jsonb else v_needs end, (r #>> '{match,id}')::uuid)
  on conflict (file_name) do update set status = case when excluded.status = 'already' and public.robot_match_sync_files.status in ('imported', 'merged') then public.robot_match_sync_files.status else excluded.status end,
    error = excluded.error,
    needs = case when excluded.status = 'already' then public.robot_match_sync_files.needs else excluded.needs end,
    match_id = coalesce(excluded.match_id, public.robot_match_sync_files.match_id),
    tries = public.robot_match_sync_files.tries + 1, last_tried_at = now();
  return jsonb_build_object('status', v_status, 'error', v_err, 'match_id', r #>> '{match,id}', 'notes', coalesce(r -> 'notes', '[]'::jsonb));
end
$fn$;
revoke all on function public.robot_match_auto_import(text, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.robot_match_auto_import(text, jsonb, jsonb, jsonb) to service_role;

-- Does: Import the robot's pit battery load tests automatically (battery-history.csv), as a staff account, with 0041's rules.
create or replace function public.robot_match_auto_load_tests(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare v_actor uuid; v_old jsonb; r jsonb;
begin
  if not exists (select 1 from public.robot_match_sync where enabled) then return jsonb_build_object('status', 'paused'); end if;
  v_actor := public._rm_sync_actor();
  if v_actor is null then return jsonb_build_object('status', 'failed', 'error', 'No approved staff account to import as.'); end if;
  v_old := public._rm_sync_become(v_actor);
  begin
    r := public.battery_import_load_tests(p_rows);
  exception when others then
    perform public._rm_sync_restore(v_old);
    return jsonb_build_object('status', 'failed', 'error', left(sqlerrm, 1000));
  end;
  perform public._rm_sync_restore(v_old);
  return jsonb_build_object('status', 'ok') || r;
end
$fn$;
revoke all on function public.robot_match_auto_load_tests(jsonb) from public, anon, authenticated;
grant execute on function public.robot_match_auto_load_tests(jsonb) to service_role;

-- Does: Record one automatic sync run: when it checked, the commit it saw, what it imported, and the files it could not read.
create or replace function public.robot_match_sync_finish(p_commit text, p_result jsonb, p_failures jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare x jsonb; s public.robot_match_sync; v_res jsonb := case when jsonb_typeof(p_result) = 'object' then p_result else '{}'::jsonb end;
  v_n integer := coalesce(case when jsonb_typeof(p_result -> 'imported') = 'number' then (p_result ->> 'imported')::integer end, 0);
begin
  if p_commit is not null and p_commit !~ '^[0-9a-f]{7,64}$' then raise exception 'A commit is a hex sha.' using errcode = '22023'; end if;
  for x in select value from jsonb_array_elements(case when jsonb_typeof(p_failures) = 'array' then p_failures else '[]'::jsonb end) loop
    continue when coalesce(x ->> 'file', '') !~ '^[A-Za-z0-9._-]{1,120}\.json$';
    insert into public.robot_match_sync_files (file_name, status, error)
    values (x ->> 'file', 'failed', left(coalesce(nullif(x ->> 'error', ''), 'Could not read this file.'), 1000))
    on conflict (file_name) do update set status = 'failed', error = excluded.error, tries = public.robot_match_sync_files.tries + 1, last_tried_at = now()
      where public.robot_match_sync_files.status = 'failed';
  end loop;
  update public.robot_match_sync set
    last_checked_at = now(),
    last_change_at = case when p_commit is not null and p_commit is distinct from last_commit then now() else last_change_at end,
    last_commit = coalesce(p_commit, last_commit),
    last_imported_at = case when v_n > 0 then now() else last_imported_at end,
    last_imported_count = case when v_n > 0 then v_n else last_imported_count end,
    last_result = v_res,
    last_error = left(nullif(v_res ->> 'error', ''), 1000),
    updated_at = now()
   where id returning * into s;
  return to_jsonb(s);
end
$fn$;
revoke all on function public.robot_match_sync_finish(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.robot_match_sync_finish(text, jsonb, jsonb) to service_role;

-- ── 4. The schedule ──────────────────────────────────────────────────────────
create or replace function public.invoke_robot_match_sync(p_force boolean default false)
returns text language plpgsql security definer set search_path = public, private as $fn$
declare c private.robot_match_sync_config;
begin
  select * into c from private.robot_match_sync_config;
  if c.url is null or c.secret is null then return 'not_configured'; end if;
  if not exists (select 1 from public.robot_match_sync where enabled) then return 'paused'; end if;
  perform net.http_post(
    url := c.url,
    body := jsonb_build_object('force', coalesce(p_force, false)),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-secret', c.secret),
    timeout_milliseconds := 60000);
  return 'requested';
end
$fn$;
revoke all on function public.invoke_robot_match_sync(boolean) from public, anon, authenticated, service_role;

-- Does: Turn the automatic import of robot match files from GitHub on or off.
create or replace function public.robot_match_sync_set(p_enabled boolean)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare s public.robot_match_sync;
begin
  if not public._robot_match_writer() then raise exception 'Only staff or a drive-team lead can change the automatic import.' using errcode = '42501'; end if;
  if p_enabled is null then raise exception 'On or off?' using errcode = '22023'; end if;
  update public.robot_match_sync set enabled = p_enabled, updated_at = now() where id returning * into s;
  return to_jsonb(s);
end
$fn$;
revoke all on function public.robot_match_sync_set(boolean) from public, anon;
grant execute on function public.robot_match_sync_set(boolean) to authenticated;

-- Does: Check GitHub for new robot match files now instead of waiting for the next 10-minute check (at most once a minute).
create or replace function public.robot_match_sync_check_now()
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare s public.robot_match_sync; v text;
begin
  if not public._robot_match_writer() then raise exception 'Only staff or a drive-team lead can start a check.' using errcode = '42501'; end if;
  select * into s from public.robot_match_sync where id for update;
  if s.requested_at is not null and s.requested_at > now() - interval '60 seconds' then return jsonb_build_object('status', 'too_soon'); end if;
  v := public.invoke_robot_match_sync(true);
  if v = 'requested' then update public.robot_match_sync set requested_at = now() where id; end if;
  return jsonb_build_object('status', v);
end
$fn$;
revoke all on function public.robot_match_sync_check_now() from public, anon;
grant execute on function public.robot_match_sync_check_now() to authenticated;

do $cron$
begin
  if to_regnamespace('cron') is not null then
    perform cron.unschedule('robot-match-sync') where exists (select 1 from cron.job where jobname = 'robot-match-sync');
    perform cron.schedule('robot-match-sync', '*/10 * * * *', $c$ select public.invoke_robot_match_sync() $c$);
  end if;
end
$cron$;

-- ── 5. Auto runs, when the file says how the auto went ───────────────────────
-- The robot cannot judge an auto by itself, so schema 1 files carry no result
-- and nothing is logged for them. A file that does carry one (auto.result or
-- autoResult: success, partial, fail; problem in auto.problem) with a linked,
-- active routine gets one auto run, once (src/robotMatches.js autoResultOf
-- reads the same two places). A refusal never stops the import.
create or replace function public._rm_auto_run()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare v_result text; v_problem text; ar public.auto_runs;
begin
  if new.raw is null or new.routine_id is null or new.auto_run_id is not null or auth.uid() is null then return new; end if;
  v_result := lower(coalesce(new.raw #>> '{auto,result}', new.raw ->> 'autoResult', ''));
  if v_result not in ('success', 'partial', 'fail') then return new; end if;
  v_problem := left(nullif(btrim(coalesce(new.raw #>> '{auto,problem}', new.raw ->> 'autoProblem', '')), ''), 500);
  begin
    ar := public._auto_insert_run(new.routine_id, v_result, case when v_result <> 'success' then v_problem end, new.battery_id,
            left('Robot match ' || coalesce(new.match_label, new.kind), 80), null);
    update public.auto_runs set ran_at = new.started_at where id = ar.id;
    new.auto_run_id := ar.id;
  exception when others then
    null;
  end;
  return new;
end
$fn$;
revoke all on function public._rm_auto_run() from public, anon, authenticated, service_role;
drop trigger if exists robot_matches_auto_run on public.robot_matches;
create trigger robot_matches_auto_run before insert on public.robot_matches for each row execute function public._rm_auto_run();

do $connector$
begin
  if to_regclass('public.connector_log_tables') is not null then
    insert into public.connector_log_tables (table_name, note) values ('robot_match_sync', 'Robot match automatic import (0056)')
    on conflict (table_name) do nothing;
  end if;
end
$connector$;
