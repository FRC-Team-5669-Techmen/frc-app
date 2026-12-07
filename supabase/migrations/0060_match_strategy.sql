-- ============================================================
-- 0060_match_strategy: one shared plan for each of our matches (ledger 0046).
-- Needs 0022 (scouting_private.can_manage, caller_access), 0028 and 0031
-- (role_slots, role_requests.status) and 0054 (the security watch).
--
-- WHY. Mr. Pina, 2026-12-07: the drive-team match brief (MatchBrief.jsx) is a
-- draft on one device, so the plan never reaches the drive coach phone, the
-- pit display or the drive team. Elite teams (1678 white paper 2014, 695
-- Scoutify, 201 FeDS) show a predicted outcome per match and a plan the drive
-- team previews before queueing. This stores that plan once per match, so
-- every device reads the same one.
--
-- WHAT THIS DOES.
--   public.match_strategy        one row per (event, match key). plan jsonb:
--                    roles   { "<team>": "<play id>" }   at most 6 teams
--                    autos   { "<team>": "<auto name>" } at most 60 chars each
--                    note    text, at most 1000 chars
--                    strokes [ { r: team, k: path|arrow, ph: auto|teleop|end,
--                              p: base-36 points } ] at most 80 strokes,
--                              each at most 800 chars (200 points)
--                    by, at  who saved last and when (stamped here)
--                  version counts accepted saves; a save names the version it
--                  read and a stale one is refused with PT409 (HTTP 409), so a
--                  coach and a lead editing at once never overwrite silently.
--   public.match_strategy_plays  one row per event: the named plays the lead
--                  edits (id, label, hint), at most 10.
--   Both tables: RLS on, NO policy, every client privilege revoked by name.
--   Neither has a member column: who saved is inside the jsonb, as on the pick
--   board (0042), so the account merge has nothing to remap.
--
--   match_strategy_get(p_event)    anyone who may scout (approved students
--                  and staff, never a parent-only account): every plan of the
--                  event, the plays, and what the caller may edit (manager,
--                  and the qualification match ranges where the caller is the
--                  assigned drive coach).
--   match_strategy_save(p_event, p_match, p_plan, p_expected)   scouting
--                  managers (staff, scouting.manage, the event scouting lead)
--                  and the drive coach for that match: an event_roles
--                  drive_coach, or an assigned drive_coach request on a role
--                  board slot of the event whose match range holds the match
--                  (a slot with no range holds every match).
--   match_strategy_plays_save(p_event, p_plays)   scouting managers only.
--
-- Re-runnable. No apostrophes in comments (the SQL editor splitter).
--
-- TO UNDO.
--   drop function public.match_strategy_get(uuid),
--     public.match_strategy_save(uuid, text, jsonb, integer),
--     public.match_strategy_plays_save(uuid, jsonb),
--     scouting_private.strategy_can_edit(uuid, text),
--     scouting_private.strategy_coach_ranges(uuid),
--     scouting_private.strategy_valid_plan(jsonb);
--   (if the security watch wrapped them, first select public.security_watch_unwrap_all();
--    then drop, then select public.security_watch_wrap_all();)
--   drop table public.match_strategy, public.match_strategy_plays;
-- ============================================================

do $pre$
begin
  if to_regprocedure('scouting_private.can_manage(uuid)') is null or to_regprocedure('scouting_private.caller_access()') is null then
    raise exception '0060 needs 0022 (scouting_private.can_manage and caller_access)';
  end if;
  if to_regclass('public.role_slots') is null or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'role_requests' and column_name = 'status') then
    raise exception '0060 needs 0028 and 0031 (role_slots, role_requests.status)';
  end if;
end
$pre$;

create table if not exists public.match_strategy (
 event_id uuid not null references public.events(id) on delete cascade,
 match_key text not null check (match_key ~ '^[a-z0-9_]{1,40}\Z'),
 plan jsonb not null default '{}'::jsonb,
 version integer not null default 0,
 updated_at timestamptz not null default now(),
 primary key (event_id, match_key)
);
alter table public.match_strategy enable row level security;
revoke all on table public.match_strategy from public, anon, authenticated, service_role;

create table if not exists public.match_strategy_plays (
 event_id uuid primary key references public.events(id) on delete cascade,
 plays jsonb not null default '[]'::jsonb,
 updated_at timestamptz not null default now()
);
alter table public.match_strategy_plays enable row level security;
revoke all on table public.match_strategy_plays from public, anon, authenticated, service_role;

