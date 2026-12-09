-- ============================================================
-- 0062_build_role_weeks.sql -- every role's live weeks on /build
-- (ledger 0048; the sending end is idea-app migration 0547, ledger 0985).
--
-- WHAT IT DOES. ideabosco.com now keeps a week-by-week plan for every team
-- role (captains to social media) and posts each week's items to the FRC
-- task board. Its mirror snapshot gained a 'roles' array: area, week (0 =
-- before kickoff, 1 to 6, 7 = first event), title, done when, due date,
-- state (unposted, open, doing, done) and the task number. No address is in
-- it. idea_build_sync already stores the whole snapshot, so only the read
-- changes: build_season_read() passes 'roles' through. Everything else it
-- returns is exactly 0057's.
--
-- Idempotent. NEEDS: 0057.
--
-- TO UNDO: paste build_season_read() from 0057 again.
-- ============================================================

do $pre$
begin
  if to_regprocedure('public.build_season_read()') is null then
    raise exception '0062 needs 0057 (build_season_read)';
  end if;
end
$pre$;

create or replace function public.build_season_read()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  m       public.idea_build_mirror;
  v_email text;
  s       jsonb;
begin
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid()) then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  select * into m from public.idea_build_mirror where id;
  if m.id is null then
    return jsonb_build_object('ok', true, 'season', null, 'received_at', null);
  end if;
  select lower(btrim(u.email)) into v_email from auth.users u where u.id = auth.uid();
  s := m.snapshot;
  return jsonb_build_object(
    'ok', true,
    'received_at', m.received_at,
    'source_revision', m.source_revision,
    'season', s -> 'season',
    'robots', coalesce(s -> 'robots', '[]'::jsonb),
    'subsystems', coalesce(s -> 'subsystems', '[]'::jsonb),
    'milestones', coalesce(s -> 'milestones', '[]'::jsonb),
    'leads', coalesce((select jsonb_agg(l - 'email') from jsonb_array_elements(s -> 'leads') l), '[]'::jsonb),
    'my_areas', coalesce((select jsonb_agg(l ->> 'area') from jsonb_array_elements(s -> 'leads') l
      where lower(l ->> 'email') = v_email), '[]'::jsonb),
    'parts', coalesce(s -> 'parts', '[]'::jsonb),
    'roles', coalesce(s -> 'roles', '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(w - 'email') from jsonb_array_elements(s -> 'making') w
      where lower(w ->> 'email') = v_email), '[]'::jsonb)
  );
end;
$fn$;

revoke all on function public.build_season_read() from public, anon, authenticated;
grant execute on function public.build_season_read() to authenticated;

-- 0054: a replaced function is watched again (this one gates on no role, so
-- the call changes nothing for it; it keeps the rule for every migration).
do $w$
begin
  if to_regprocedure('public.security_watch_wrap_all()') is not null then
    perform public.security_watch_wrap_all();
  end if;
end
$w$;
