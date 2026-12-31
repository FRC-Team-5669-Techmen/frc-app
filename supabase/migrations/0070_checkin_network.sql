-- ============================================================
-- 0070_checkin_network.sql -- was the phone on the school network when it
-- scanned? One word per scan, no step for the student
-- (ledger: docs/prompt-ledger/entries/project-thread-c8fq4w-fll.md).
--
-- WHY. Mr. Pina, 2026-12-31: "i believe collecting telemetry and data such as
-- this would be useful to determining sign in legitimacy over making signing
-- in tedious or annoying."
--
-- WHAT IS KEPT. For each tag check-in: 'school', 'other' or 'unset' (no school
-- network named yet), the check-in it belongs to, and the time. Nothing else:
-- no address, no location, no phone or browser details. The address of the
-- request is compared in memory and never written. school_networks holds the
-- school's own network, from the one tap a mentor makes on the school Wi-Fi.
--
-- WHO SEES IT. Mentors and admins, through checkin_network_report. Not
-- students, parents or student leads. No table here can be read by a browser.
--
-- HOW LONG. 45 days, then checkin_signals_purge deletes it every night. No
-- outside source sets that number; it covers one month plus time to look.
--
-- IT NEVER STOPS A SCAN. The trigger swallows every error of its own, and
-- 'other' is a reason to look, not proof: cellular data reads the same way.
--
-- THE ADDRESS. PostgREST gives a function the request headers
-- (request.headers). cf-connecting-ip is written by Supabase's edge; without
-- it, the LAST x-forwarded-for entry is used, because a caller can write the
-- earlier ones (https://github.com/orgs/supabase/discussions/34647).
--
-- TO UNDO:
--   drop trigger if exists checkin_signal_note on public.attendance_events;
--   select cron.unschedule('checkin-signals-purge');
--   drop function if exists public.checkin_network_report(int), public.school_network_add(), public.school_network_remove(uuid),
--     public.checkin_signal_note(), public.checkin_signals_purge(), public._request_network(), public._on_school_network();
--   drop table if exists public.checkin_signals, public.school_networks;
-- Paste _merge_member_rules from 0054 again. Then drop any '<name>__unwatched' left by security_watch_wrap_all.
-- ============================================================

do $pre$
begin
  if to_regprocedure('public._la_date(timestamptz)') is null then raise exception '0070 needs 0015 (_la_date)'; end if;
  if to_regprocedure('public._ops_mentor()') is null then raise exception '0070 needs 0051 (_ops_mentor)'; end if;
end
$pre$;

create table if not exists public.school_networks (
  id     uuid primary key default gen_random_uuid(),
  net    cidr not null unique,
  set_by uuid references public.profiles(id) on delete set null,
  set_at timestamptz not null default now()
);
create table if not exists public.checkin_signals (
  event_id   uuid primary key references public.attendance_events(id) on delete cascade,
  member_id  uuid not null references public.profiles(id) on delete cascade,
  network    text not null check (network in ('school', 'other', 'unset')),
  created_at timestamptz not null default now()
);
create index if not exists checkin_signals_created_idx on public.checkin_signals (created_at);
alter table public.school_networks enable row level security;
alter table public.checkin_signals enable row level security;
revoke all on public.school_networks, public.checkin_signals from public, anon, authenticated;

-- The network this request came from: a /24 (IPv4) or a /48 (IPv6), or null.
create or replace function public._request_network()
returns cidr language plpgsql stable security definer set search_path = public
as $fn$
declare h json; v text; a inet;
begin
  h := nullif(current_setting('request.headers', true), '')::json;
  v := coalesce(nullif(btrim(h->>'cf-connecting-ip'), ''),
                nullif(btrim(regexp_replace(coalesce(h->>'x-forwarded-for', ''), '^.*,', '')), ''));
  a := v::inet;
  if a is null or a << any (array['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','127.0.0.0/8','169.254.0.0/16','fc00::/7','fe80::/10','::1/128']::inet[])
     or host(a) in ('0.0.0.0', '::') then return null; end if;
  return network(set_masklen(a, case family(a) when 4 then 24 else 48 end))::cidr;
exception when others then return null;
end $fn$;
revoke all on function public._request_network() from public, anon, authenticated, service_role;

create or replace function public._on_school_network()
returns text language sql stable security definer set search_path = public
as $fn$
  select case when not exists (select 1 from public.school_networks) or n.net is null then 'unset'
              when exists (select 1 from public.school_networks s where s.net >>= n.net) then 'school'
              else 'other' end
    from (select public._request_network() as net) n;
$fn$;
revoke all on function public._on_school_network() from public, anon, authenticated, service_role;

create or replace function public.checkin_signal_note()
returns trigger language plpgsql security definer set search_path = public
as $fn$
begin
  begin
    if new.type = 'in' and new.method = 'nfc' and new.user_id = auth.uid() and coalesce(new.category, 'build') in ('build', 'volunteer') then
      insert into public.checkin_signals(event_id, member_id, network) values (new.id, new.user_id, public._on_school_network())
        on conflict (event_id) do nothing;
    end if;
  exception when others then null; -- a scan is never refused over this
  end;
  return null;
end $fn$;
revoke all on function public.checkin_signal_note() from public, anon, authenticated, service_role;
drop trigger if exists checkin_signal_note on public.attendance_events;
create trigger checkin_signal_note after insert on public.attendance_events
  for each row execute function public.checkin_signal_note();

-- Does: Shows mentors which tag check-ins came from outside the school network, by day.
create or replace function public.checkin_network_report(p_days int default 14)
returns jsonb language plpgsql stable security definer set search_path = public
as $fn$
declare v_days int := least(greatest(coalesce(p_days, 14), 1), 45);
begin
  if not public._ops_mentor() then raise exception 'Only mentors can see this' using errcode = '42501'; end if;
  return jsonb_build_object(
    'networks', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'net', net::text, 'set_at', set_at) order by set_at), '[]'::jsonb) from public.school_networks),
    'here', public._on_school_network(),
    'days', (select coalesce(jsonb_agg(d.j order by d.day desc), '[]'::jsonb) from (
      select public._la_date(e.event_time) as day,
             jsonb_build_object('day', public._la_date(e.event_time), 'checked', count(*) filter (where s.network <> 'unset'),
               'other', coalesce(jsonb_agg(jsonb_build_object('member_id', s.member_id, 'at', e.event_time, 'category', coalesce(e.category, 'build')) order by e.event_time)
                          filter (where s.network = 'other'), '[]'::jsonb)) as j
        from public.checkin_signals s join public.attendance_events e on e.id = s.event_id
       where e.event_time >= now() - make_interval(days => v_days)
       group by 1) d where (d.j->>'checked')::int > 0));
