-- 0059: the security watch also covers the role-gated functions 0055 to 0058
-- added or replaced (ledger 0040, follow-up in the same landing).
--
-- WHY. 0054 wraps every role-gated definer function that exists when it runs.
-- On the live project 0057 and 0058 were applied before 0054 (they reached main
-- first), so 0054 already wraps them there. In number order (a fresh database,
-- the SQL harness) 0055 to 0058 come after 0054 and their gated functions would
-- stay unwatched: they still work, their refusals are just not noted. One call
-- closes that in both orders. It is idempotent: a second run wraps nothing.
--
-- WHAT IT CHANGES. Only wrappers: each newly found gated function is renamed to
-- <name>__unwatched and a same-signature wrapper takes its name, exactly as 0054
-- does. No table, no grant to a browser role, no policy.
--
-- TO UNDO.
--   select public.security_watch_unwrap_all();   -- unwraps every watched function
--   then select public.security_watch_wrap_all(); to rewrap only what 0054 had,
--   or leave it unwrapped. Either way every function keeps working.

do $pre$
begin
  if to_regprocedure('public.security_watch_wrap_all()') is null then
    raise exception '0059 needs 0054 (security_watch_wrap_all)';
  end if;
end
$pre$;

select public.security_watch_wrap_all();
