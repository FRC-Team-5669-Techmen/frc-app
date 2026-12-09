-- ============================================================
-- 0063_member_removal.sql -- remove a member from the team, and keep them out
-- (ledger: docs/prompt-ledger/entries/project-thread-94r4ep.md).
--
-- WHY. Marking a member inactive hides them from team lists and from the
-- features whose access predicates read status, but it does not keep them
-- out: claim_profile() approves every school-domain address and, when the
-- account holds no role, grants the default student role again on the next
-- sign-in. Taking the student role away therefore lasted only until they
-- opened the app. There was no way to remove a member short of the hard
-- delete, which also destroys their hours, attendance and scouting records.
--
-- WHAT IT ADDS.
--   * profiles.status gains 'removed'.
--   * admin_remove_member(p_member, p_reason): admin only, never yourself.
--     Sets status 'removed' and approved false, takes every role, the
--     roster invitation (approved_emails) and push subscriptions, and drops
--     them from role boards and sign-ups of events that have not started.
--     Hours, attendance, scouting and every other record are KEPT, hidden
--     with the account. One member_admin_log row ('remove') holds what was
--     taken, so it can be read back.
--   * claim_profile(): a removed member is refused at sign-in, approval
--     cleared and roles dropped, before the domain rule runs. Everything
--     else is 0050's body, unchanged.
--
-- To let a removed member back: set their status to active (the roster or
-- set_member_status). Their next sign-in approves them and grants the
-- student role through the ordinary domain rule.
--
-- Idempotent. NEEDS: 0050 (status check, claim_profile), 0054
-- (security_watch_wrap_all).
--
-- TO UNDO:
--   update public.profiles set status='inactive' where status='removed';
--   drop function if exists public.admin_remove_member(uuid, text);
--   drop function if exists public.admin_remove_member__unwatched(uuid, text);
--   then paste claim_profile() from 0050 again, and restore the two
--   constraints below to their 0050 / 0032 lists.
-- ============================================================

do $pre$
begin
  if to_regprocedure('public.claim_profile()') is null then raise exception '0063 needs claim_profile'; end if;
  if to_regprocedure('public.security_watch_wrap_all()') is null then raise exception '0063 needs 0054 (security_watch_wrap_all)'; end if;
end
$pre$;

alter table public.profiles drop constraint if exists profiles_status_chk;
alter table public.profiles add constraint profiles_status_chk check (status in ('active','inactive','alumni','folded','removed'));

alter table public.member_admin_log drop constraint if exists member_admin_log_action_check;
alter table public.member_admin_log add constraint member_admin_log_action_check
  check (action in ('set_name', 'merge_from', 'merge_into', 'set_status', 'remove'));

create or replace function public.claim_profile()
returns boolean language plpgsql security definer set search_path = public
as $fn$
declare em text; granted text; matched boolean; approved_before boolean; chosen text;
begin
  if auth.uid() is null then return false; end if;
  -- Read the authenticated identity from Auth, never editable metadata.
  select lower(email) into em from auth.users where id=auth.uid();
  if em is null then return false; end if;
  insert into public.profiles(id) values(auth.uid()) on conflict do nothing;
  perform 1 from public.profiles where id=auth.uid() for update;
  -- 0063: a member an admin removed from the team stays out. The school
  -- domain must not approve them again or hand back the default student role.
  if exists(select 1 from public.profiles where id=auth.uid() and status='removed') then
    update public.profiles set approved=false where id=auth.uid() and approved;
    delete from public.member_roles where member_id=auth.uid();
    return false;
  end if;
  select granted_role into granted from public.approved_emails where email=em;
  select exists(select 1 from public.allowed_domains where domain=split_part(em,'@',2)) into matched;
  select approved into approved_before from public.profiles where id=auth.uid();
  if not exists(select 1 from public.account_classifications where member_id=auth.uid()) then
    if not exists(select 1 from public.member_roles where member_id=auth.uid()) then
      chosen := coalesce(granted,case when split_part(em,'@',2)='boscotech.edu' then 'student' else 'parent' end);
      insert into public.account_classifications(member_id,classification,reason)
        values(auth.uid(),case when chosen in ('student','parent') then chosen end,case when granted is not null then 'Role explicitly assigned on the roster.'
          when chosen='parent' then 'Personal email with no roster role at first claim.' else 'School email at first claim.' end);
      insert into public.member_roles(member_id,role) values(auth.uid(),chosen) on conflict do nothing;
    else
      insert into public.account_classifications(member_id,reason) values(auth.uid(),'Existing roster roles retained.');
    end if;
  end if;
  -- An explicit later invitation/approval supersedes only the automatic
  -- personal-email default, never a legacy or admin-reviewed classification.
  if granted is not null and exists(select 1 from public.account_classifications
    where member_id=auth.uid() and reason='Personal email with no roster role at first claim.') then
    if granted<>'parent' then delete from public.member_roles where member_id=auth.uid() and role='parent'; end if;
    update public.account_classifications set classification=case when granted in ('student','parent') then granted end,
      reason='Role explicitly assigned on the roster.',classified_at=now() where member_id=auth.uid();
  end if;
  if matched or granted is not null or coalesce(approved_before,false) then
    update public.profiles set approved=true where id=auth.uid();
    -- Existing accounts retain roles. An explicit invitation remains authoritative.
    if granted is not null then
      insert into public.member_roles(member_id,role) values(auth.uid(),granted) on conflict do nothing;
    elsif not exists(select 1 from public.member_roles where member_id=auth.uid()) then
      insert into public.member_roles(member_id,role) values(auth.uid(),'student') on conflict do nothing;
    end if;
    return true;
  end if;
  return false;
