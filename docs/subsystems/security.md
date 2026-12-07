# Security watch

_Written 2026-12-07 with ledger 0040 and migration 0054. Its history, with the research behind every choice, is `docs/history/probe-watch-0040.md`. The entry point and the list of every subsystem file is [`CLAUDE.md`](../../CLAUDE.md)._

## The rule above every other rule here

**Security never costs flow, speed or a click.** Nothing here adds a prompt, a captcha, a confirmation or a slower page for a member, a parent or staff. A refusal comes back to the caller exactly as before (same code, same sentence); the watch only notes that it happened. Measured on PostgreSQL 16 in the SQL harness: a refused call costs about 0.11 ms more than before, a staff call through a wrapper about 0.07 ms more, against a network round trip of tens of milliseconds.

## What is noted

- **`privileged`**: a SECURITY DEFINER function a browser role may run, whose body gates on a role (`is_admin`, `is_staff`, `has_role`, `has_capability` or SQLSTATE 42501), refused a signed-in member or someone signed out. Only a refusal counts: SQLSTATE 42501, or a sentence that starts "Permission denied", "Only staff/admin/...", "Staff only", "Admins only", or says "not yours" or "role required". A staff member's typo ("A reason is required") is never noted.
- **`other_member`**: the same refusal when the call named a member other than the caller (an argument named `member`, `p_member`, `member_id`, `student`, `parent`, `driver`, `human_player`, `drive_coach`, `from`, `into` or `target_member`).
- **`request_failed`**: `request_parent_link` raising for any reason.
- **`connector`**: the Claude connector reached with an account that may not use it (the consent card opened by a non-allowlisted account, or a connection whose account lost admin or the allowlist). Written by `api/_lib/connector/backend.js` `noteSecurity`, best effort, through the service-role-only `security_watch_record`.
- **`flood`**: more than 64 refusals between two harvests; the row's detail says how many could not be kept one by one.
- **Never noted**: admins (the wrapper sends them straight through, with no exception block), scheduled jobs and the service role (no browser claim), successful calls, `claim_profile` answering false (the normal first sign-in of anyone not on the roster), and `access_request_submit` (SECURITY INVOKER; a definer wrapper would run it past its table policies). Nothing a person typed is stored: the function's name, the time, the caller and the member the call named, nothing else.

## How it works (why it is shaped like this)

A gate refuses by raising, and a raise rolls back every row the transaction wrote, so a log insert in the refused call would vanish with it. Sequence calls are not rolled back (PostgreSQL manual, Sequence Manipulation Functions). So:

- **`security_watch_wrap_all()`** renames each watched function to `<name>__unwatched` (closed to every role but its owner) and puts a short wrapper under the old name with the same arguments, defaults, result, comment and grants. On a refusal the wrapper calls `_security_watch_note`, which writes the event into a ring of 64 slots (`security_watch_head` picks the slot, `security_watch_a<k>` / `security_watch_b<k>` hold it packed into two bigints) inside an exception block that swallows its own failure, then re-raises the original error with a bare `RAISE`. No insert, no lock, no network call on the refused path.
- **`_security_watch_harvest()`** (pg_cron `security-watch-harvest` every minute, and `security_watch_refresh()` when the page opens) copies the ring into **`security_attempts`**, matching the caller's 23-bit tag against `profiles` (two members sharing a tag leave the row unnamed, never misnamed), keeps 180 days, and sends the push below.
- **The tables** `security_attempts`, `security_watch_sites`, `security_watch_state`, `security_watch_alerts` and every ring sequence are revoked by name from `public`, `anon`, `authenticated` and `service_role`; every helper is revoked by name too. `security_watch_summary(days)` and `security_watch_refresh()` are open to `authenticated` and check `is_staff()` inside (42501 otherwise). `admin_merge_member` moves both `security_attempts` member columns to the kept account.

## A function replaced later is unwatched until re-wrapped

A later migration that `create or replace`s a watched function replaces the wrapper and leaves that function unwatched (still working, still gated, just not noted). `/security` says how many are unwatched under "How the watch is running". **A migration that replaces a role-gated definer function ends with:**

```sql
do $w$ begin if to_regprocedure('public.security_watch_wrap_all()') is not null then perform public.security_watch_wrap_all(); end if; end $w$;
```

A test that reads a watched function's source (`prosrc`, `pg_get_functiondef`) reads `<name>__unwatched` when it exists (0012 and 0014's tests show the form).

## How staff hear about it

- **`/security`** (`src/SecurityPage.jsx`, model `src/securityWatch.js`): staff only; anyone else is redirected exactly as an unknown address is, so the page's existence is not confirmed. Bars per day stacked by kind with a labelled legend, then by kind and by person, then every attempt, the most refused functions and the watch's own health behind disclosures. Before 0054 is applied it says the watch is not set up yet (`src/schemaMissing.js`). Listed in Team admin, Right now, and in the feature guide for staff.
- **Push** (category `security_alert`, through `_push_one`, to every admin): one alert per burst, never for one refusal. A burst is five refusals from one account in ten minutes, three different functions refused to one account in ten minutes, twenty across the team in ten minutes, or a flood. At most one per bucket per hour, counts only, nobody named.
- **The connector** reads it as `security_watch_summary` (a hand `read` entry in `tools/connector/registry/functions.yaml`, so "what did the security watch see this week" answers at once).

## Proof

- `node tools/sql-harness/run.mjs --tests supabase/migrations/0054_security_watch_rls_test.sql` (24 checks, both directions) and the whole harness (every older test still green with 157 functions wrapped).
- `node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/mutants-0054.mjs` (10 permissive mutants).
- `tests/security-watch.test.js` (the page model, the route, the catalog lines, the connector notes).
