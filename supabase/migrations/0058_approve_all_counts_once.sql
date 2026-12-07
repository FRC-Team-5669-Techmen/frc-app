-- 0058: Approve all counts only the sign-outs THIS press approved.
-- Applied by migrate.yml on main push. Re-runnable; replaces one function body,
-- no tables, columns, grants or data change.
--
-- Found by the season-day drill (tools/sql-harness/season-day.mjs, ledger 0044):
-- two mentors pressing Approve all on two phones at the 5 PM rush each read
-- "Approved 48" for the same 48 students, because approve_signout returns a row
-- another mentor approved a moment earlier (status already 'approved') and the
-- loop counted it. Nobody was signed out twice (the member lock held), but the
-- count each mentor sees was double the truth. A row counts now only when this
-- transaction decided it: decided_by is the caller and decided_at is this
-- transaction's now().
--
-- Rollback: re-run the approve_all_signouts body from 0046. That brings back the
-- double count under concurrency; nothing else depends on it.

create or replace function public.approve_all_signouts()
returns integer language plpgsql security definer set search_path = public
as $fn$
declare r record; v_req public.signout_requests; n integer := 0;
begin
  if not public.can_approve_signouts() then
    raise exception 'Only a mentor or a permitted student can approve sign-outs' using errcode='42501';
  end if;
  for r in select id from public.signout_requests where status='pending' and member_id<>auth.uid() order by requested_at,id loop
    v_req := public.approve_signout(r.id);
    if v_req.status='approved' and v_req.decided_by=auth.uid() and v_req.decided_at=now() then n := n+1; end if;
  end loop;
  return n;
end $fn$;
revoke all on function public.approve_all_signouts() from public, anon, authenticated;
grant execute on function public.approve_all_signouts() to authenticated;