end
$fn$;
revoke all on function public.claim_profile() from public, anon, authenticated, service_role;
grant execute on function public.claim_profile() to authenticated;

-- Does: Remove a member from the team and keep them out: no sign-in, no roles, off upcoming events, every record kept and hidden.
create or replace function public.admin_remove_member(p_member uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public
as $fn$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_old text; v_name text; v_email text; v_approved boolean;
  v_roles jsonb; v_invite jsonb; n_slots int := 0; n_signups int := 0; n_push int := 0;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can remove a member.' using errcode = '42501';
  end if;
  if p_member is null then raise exception 'Name the member.' using errcode = '22023'; end if;
  if p_member = auth.uid() then
    raise exception 'Your own account is not removed this way.' using errcode = '22023';
  end if;
  if v_reason is null then raise exception 'Give a reason for the change.' using errcode = '22023'; end if;

  select coalesce(p.status, 'active'), coalesce(nullif(p.nickname, ''), p.full_name, 'Member'), p.approved
    into v_old, v_name, v_approved
    from public.profiles p where p.id = p_member for update;
  if not found then raise exception 'No such member.' using errcode = 'P0002'; end if;
  select lower(email) into v_email from auth.users where id = p_member;

  select coalesce(jsonb_agg(role order by role), '[]'::jsonb) into v_roles
    from public.member_roles where member_id = p_member;
  select to_jsonb(a) into v_invite from public.approved_emails a where a.email = v_email;

  update public.profiles set status = 'removed', approved = false where id = p_member;
  delete from public.member_roles where member_id = p_member;
  if v_email is not null then delete from public.approved_emails where email = v_email; end if;
  delete from public.push_subscriptions where member_id = p_member;
  get diagnostics n_push = row_count;
  delete from public.role_requests r using public.role_slots s, public.events e
   where r.member_id = p_member and s.id = r.slot_id and e.id = s.event_id and e.starts_at > now();
  get diagnostics n_slots = row_count;
  delete from public.event_signups g using public.events e
   where g.member_id = p_member and e.id = g.event_id and e.starts_at > now();
  get diagnostics n_signups = row_count;

  insert into public.member_admin_log (member_id, actor_id, action, reason, old_value, new_value)
  values (p_member, auth.uid(), 'remove', v_reason,
          jsonb_build_object('status', v_old, 'approved', v_approved, 'roles', v_roles, 'invitation', v_invite),
          jsonb_build_object('status', 'removed', 'approved', false, 'roles', '[]'::jsonb,
                             'upcoming_role_board_entries_removed', n_slots, 'upcoming_signups_removed', n_signups,
                             'push_subscriptions_removed', n_push));

  return jsonb_build_object('member', p_member, 'name', v_name, 'from', v_old, 'to', 'removed',
                            'roles_taken', v_roles, 'invitation_taken', v_invite is not null,
                            'upcoming_role_board_entries_removed', n_slots, 'upcoming_signups_removed', n_signups,
                            'push_subscriptions_removed', n_push, 'records_kept', true);
end
$fn$;
revoke all on function public.admin_remove_member(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_remove_member(uuid, text) to authenticated;

select public.security_watch_wrap_all();
