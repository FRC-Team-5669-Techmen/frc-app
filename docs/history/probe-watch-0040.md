---
title: "A watch for probing attempts: refused privileged calls noted without slowing them, /security for staff, a burst push for admins"
date: 2026-12-07
branches: [claude/lane-0040-probe]
commits: []
migrations: ["0054_security_watch.sql", "0054_security_watch_rls_test.sql"]
subsystems: ["Security watch", "Connector", "Database", "Landing page and nav"]
---

Ledger 0040. Mr. Pina asked for the Techmen app to be "completely bulletproof", and the item still owed after 0052 was a watch for probing attempts, modelled on ideabosco.com's security watch (pina-hash/idea-app `docs/subsystems/security.md`, ledger 0833, migration 0524) but built natively here. His standing rule from that work applies: security never costs flow, speed or a click. An earlier agent on this lane wrote a first draft of the migration and its test and was cut off by a usage limit; this bundle reviewed it, kept the design, fixed four defects and finished the rest.

## The research, before the build

1. **OWASP Logging Cheat Sheet** (https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html). "Where possible, always log ... Authorization (access control) failures." It also says to "Ensure failures in the logging processes/systems do not prevent the application from otherwise running", to "Test the effect on the application of logging failures", that logging must not "deplete system resources", and it names the attack "An attacker leverages poor performance of logging code to reduce application performance". Those four lines are the shape of the refused path: an exception block that swallows its own fault, a fixed 64-slot ring that cannot grow, a flood row instead of unbounded rows, 180 days of retention, and a measured cost. Session tokens and secrets are on its never-log list; nothing typed by a person is stored here.
2. **OWASP ASVS 4.0, V7** (https://github.com/OWASP/ASVS/blob/master/4.0/en/0x15-V7-Error-Logging.md). 7.1.3 logs "access control failures"; 7.2.2 "all failed decisions are logged"; 7.3.3 "security logs are protected from unauthorized access and modification" (every table and sequence revoked by name from all four client roles, and the mutants prove each); 7.3.4 log in UTC (`at` is `timestamptz`, the ring stores seconds since 2026-01-01 UTC; the page shows Los Angeles time).
3. **OWASP Top 10 2025, A09 Security Logging and Alerting Failures** (https://top10.owasp.org/2025/A09_2025-Security_Logging_and_Alerting_Failures/). "Ensure all login, access control, and server-side input validation failures can be logged with sufficient user context"; a failure condition is "Appropriate alerting thresholds and response escalation processes are not in place"; and "Too many false positive alerts make it impossible to distinguish important alerts from unimportant ones." That last sentence is why one refusal never alerts and each bucket alerts at most once an hour.
4. **PostgreSQL manual, Sequence Manipulation Functions** (https://www.postgresql.org/docs/18/functions-sequence.html, the same text in 16). setval changes "are not undone if the calling transaction rolls back", and a nextval value "is not reclaimed for re-use if the calling transaction later aborts". This is the whole trick: a refusal raises, the raise rolls back every row the transaction wrote, so an INSERT into a log table vanishes; a sequence does not.
5. **Supabase PGAudit** (https://supabase.com/docs/guides/database/extensions/pgaudit). Audit events land in the dashboard's Postgres logs, filtered by hand, and global logging "can generate many logs and make it difficult to find important events". It is not readable by the app, has no per-member view and cannot push. Considered and rejected as the watch, kept as the deeper forensic tool an admin can still turn on.
6. **Supabase Auth audit logs** (https://supabase.com/docs/guides/auth/audit-logs). They cover sign-ups, sign-ins, password and token events only, not database function refusals. So nothing Supabase ships already answers "who tried to call a staff-only function".
7. **Elastic prebuilt rule, Azure AKS Potential API Enumeration by User** (https://www.elastic.co/docs/reference/security/prebuilt-rules/rules/integrations/azure/discovery_azure_aks_api_request_failure_burst). It "alerts when one identity is denied across several distinct ... resource types within the interval", runs every 5 minutes over a 9-minute look-back, and is "based on the breadth of denied resources rather than the raw failure count". Breadth inside about ten minutes is the enumeration signal.
8. **Datadog default rule, a Kubernetes user attempted a high number of actions that were denied** (https://docs.datadoghq.com/ja/security/default_rules/bz1-7ay-vqj). The same idea: permission-denied on "several distinct API endpoints in a short amount of time".
9. **ideabosco.com's own watch** (pina-hash/idea-app `docs/subsystems/security.md`, read through `gh api`). Probes are noted after the response is produced and never change it; the fifth probe in an hour is severity 3 and alerts at once; counts only, no student named in the push; admin page with counts per kind, bars per day, who, and every event behind a disclosure. Its probe hook lives in SvelteKit's server; this app has no server between the browser and PostgREST, so the equivalent point here is the database function itself.

**The threshold, from those.** One account: five refusals in ten minutes (idea-app's five, in a window the size of the Elastic look-back) OR three different functions refused in ten minutes (the breadth signal of sources 7 and 8; the app never shows a member a staff control, so a member reaching three of them is not an accident). The team: twenty in ten minutes. A flood (more than 64 between harvests): always. One alert per bucket per hour (source 3). A member who taps a stale button once never pages anyone.

## What changed

- **`supabase/migrations/0054_security_watch.sql`**. The ring (`security_watch_head` plus 64 pairs of sequences), `_security_watch_note` (three sequence calls in an exception block that swallows its own failure), `security_watch_wrap_all()` / `security_watch_unwrap_all()` (rename each role-gated, browser-callable SECURITY DEFINER function to `<name>__unwatched` and put a same-signature wrapper under the old name that re-raises the original error with a bare `RAISE`), `_security_watch_harvest()` (pg_cron every minute, copies the ring into `security_attempts`, sends the burst push through `_push_one`), `security_watch_record` (service role only, connector misuse), `security_watch_refresh()` and `security_watch_summary(days)` (staff only). `_merge_member_rules` re-declared from 0051 with the two `security_attempts` member columns, as the merge coverage rule requires.
- **`src/SecurityPage.jsx`, `src/SecurityPage.css`, `src/securityWatch.js`**: `/security`, staff only; anyone else gets `<Navigate to="/" replace />`, exactly what an unknown address gets. Bars per day stacked by kind with a labelled legend, then by kind and by person, then disclosures for every attempt, the most refused functions and the watch's own health. Degrades through `src/schemaMissing.js`. Listed in Team admin (Right now) and the feature guide.
- **Connector**: `security_watch_summary` is a hand `read` entry in `tools/connector/registry/functions.yaml`; `security_watch_refresh` is generated at confirm. `api/_lib/connector/backend.js` `noteSecurity` (best effort, never thrown) is called when a non-allowlisted account opens the consent card and when a connection is revoked for losing the allowlist or admin.
- **Two older tests read a watched function's source** (`0012` reads `claim_task`'s, `0014` reads `switch_to_fll`'s) and now read `<name>__unwatched` when it exists.

## Load-bearing decisions and why

- **Why sequences and not a log insert.** A raise rolls back an insert in the same transaction (source 4). There is no dblink or background worker on the project, and pg_net's queue is itself a table written inside the transaction. Sequences are the one write PostgreSQL never undoes. The refused path does no insert, takes no row lock and makes no network call.
- **Why wrappers and not editing 157 function bodies.** The bodies the live database holds are kept whole under a new name (the 0052 pattern for `event_role_blocker`), so the migration works on whatever the live project actually has, re-paste is a no-op, and `security_watch_unwrap_all()` puts everything back. Admins and calls with no browser claim go straight through with no exception block. Functions a policy or a view calls are left out (a wrapper per row would cost real time), as are booleans, variadic, polymorphic and OUT-parameter functions and SECURITY INVOKER ones (a definer wrapper would run an invoker body past its policies).
- **Why a refusal can never turn into success.** The wrapper's handler only notes and re-raises; the mutant that replaces `raise` with anything else fails checks 8, 11, 12 and 15.
- **Why a logging fault can never break the caller.** The note's own exception block catches everything (a read-only transaction, a missing sequence); check 15 renames the head sequence away mid-test and the refusal still comes back as itself, and the mutant that narrows the handler fails it.
- **Not recorded, on purpose**: `claim_profile` answering false (every new parent's first sign-in) and `access_request_submit` (invoker). Failed parent link requests are recorded.
- **Hidden bodies are closed to every role but their owner**, `service_role` included, which is also what the 0005 test's census expects.

## Defects found in the cut-off draft and fixed

1. The head sequence started at 0, so the first refusal ever was slot 0 and the harvester (which starts at 1) never read it. Now `start 1`.
2. `security_attempts.member_id` was unknown to `admin_merge_member`, which refuses to run while any member column is unknown: every merge would have failed (0020 checks 2 and 7, 0022 check 43, 0050 checks 40, 41 and 67 turned red). Fixed by the catalog rows.
3. Hidden bodies were granted to `service_role`, which the 0005 census refuses.
4. `claim_profile` was in the watched list but returns boolean and refuses nothing; removed. The burst rule gained the breadth clause from sources 7 and 8.

## What was measured

- Gate on the final tree: `npm run build` green; `npm test` 1739/1739 in 129 files; `npm run ds:audit` ok (79 components, 315 files); `npm run discord:calendar:test` 19/19; `npm run history:verify` lossless; `npm run test:checkin` 51/51; `npm run test:features` 2942/2946 on the full run, the 4 failures all in `family-link` with "Target page, context or browser has been closed" (the browser died under the load of parallel lanes), and `--only family-link` re-run alone 65/65.
- SQL harness (PostgreSQL 16, port 54344): **1312/1312 checks across 51 test files**, `0054_security_watch_rls_test.sql` 24/24 and every older test green with **157 functions wrapped**; the migration applies twice cleanly.
- `tools/sql-harness/mutants-0054.mjs`: **10/10 caught** (log readable, ring head usable, note helper executable, hidden body open, summary and harvest without the staff check, refusal swallowed, logging fault let through, a single refusal alerting, connector record open). Each mutant restores from the text read at start, never from git, and the baseline is re-checked green after each.
- `mutants-0051.mjs`: 76/76 still caught with 0054 on top.
- Cost, 2000 calls each in the harness: a refusal 49.5 microseconds unwatched, 158.7 watched; a staff (not admin) call through a wrapper 124.1.
- `tests/security-watch.test.js`: the page model, the route and redirect, the catalog both directions, and the connector notes both directions.

## Not verified

- **0054 is not applied to the live project.** Nothing here queried it. The live catalog may hold more or fewer candidates than the harness's 157; the page shows how many are watched once applied.
- pg_cron and the push were exercised only against the harness stubs (`_push_one` returns at once without `private.push_config`); no real push was sent.
- In fixture mode (`node tools/e2e/shoot.mjs --routes /security`), a mentor at 375 and 1440 gets the page in its "not set up yet" state with 0 console errors, and a student at 375 is redirected to `/dashboard`, as an unknown address is. The populated charts were not rendered in a browser: the fixture has no 0054 functions, so the drawn bars, legend and disclosures are covered by `tests/security-watch.test.js` only. The PostgREST path (a wrapper VOLATILE so a sequence can move in its transaction) was not run against a real PostgREST.
- `tools/sql-harness/mutants-0050.mjs` fails its baseline with or without 0054 (pre-existing: it expects a fixed row count and writes to `work/`); not touched.

## Deferred

- A later migration that `create or replace`s a watched function leaves it unwatched until `security_watch_wrap_all()` runs again; the convention line is in `docs/subsystems/security.md` and the migrations README. A census that fails the harness on an unwatched candidate would make it automatic.
- The `security_alert` push category is on by default and not yet listed in Notifications.
