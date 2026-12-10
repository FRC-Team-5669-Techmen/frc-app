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
--   * removed_emails: the address of a removed member, kept even if the
--     account is later deleted, so the school address cannot come back as a
--     fresh account. Setting the status back to active clears it.
--   * claim_profile(): a removed member (by status or by address) is refused
--     at sign-in, approval cleared and roles dropped, before the domain rule
--     runs. Everything else is 0050's body, unchanged.
--   * admin_delete_member(): the hard delete failed on any member a newer
--     table names without a cascade (attendance_audit). It now finds every
--     such reference in the catalog: rows about the member go with them,
--     rows where they were only the actor lose the name.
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
--   drop trigger if exists profiles_removed_email_clear on public.profiles;
--   drop function if exists public._removed_email_clear();
--   drop table if exists public.removed_emails;
--   paste admin_delete_member() from supabase/admin_member_management.sql;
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

-- An address removed from the team. No member column on purpose: it must
-- outlive a hard delete of the account. Read and written only by the
-- definer functions below; no client grant.
create table if not exists public.removed_emails (
  email      text primary key check (email = lower(email)),
  removed_at timestamptz not null default now()
);
alter table public.removed_emails enable row level security;
revoke all on table public.removed_emails from public, anon, authenticated;

-- Letting a removed member back (status active again, from the roster or
-- set_member_status) also clears their address, or the next sign-in would
-- remove them again.
create or replace function public._removed_email_clear()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if old.status = 'removed' and new.status is distinct from 'removed' then
    delete from public.removed_emails r using auth.users u where u.id = new.id and r.email = lower(u.email);
  end if;
  return new;
end
$fn$;
revoke all on function public._removed_email_clear() from public, anon, authenticated, service_role;
drop trigger if exists profiles_removed_email_clear on public.profiles;
create trigger profiles_removed_email_clear after update of status on public.profiles
  for each row execute function public._removed_email_clear();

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
  -- domain must not approve them again or hand back the default student role,
  -- and an address whose account was then deleted must not come back as a
  -- fresh account either (removed_emails outlives the profile).
  if exists(select 1 from public.profiles where id=auth.uid() and status='removed')
     or exists(select 1 from public.removed_emails where email=em) then
    update public.profiles set approved=false, status='removed' where id=auth.uid();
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
  if v_email is not null then insert into public.removed_emails(email) values (v_email) on conflict do nothing; end if;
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

-- admin_delete_member, rewritten. The old body nulled a hand-kept list of
-- actor columns; tables added since (attendance_audit first) reference
-- profiles with no cascade, so the delete failed on any member they named.
-- Now every non-cascading reference to the member is read from the catalog:
-- rows ABOUT the member (a member_id or user_id column) are deleted with
-- them; rows where they were only the actor keep the row and lose the name,
-- or, where the column cannot be empty, pass to the admin deleting. A removed member's address stays in
-- removed_emails, so the deleted account cannot sign back in as new.
create or replace function public.admin_delete_member(p_member uuid)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  r record;
begin
  if not public.has_role('admin') then
    raise exception 'Permission denied: admin role required';
  end if;
  if p_member is null then raise exception 'Name the member.'; end if;
  if p_member = auth.uid() then
    raise exception 'You cannot delete your own account';
  end if;

  for r in
    select n.nspname as sch, c.relname as tbl, a.attname as col, a.attnotnull as notnull
      from pg_constraint k
      join pg_class c on c.oid = k.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
     where k.contype = 'f' and cardinality(k.conkey) = 1
       and k.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
       and k.confdeltype in ('a', 'r')
       and n.nspname not in ('auth', 'storage', 'pg_catalog', 'information_schema')
       and not (c.oid = 'public.profiles'::regclass)
     order by (a.attname in ('member_id', 'user_id')) desc
  loop
    if r.col in ('member_id', 'user_id') then
      execute format('delete from %I.%I where %I = $1', r.sch, r.tbl, r.col) using p_member;
    elsif r.notnull then
      -- An actor column that cannot be empty: the admin deleting takes it over,
      -- so a shared row (an event, a slot) is never lost with one member.
      execute format('update %I.%I set %I = $2 where %I = $1', r.sch, r.tbl, r.col, r.col) using p_member, auth.uid();
    else
      execute format('update %I.%I set %I = null where %I = $1', r.sch, r.tbl, r.col, r.col) using p_member;
    end if;
  end loop;

  -- Owned data: one cascade off the profile row, then the auth user.
  delete from public.profiles where id = p_member;
  delete from auth.users where id = p_member;
end;
$fn$;
revoke all on function public.admin_delete_member(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_delete_member(uuid) to authenticated;

select public.security_watch_wrap_all();
