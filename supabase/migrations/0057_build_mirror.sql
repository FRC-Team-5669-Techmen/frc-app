-- ============================================================
-- 0057_build_mirror.sql -- the build season, mirrored from ideabosco.com
-- (ledger 0043; the sending end is idea-app migration 0536 and
-- src/lib/server/robot-build/mirror.ts, ledger 0887 there).
--
-- WHAT IT DOES. ideabosco.com runs the robot build: part numbers from the
-- robot's CAD, made and installed counts on robots A and B, who is making
-- what, the season plan and the area leads. After every write there it posts
-- the whole picture here, to idea_build_sync(p_secret, p_snapshot), which
-- keeps ONE row. The Techmen app reads it through build_season_read() for the
-- /build page: the season clock, both robots, the plan, and the member's own
-- build work matched by school email.
--
-- THE SECRET IS THE CERTIFICATION MIRROR'S. idea_build_sync checks the same
-- bcrypt hash in public.idea_cert_sync_key that idea_cert_sync checks (0001),
-- so nothing new is set up: the same three TECHMEN_* variables on the site
-- already send both. With no key configured it refuses like a wrong key.
--
-- WHO READS WHAT. Any signed-in account with a profile reads the season
-- (names, never addresses: every email is stripped except the caller's own
-- work, which is returned as "mine"). The mirror table has RLS on with no
-- policy and every privilege revoked; nothing but the two functions touches it.
--
-- NEEDS: 0001 (idea_cert_sync_key, pgcrypto in schema extensions).
--
-- TO UNDO:
--   drop function if exists public.build_season_read();
--   drop function if exists public.idea_build_sync(text, jsonb);
--   drop table if exists public.idea_build_mirror;
-- ============================================================

create table if not exists public.idea_build_mirror (
  id              boolean     primary key default true check (id),
  snapshot        jsonb       not null,
  source_revision text,
  received_at     timestamptz not null default now()
);
alter table public.idea_build_mirror enable row level security;
revoke all on table public.idea_build_mirror from public, anon, authenticated;

create or replace function public.idea_build_sync(p_secret text, p_snapshot jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_hash     text;
  v_ok       boolean;
  v_problems text[] := '{}';
  k          text;
begin
  select key.secret_hash into v_hash from public.idea_cert_sync_key key where key.id;
  if v_hash is null then
    perform extensions.crypt(coalesce(p_secret, ''), extensions.gen_salt('bf'));
    v_ok := false;
  else
    v_ok := coalesce(p_secret, '') <> '' and extensions.crypt(coalesce(p_secret, ''), v_hash) = v_hash;
  end if;
  if not v_ok then
    raise exception 'idea_build_sync: refused' using errcode = '28000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('public.idea_build_sync', 0));

  if p_snapshot is null or jsonb_typeof(p_snapshot) <> 'object' then
    return jsonb_build_object('ok', false, 'error', array['snapshot must be a JSON object']);
  end if;
  if jsonb_typeof(p_snapshot -> 'season') not in ('object', 'null') or not (p_snapshot ? 'season') then
    v_problems := v_problems || 'season must be an object or null'::text;
  end if;
  if jsonb_typeof(p_snapshot -> 'season') = 'object' then
    foreach k in array array['robots', 'subsystems', 'milestones', 'leads', 'parts', 'making'] loop
      if jsonb_typeof(p_snapshot -> k) is distinct from 'array' then
        v_problems := v_problems || (k || ' must be an array');
      end if;
    end loop;
  end if;
  if octet_length(p_snapshot::text) > 4000000 then
    v_problems := v_problems || 'snapshot is too large'::text;
  end if;
  if cardinality(v_problems) > 0 then
    return jsonb_build_object('ok', false, 'error', v_problems);
  end if;

  insert into public.idea_build_mirror (id, snapshot, source_revision, received_at)
  values (true, p_snapshot, p_snapshot ->> 'source_revision', now())
  on conflict (id) do update set snapshot = excluded.snapshot,
    source_revision = excluded.source_revision, received_at = excluded.received_at;

  return jsonb_build_object('ok', true,
    'parts', coalesce(jsonb_array_length(p_snapshot -> 'parts'), 0));
end;
$fn$;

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
    'mine', coalesce((select jsonb_agg(w - 'email') from jsonb_array_elements(s -> 'making') w
      where lower(w ->> 'email') = v_email), '[]'::jsonb)
  );
end;
$fn$;

revoke all on function public.idea_build_sync(text, jsonb) from public, anon, authenticated;
grant execute on function public.idea_build_sync(text, jsonb) to anon, authenticated;
revoke all on function public.build_season_read() from public, anon, authenticated;
grant execute on function public.build_season_read() to authenticated;
