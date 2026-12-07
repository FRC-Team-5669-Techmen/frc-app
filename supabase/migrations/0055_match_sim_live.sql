-- ============================================================
-- 0055_match_sim_live: the match simulator's live scoring is kept
-- (ledger 0039). Needs 0028, 0029 and 0038.
--
-- WHY. Mr. Pina asked for "a full 2026 match simulator with phases" and
-- "Simulated matches should include a human player. Full simulation, as good
-- as possible." The page now counts the match live, one tap per FUEL, per
-- human player FUEL and per foul, filed into the phase the tap fell in
-- (src/matchSim.js). 0028's sim_matches row has room only for two FUEL totals
-- and a TOWER. This keeps the rest, and logs the driver's drive time so a
-- simulated match counts toward the Driver Score (src/driverScore.js, which is
-- not changed: it already scores practice_field minutes).
--
-- WHAT THIS DOES.
--   public.sim_matches   new nullable columns, all bounded: auto_tower (the
--                 AUTO LEVEL 1 climb), fuel_wasted (FUEL that went in while our
--                 HUB was inactive, worth 0), hp_scored and hp_fed (the human
--                 player's FUEL into the HUB and to the robot), fouls_minor and
--                 fouls_major (ours, worth points to the other alliance),
--                 phases (the per-phase breakdown the page drew, an array of at
--                 most 8 small objects) and drive_session_id. No grant changes:
--                 0028's select policy covers the new columns, and clients
--                 still write nothing directly.
--   public.sim_save_match_live(...)   0028's sim_save_match with the live
--                 tally. It CALLS sim_save_match (one rule for who may save,
--                 the auto run and the battery run), then fills the new
--                 columns, then logs the driver's drive time once when asked:
--                 only when the caller is the driver, staff, or holds
--                 robot.matches (the rule driver_log_session and
--                 robot_match_import already use), and only for an approved,
--                 active driver. It marks the robot match row 0038's trigger
--                 made with that drive session and the fouls, so importing the
--                 robot's file for the same match does not log the time twice.
--   sim_save_match stays as it was, for a page still cached from before.
--
-- Re-runnable. TO UNDO: drop function public.sim_save_match_live(timestamptz,
-- timestamptz, text, text, uuid, uuid, uuid, uuid, uuid, uuid, text, integer,
-- integer, text, numeric, numeric, text, text, text, text, integer, integer,
-- integer, integer, integer, jsonb, boolean); alter table public.sim_matches
-- drop column auto_tower, drop column fuel_wasted, drop column hp_scored, drop
-- column hp_fed, drop column fouls_minor, drop column fouls_major, drop column
-- phases, drop column drive_session_id.
-- ============================================================

do $prereq$
begin
  if to_regprocedure('public.sim_save_match(timestamptz,timestamptz,text,text,uuid,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text,numeric,numeric,text,text,text)') is null
     or to_regclass('public.drive_sessions') is null or to_regclass('public.robot_matches') is null then
    raise exception '0055 needs 0028, 0029 and 0038 applied first';
  end if;
end
$prereq$;

alter table public.sim_matches add column if not exists auto_tower text;
alter table public.sim_matches add column if not exists fuel_wasted integer;
alter table public.sim_matches add column if not exists hp_scored integer;
alter table public.sim_matches add column if not exists hp_fed integer;
alter table public.sim_matches add column if not exists fouls_minor integer;
alter table public.sim_matches add column if not exists fouls_major integer;
alter table public.sim_matches add column if not exists phases jsonb;
alter table public.sim_matches add column if not exists drive_session_id uuid references public.drive_sessions(id) on delete set null;

-- Dropped and added again, so a re-paste carries any change to the bounds.
alter table public.sim_matches drop constraint if exists sim_matches_live_check;
alter table public.sim_matches add constraint sim_matches_live_check check (
      (auto_tower is null or auto_tower in ('none', 'level1', 'failed'))
      and (fuel_wasted is null or fuel_wasted between 0 and 500)
      and (hp_scored is null or hp_scored between 0 and 500)
      and (hp_fed is null or hp_fed between 0 and 500)
      and (fouls_minor is null or fouls_minor between 0 and 50)
      and (fouls_major is null or fouls_major between 0 and 50)
      and (phases is null or (jsonb_typeof(phases) = 'array' and jsonb_array_length(phases) <= 8 and length(phases::text) <= 4000)));

-- Does: Save a simulated match with its live tally (FUEL per phase, human player, fouls, AUTO climb) and log the driver's drive time once.
create or replace function public.sim_save_match_live(p_started_at timestamptz, p_ended_at timestamptz, p_alliance text, p_inactive_first text,
  p_driver uuid default null, p_operator uuid default null, p_human_player uuid default null, p_drive_coach uuid default null,
  p_battery uuid default null, p_routine uuid default null, p_auto_result text default null, p_auto_fuel integer default null,
  p_teleop_fuel integer default null, p_tower text default null, p_voltage_before numeric default null, p_voltage_after numeric default null,
  p_brownout text default 'unknown', p_human_notes text default null, p_problems text default null,
  p_auto_tower text default null, p_fuel_wasted integer default null, p_hp_scored integer default null, p_hp_fed integer default null,
  p_fouls_minor integer default null, p_fouls_major integer default null, p_phases jsonb default null, p_log_drive boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare saved jsonb; m public.sim_matches; ds public.drive_sessions; v_minutes integer; v_note text;
begin
  -- Shape first, so a bad tally saves nothing (sim_save_match checks the caller).
  if p_phases is not null and (jsonb_typeof(p_phases) <> 'array' or jsonb_array_length(p_phases) > 8 or length(p_phases::text) > 4000
     or exists (select 1 from jsonb_array_elements(p_phases) e where jsonb_typeof(e) <> 'object')) then
    raise exception 'The phase breakdown is a short list.' using errcode = '22023';
  end if;
  saved := public.sim_save_match(p_started_at, p_ended_at, p_alliance, p_inactive_first, p_driver, p_operator, p_human_player, p_drive_coach,
    p_battery, p_routine, p_auto_result, p_auto_fuel, p_teleop_fuel, p_tower, p_voltage_before, p_voltage_after, p_brownout, p_human_notes, p_problems);
  update public.sim_matches set auto_tower = p_auto_tower, fuel_wasted = p_fuel_wasted, hp_scored = p_hp_scored, hp_fed = p_hp_fed,
    fouls_minor = p_fouls_minor, fouls_major = p_fouls_major, phases = p_phases
   where id = (saved ->> 'id')::uuid returning * into m;
  if coalesce(p_log_drive, false) and p_driver is not null then
    if not (p_driver = auth.uid() or public.is_staff() or public.has_capability('robot.matches')) then
      v_note := 'Drive time not logged: only the driver, staff or a drive-team lead can log it.';
    elsif not public._driver_target_ok(p_driver) then
      v_note := 'Drive time not logged: the driver is not an approved, active student or staff member.';
    else
      v_minutes := greatest(1, least(600, round(extract(epoch from coalesce(p_ended_at, p_started_at + interval '160 seconds') - p_started_at) / 60.0)::integer));
      insert into public.drive_sessions (member_id, session_date, minutes, kind, notes, logged_by, updated_by)
      values (p_driver, (p_started_at at time zone 'America/Los_Angeles')::date, v_minutes, 'practice_field', 'Simulated match', auth.uid(), auth.uid())
      returning * into ds;
      update public.sim_matches set drive_session_id = ds.id where id = m.id returning * into m;
    end if;
  end if;
  update public.robot_matches set drive_session_id = coalesce(drive_session_id, m.drive_session_id),
    fouls = coalesce(fouls, case when coalesce(p_fouls_minor, 0) + coalesce(p_fouls_major, 0) > 0
                              then concat_ws(', ', case when p_fouls_minor > 0 then p_fouls_minor || ' minor' end, case when p_fouls_major > 0 then p_fouls_major || ' major' end) end)
   where sim_match_id = m.id;
  return to_jsonb(m) || jsonb_build_object('notes', case when v_note is null then '[]'::jsonb else jsonb_build_array(v_note) end);
end
$fn$;

revoke all on function public.sim_save_match_live(timestamptz, timestamptz, text, text, uuid, uuid, uuid, uuid, uuid, uuid, text, integer, integer, text, numeric, numeric, text, text, text,
  text, integer, integer, integer, integer, integer, jsonb, boolean) from public, anon;
grant execute on function public.sim_save_match_live(timestamptz, timestamptz, text, text, uuid, uuid, uuid, uuid, uuid, uuid, text, integer, integer, text, numeric, numeric, text, text, text,
  text, integer, integer, integer, integer, integer, jsonb, boolean) to authenticated;
