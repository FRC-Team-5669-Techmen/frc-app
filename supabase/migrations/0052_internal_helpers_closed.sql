-- 0052_internal_helpers_closed.sql
-- Security update, 2026-12-06 (docs/history/internal-helpers-closed-0036.md).
--
-- WHAT WAS OPEN. A function created in `public` is executable by `anon` and
-- `authenticated` on arrival (the project's default privileges). Fifteen
-- SECURITY DEFINER helpers that other functions call were never taken back,
-- and none of them asks who is calling. Through the REST endpoint, with only
-- the public key, a caller could:
--   * read any member's email and their parents' emails by member id
--     (_member_email, _parent_emails), and their name, start date, onboarding
--     list, training list, suspension and Kickoff state;
--   * OPEN A PROBATION on any member, or PROPOSE THEIR REMOVAL, with a reason
--     of the caller's choosing, which also notifies the member or the admins
--     (_open_probation, _propose_removal).
-- And event_role_blocker told any signed-in account whether any member is
-- suspended or on meetings, hours or grades probation.
--
-- WHAT THIS DOES. It takes EXECUTE on the fifteen away from every browser
-- role. Nothing in src/, no policy and no invoker function calls one of them
-- (measured on the harness catalog), and the definer functions that do call
-- them run as the owner, so no page changes. event_role_blocker keeps its
-- name and signature and now answers only staff, or a member asking about
-- themselves.
--
-- Idempotent: it can be pasted twice.
--
-- TO UNDO (reopens the hole; do not):
--   grant execute on function <each name below> to anon, authenticated;
--   drop function public.event_role_blocker(uuid, uuid, text);
--   alter function public._event_role_blocker_unchecked(uuid, uuid, text) rename to event_role_blocker;
--   grant execute on function public.event_role_blocker(uuid, uuid, text) to authenticated;

do $acl$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      '_absence_excused', '_holds_cert', '_member_email', '_member_name', '_member_since',
      '_member_suspended', '_missed_kickoff', '_onboarding_json', '_open_probation',
      '_parent_emails', '_propose_removal', '_standing_member', '_training_list',
      'study_strip', 'study_current_streak')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $acl$;

-- event_role_blocker: the body the database holds today is kept whole under a
-- closed name, and the open name becomes a short gate in front of it. It does
-- not read or rewrite the old body, because 0016 was applied by hand and the
-- stored text is not byte for byte the file's (the first form of this
-- migration matched on the text, found no match on the live database on
-- 2026-12-06 and rolled back with nothing changed).
do $wrap$
begin
  if to_regprocedure('public._event_role_blocker_unchecked(uuid, uuid, text)') is null then
    alter function public.event_role_blocker(uuid, uuid, text) rename to _event_role_blocker_unchecked;
  end if;
end $wrap$;
revoke all on function public._event_role_blocker_unchecked(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public._event_role_blocker_unchecked(uuid, uuid, text) to service_role;

create or replace function public.event_role_blocker(p_member uuid, p_event uuid, p_role text)
returns text language plpgsql stable security definer set search_path = public
as $fn$
begin
  if not (public.is_staff() or p_member = (select auth.uid())) then
    raise exception 'Only staff can check another member.' using errcode = '42501';
  end if;
  return public._event_role_blocker_unchecked(p_member, p_event, p_role);
end;
$fn$;
revoke all on function public.event_role_blocker(uuid, uuid, text) from public, anon;
grant execute on function public.event_role_blocker(uuid, uuid, text) to authenticated;

notify pgrst, 'reload schema';