end $fn$;
revoke all on function public.checkin_network_report(int) from public, anon, authenticated;
grant execute on function public.checkin_network_report(int) to authenticated;

-- Does: Names the network the mentor's own phone or laptop is on right now as a school network.
create or replace function public.school_network_add()
returns text language plpgsql security definer set search_path = public
as $fn$
declare v cidr := public._request_network();
begin
  if not public._ops_mentor() then raise exception 'Only mentors can set the school network' using errcode = '42501'; end if;
  if v is null then raise exception 'Could not read which network you are on. Nothing was saved.' using errcode = '22023'; end if;
  insert into public.school_networks(net, set_by) values (v, auth.uid()) on conflict (net) do nothing;
  return v::text;
end $fn$;
revoke all on function public.school_network_add() from public, anon, authenticated;
grant execute on function public.school_network_add() to authenticated;

-- Does: Takes a school network off the list. Check-ins already marked keep their mark.
create or replace function public.school_network_remove(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $fn$
begin
  if not public._ops_mentor() then raise exception 'Only mentors can set the school network' using errcode = '42501'; end if;
  delete from public.school_networks where id = p_id;
end $fn$;
revoke all on function public.school_network_remove(uuid) from public, anon, authenticated;
grant execute on function public.school_network_remove(uuid) to authenticated;

create or replace function public.checkin_signals_purge()
returns int language plpgsql security definer set search_path = public
as $fn$
declare n int;
begin
  delete from public.checkin_signals where created_at < now() - interval '45 days';
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke all on function public.checkin_signals_purge() from public, anon, authenticated, service_role;

-- The account merge moves both new member references. The whole list is
-- restated from 0054 because the coverage checks read one full declaration.
create or replace function public._merge_member_rules()
returns table (tbl text, col text, rule text) language sql immutable set search_path = public as $fn$
  select x.tbl, x.col, x.rule from (values
    ('profiles', 'id', 'profile'),
    ('checkin_signals', 'member_id', 'move'),
    ('school_networks', 'set_by', 'move'),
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

do $sched$
begin
  if to_regclass('cron.job') is not null then
    if exists (select 1 from cron.job where jobname = 'checkin-signals-purge') then perform cron.unschedule('checkin-signals-purge'); end if;
    perform cron.schedule('checkin-signals-purge', '20 8 * * *', 'select public.checkin_signals_purge()');
    raise notice '0070 purge job scheduled: %', (select count(*) from cron.job where jobname = 'checkin-signals-purge');
  end if;
end
$sched$;

do $w$ begin
  if to_regprocedure('public.security_watch_wrap_all()') is not null then perform public.security_watch_wrap_all(); end if;
end $w$;