-- The qualification match ranges where the caller is the drive coach of this
-- event. An event_roles drive_coach, or an assigned slot with no range, is
-- every match: [null, null].
create or replace function scouting_private.strategy_coach_ranges(p_event uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog as $fn$
 select coalesce(jsonb_agg(x.r), '[]'::jsonb) from (
  select jsonb_build_array(null, null) r from public.event_roles er
   where er.event_id = p_event and er.member_id = auth.uid() and er.role = 'drive_coach'
  union all
  select jsonb_build_array(s.match_from, coalesce(s.match_to, s.match_from)) from public.role_requests rr
   join public.role_slots s on s.id = rr.slot_id
   where s.event_id = p_event and rr.member_id = auth.uid() and rr.role = 'drive_coach' and rr.status = 'assigned'
 ) x where auth.uid() is not null;
$fn$;
revoke all on function scouting_private.strategy_coach_ranges(uuid) from public, anon, authenticated, service_role;

-- May the caller change this match plan? A manager always; a drive coach for
-- a match inside one of their ranges (a playoff key counts only for an
-- every-match range).
create or replace function scouting_private.strategy_can_edit(p_event uuid, p_match text)
returns boolean language plpgsql stable security definer set search_path = pg_catalog as $fn$
declare n integer := nullif(substring(coalesce(p_match, '') from '^qm([0-9]{1,3})\Z'), '')::integer; r jsonb;
begin
 if auth.uid() is null or not scouting_private.caller_access() then return false; end if;
 if scouting_private.can_manage(p_event) then return true; end if;
 for r in select value from jsonb_array_elements(scouting_private.strategy_coach_ranges(p_event)) loop
  if jsonb_typeof(r->0) = 'null' then return true; end if;
  if n is not null and n between (r->>0)::integer and (r->>1)::integer then return true; end if;
 end loop;
 return false;
end
$fn$;
revoke all on function scouting_private.strategy_can_edit(uuid, text) from public, anon, authenticated, service_role;

-- The plan shape. Answers the first problem as a sentence, or null when good.
create or replace function scouting_private.strategy_valid_plan(p jsonb)
returns text language plpgsql immutable security definer set search_path = pg_catalog as $fn$
declare s jsonb;
begin
 if p is null or jsonb_typeof(p) <> 'object' then return 'A plan is an object.'; end if;
 if octet_length(p::text) > 65536 then return 'That plan is too big. Clear some drawing and save again.'; end if;
 if exists (select 1 from jsonb_object_keys(p) k where k not in ('roles', 'autos', 'note', 'strokes')) then return 'A plan has roles, autos, a note and strokes only.'; end if;
 if p ? 'roles' then
  if jsonb_typeof(p->'roles') <> 'object' or (select count(*) from jsonb_object_keys(p->'roles')) > 6 then return 'Roles are up to six teams.'; end if;
  if exists (select 1 from jsonb_each(p->'roles') e where e.key !~ '^[0-9]{1,5}\Z' or jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') !~ '^[a-z][a-z0-9_]{0,23}\Z') then return 'Each role is a team number and a play.'; end if;
 end if;
 if p ? 'autos' then
  if jsonb_typeof(p->'autos') <> 'object' or (select count(*) from jsonb_object_keys(p->'autos')) > 6 then return 'Autos are up to six teams.'; end if;
  if exists (select 1 from jsonb_each(p->'autos') e where e.key !~ '^[0-9]{1,5}\Z' or jsonb_typeof(e.value) <> 'string' or length(e.value #>> '{}') > 60) then return 'Each auto is a team number and up to 60 characters.'; end if;
 end if;
 if p ? 'note' and (jsonb_typeof(p->'note') <> 'string' or length(p->>'note') > 1000) then return 'The note is up to 1000 characters.'; end if;
 if p ? 'strokes' then
  if jsonb_typeof(p->'strokes') <> 'array' or jsonb_array_length(p->'strokes') > 80 then return 'A drawing is up to 80 strokes.'; end if;
  for s in select value from jsonb_array_elements(p->'strokes') loop
   if jsonb_typeof(s) <> 'object' or exists (select 1 from jsonb_object_keys(s) k where k not in ('r', 'k', 'ph', 'p'))
     or jsonb_typeof(s->'r') <> 'number' or (s->>'r')::numeric not between 0 and 99999 or (s->>'r')::numeric <> trunc((s->>'r')::numeric)
     or coalesce(s->>'k', '') not in ('path', 'arrow') or coalesce(s->>'ph', '') not in ('auto', 'teleop', 'end')
     or jsonb_typeof(s->'p') <> 'string' or (s->>'p') !~ '^[0-9a-z]+\Z' or length(s->>'p') not between 8 and 800 or length(s->>'p') % 4 <> 0 then
    return 'Each stroke is a robot, a path or arrow, a phase and its points.';
   end if;
  end loop;
 end if;
 return null;
end
$fn$;
revoke all on function scouting_private.strategy_valid_plan(jsonb) from public, anon, authenticated, service_role;

-- Does: Read the shared match strategy plans of an event, its named plays, and what you may edit.
create or replace function public.match_strategy_get(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog as $fn$
declare manager boolean;
begin
 if not scouting_private.caller_access() then raise exception using errcode='42501', message='Match strategy is available to approved student and staff accounts.'; end if;
 manager := scouting_private.can_manage(p_event);
 return jsonb_build_object(
  'event_id', p_event,
  'plans', coalesce((select jsonb_agg(jsonb_build_object('match_key', m.match_key, 'plan', m.plan, 'version', m.version, 'updated_at', m.updated_at,
     'by_name', (select coalesce(nullif(btrim(pr.nickname), ''), pr.full_name) from public.profiles pr where pr.id::text = m.plan->>'by')) order by m.match_key)
   from public.match_strategy m where m.event_id = p_event), '[]'::jsonb),
  'plays', (select p.plays from public.match_strategy_plays p where p.event_id = p_event),
  'manager', manager,
  'coach', scouting_private.strategy_coach_ranges(p_event));
end
$fn$;

-- Does: Save the shared plan for one of our matches: roles, autos, a note and the drawing on the field.
create or replace function public.match_strategy_save(p_event uuid, p_match text, p_plan jsonb, p_expected integer default 0)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog as $fn$
declare r public.match_strategy; problem text; cur integer;
begin
 if not scouting_private.strategy_can_edit(p_event, p_match) then raise exception using errcode='42501', message='Only a scouting lead, staff or the drive coach for this match can change its plan.'; end if;
 if not exists (select 1 from public.events where id = p_event and kind in ('competition', 'training')) then raise exception using errcode='22023', message='Choose a competition or training event.'; end if;
 if p_match is null or p_match !~ '^[a-z0-9_]{1,40}\Z' then raise exception using errcode='22023', message='Name the match.'; end if;
 problem := scouting_private.strategy_valid_plan(p_plan);
 if problem is not null then raise exception using errcode='22023', message=problem; end if;
 insert into public.match_strategy(event_id, match_key) values (p_event, p_match) on conflict (event_id, match_key) do nothing;
 select * into r from public.match_strategy where event_id = p_event and match_key = p_match for update;
 cur := r.version;
 if p_expected is null or p_expected <> cur then raise exception using errcode='PT409', message='Someone else changed this plan. Your copy is kept on this device: look at theirs, then save again.'; end if;
 update public.match_strategy set plan = p_plan || jsonb_build_object('by', auth.uid(), 'at', now()), version = cur + 1, updated_at = now()
  where event_id = p_event and match_key = p_match returning * into r;
 return jsonb_build_object('match_key', r.match_key, 'plan', r.plan, 'version', r.version, 'updated_at', r.updated_at,
  'by_name', (select coalesce(nullif(btrim(pr.nickname), ''), pr.full_name) from public.profiles pr where pr.id = auth.uid()));
end
$fn$;

-- Does: Change the named plays (scorer, feeder, defense, shuttle, ...) a scouting lead offers for match plans.
create or replace function public.match_strategy_plays_save(p_event uuid, p_plays jsonb)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog as $fn$
begin
 if not scouting_private.can_manage(p_event) then raise exception using errcode='42501', message='Only scouting managers can change the plays.'; end if;
 if not exists (select 1 from public.events where id = p_event and kind in ('competition', 'training')) then raise exception using errcode='22023', message='Choose a competition or training event.'; end if;
 if p_plays is null or jsonb_typeof(p_plays) <> 'array' or jsonb_array_length(p_plays) not between 1 and 10 then raise exception using errcode='22023', message='Keep 1 to 10 plays.'; end if;
 if exists (select 1 from jsonb_array_elements(p_plays) e where jsonb_typeof(e) <> 'object'
   or exists (select 1 from jsonb_object_keys(e) k where k not in ('id', 'label', 'hint'))
   or coalesce(e->>'id', '') !~ '^[a-z][a-z0-9_]{0,23}\Z'
   or jsonb_typeof(e->'label') <> 'string' or length(btrim(e->>'label')) not between 1 and 24
   or (e ? 'hint' and (jsonb_typeof(e->'hint') <> 'string' or length(e->>'hint') > 80))) then
  raise exception using errcode='22023', message='Each play has an id, a name up to 24 characters and a hint up to 80.';
 end if;
 if (select count(distinct e->>'id') from jsonb_array_elements(p_plays) e) <> jsonb_array_length(p_plays) then raise exception using errcode='22023', message='Two plays have the same id.'; end if;
 insert into public.match_strategy_plays(event_id, plays, updated_at) values (p_event, p_plays, now())
  on conflict (event_id) do update set plays = excluded.plays, updated_at = now();
 return p_plays;
end
$fn$;

revoke all on function public.match_strategy_get(uuid), public.match_strategy_save(uuid, text, jsonb, integer), public.match_strategy_plays_save(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.match_strategy_get(uuid), public.match_strategy_save(uuid, text, jsonb, integer), public.match_strategy_plays_save(uuid, jsonb)
  to authenticated;

-- The security watch (0054) notes refusals of these three, as it does every role-gated function.
select public.security_watch_wrap_all();
