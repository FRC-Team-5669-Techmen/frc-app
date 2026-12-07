# `supabase/migrations/` -- numbered migrations, from 2026-09-02 forward

**This directory holds the numbered migrations.** It was established empty by
the conformance bundle on 2026-09-02, and nothing was renumbered or moved to
create it. The first four, `0001` to `0004`, landed on 2026-10-01, each with its
`_rls_test.sql`; none had been applied to the live project when written. `0005`
(the event family hub, with its test) and `0006` (the Beach Blitz 2026 seed,
data only, so no test of its own; the 0005 test builds its own fixture event)
landed on 2026-10-04, likewise unapplied. `0007` (the event hub's open
sign-up link, with its test) landed on 2026-10-05, and `0008` (the hub's
family changes: a parent driving without their own student, more than one
parent per family and removing one, a family leaving the trip, mentors
seating two at once, the one-child rule made permanent; with its test) the
same day. `0009` (households: a parent with more than one student, with its
test) landed on 2026-10-06, and `0010` (the hub roster and names, with
its test) and `0011` (the parent service hours note and export) the same
day. `0011` changes no grant or policy, so it has no `_rls_test.sql`; it is
proven by `tools/sql-harness/check-0011.mjs`. `0012` (job claiming gated
on the IDEA certifications mirror, with its test) landed on 2026-10-16. `0013` (handbook signatures, with its test) landed on
2026-10-19, `0014` (sign-out requests and meeting check-in, with its test; needs 0004) `0015` (member standing, with its test; needs 0014) `0016` (event rosters, with its test; needs 0015, and the hub for its last block) and `0017` (families and records, with its test; needs 0015) the same day. `0018` (the connector, with its test) landed on 2026-10-19; `0019` (every page write as a function, with its test), `0020` (set a member name and merge accounts, with its test) and `0021` (deleted rows in connector previews and audit rows, with its test) on 2026-10-20, ledger 0014, each needing everything before it. `0022` (scouting, with its test) landed on 2026-10-21, ledger 0015. `0023` (family link recovery: a mentor sends one family its event hub link, the open link contact, trip sign-ups on the family link; with its test; needs 0005 to 0011 and 0017) landed on 2026-10-22, ledger 0016, with `0024` (the feedback inbox: sign-out sent-back push, the access request email, answers to feedback; with its test; needs 0002, 0014, 0015, `access_requests.sql` and `push_notifications.sql`) and `0025` (the absence rules matched to the handbook; with its test; needs 0014 and 0015, and re-defines four 0015 functions, so paste it again after any re-paste of 0015). `0026` (the battery log, with its test; needs the frozen foundation only, and replaces `_merge_member_rules` from 0024, so paste it again after any re-paste of 0020, 0022 or 0024) landed on 2026-10-23, ledger 0017, with `0027` (scouting REBUILT match fields, with its test; needs 0022, and re-defines 0022's `scouting_private.validate`, so paste 0027 again after any re-paste of 0022). The same day, ledger 0021 added the Migrate workflow; as of then 0001 to 0026 are applied by hand and 0027 and 0028 are not (they are the first the workflow applies). `0029` (the driver leaderboard, with its test; needs the frozen foundation only, and replaces `_merge_member_rules` from 0028, so paste it again after any re-paste of 0020, 0022, 0024, 0026 or 0028) landed on 2026-10-23, ledger 0020, and is applied by the workflow. `0030` (scouting pairs, super scouts and match-number shifts, with its test; needs 0027) landed the same day, ledger 0022, applied by the workflow. `0034` (team_attendance_summary without `profiles.created_at`, which the live table does not have; with its test, which drops that harness-only column inside its transaction; needs 0032) landed the same day. `0033` (the human player leaderboard, with its test; needs the frozen foundation only, and replaces `_merge_member_rules` from 0031, so apply it again after any re-paste of 0020, 0022, 0024, 0026, 0028, 0029 or 0031) landed on 2026-10-23, ledger 0025, after 0034 was already recorded, so the workflow applied it out of number order on purpose. `0035` (Meet a team: `team_connections` and its contacts, the `meet_team` role, give everyone a slot, Do this now, and Meet a team boxes on the Beach Blitz template and live event; with its test; needs 0031 and 0033, and replaces `_merge_member_rules` from 0033 with the `team_connections` columns added, so paste it again after any re-paste of 0020, 0022, 0024, 0026, 0028, 0029, 0031 or 0033) landed the same day, ledger 0026. `0036` (the role board keeps an event on Home while you hold an assigned slot there, with `next_shift_at`; changes no grant or policy, so no `_rls_test.sql`; proven by `tools/sql-harness/check-0036.mjs`; needs 0031, re-paste after any re-paste of 0031) landed on 2026-10-28, ledger 0029, applied by the workflow. `0037` (scouting observation options: `scouting_options`, the lead's list, scouts' requests, `payload.custom` checked by `validate_custom`; with its test; needs 0030 and 0035, re-defines `scouting_private.validate` from 0030 and `_merge_member_rules` from 0035, so paste it again after any re-paste of either) landed the same day, ledger 0029. `0038` (the robot match log: `robot_matches`, one row per match from the robot's file or the Match Sim page, the `robot.matches` capability, `robot_match_import` / `robot_match_update` / `robot_match_fill_official`, a trigger on `sim_matches` and a backfill of every existing simulated match; with its test; needs 0026, 0028, 0029 and 0037, and re-defines `_merge_member_rules` from 0037, so paste it again after any re-paste of 0037) landed the same day, ledger 0028. `0040` (Approve all on `/verify-hours`: `staff_approve_logged_hours(uuid[])`, staff only, approves the listed entries still pending and returns them; with its test; needs the frozen `logged_hours.sql`, `logged_hours_verify_cols.sql` and `skills_catalog.sql` only) landed on 2026-10-28, ledger 0028c. 0039 was not in this directory when 0040 was written; the number was assigned by the prompt. `0042` (the shared pick board: `scouting_pick_board`, one row per event, closed to clients, read by `scouting_pick_board_get` and written by `scouting_pick_board_save` for scouting managers, with a version guard on the live selection; with its test; needs 0022's `scouting_private.can_manage` and `caller_access` only) landed the same day, ledger 0032. `0043` (My schedule: `my_schedule_rides`, the caller's own trip seats; `schedule_reminders_run` on pg_cron every minute, a push 10 minutes before every assigned role board slot and 15 before a car leaves, through `_push_one`; the closed `schedule_reminders_sent` ledger; with its test; needs 0005, 0024 and 0031) landed on 2026-10-30, ledger 0033. `0044` (the October standing correction: meeting attendance from open sessions, unrecorded meetings left out, a hold on mass probation, the 27 October probations dismissed; with its test; needs 0014, 0015 and 0025, re-defines 0025's `_member_meetings` and wraps 0015's `standing_evaluate`, so apply it again after any re-paste of 0015 or 0025) landed on 2026-11-01, ledger 0034. `0045` (the October correction mail: one correction queued in `notice_outbox` to every address that got the 2026-11-01 probation mail, text approved by Mr. Pina; data only, so no `_rls_test.sql`; needs 0015 and 0044; queues nothing twice) landed the same day, ledger 0034. `0054` (the security watch: refused privileged calls noted through sequences that survive the rollback, wrappers over 157 role-gated definer functions in the harness, `/security`, a burst push; with its test and `tools/sql-harness/mutants-0054.mjs`; re-defines `_merge_member_rules` from 0051 with two rows added, so paste it again after any re-paste of 0051; a later migration that replaces a role-gated definer function ends by calling `security_watch_wrap_all()`, `docs/subsystems/security.md`) landed on 2026-12-07, ledger 0040.

**Every numbered test can now be run here, before anyone pastes it.**
`node tools/sql-harness/run.mjs` builds a throwaway PostgreSQL 16 with Supabase
stand-ins, applies the frozen files and the numbered migrations, and counts the
rows each `_rls_test.sql` returns (its README has the flags and what it cannot
see). A pass there is evidence about the SQL, never about the live project.

## The three rules

### 1. A new SQL file is numbered, and lives here

`NNNN_short_snake_case_name.sql`, starting at `0001`. Four digits, zero-padded,
one file per change, in the order they must be applied.

```
supabase/migrations/0001_add_practice_log.sql
supabase/migrations/0002_practice_log_rls.sql
```

**Take the next number by reading this directory, and record it in your prompt
ledger entry** (`docs/prompt-ledger/`) BEFORE the work starts. Two sessions
running in parallel will otherwise both read the same highest number and both
pick the next one -- that is a real failure with a real precedent in the sibling
`idea-app` repo, where two migrations both claimed `0146`. The ledger's
"Migration permitted" field exists for exactly this check: two prompts may not
both permit a migration at the same time, whatever files they otherwise own.

### 2. The existing SQL is FROZEN WHERE IT IS

`supabase/*.sql` (56 files) and `sql/forgotten_checkout.sql` are **not
renumbered, not renamed, and not moved into this directory.** Ever.

Every one of them has already been pasted into the Supabase SQL editor against
the live project, most of them months ago. Their filenames are the only handle
anybody has on what was run: they are cited by name in `docs/history/`, in
`CLAUDE.md`, in each other's comments, and in the notes of whoever applied them.
Renaming a file that has already been applied does not tidy the history, it
destroys the only record of it, and it invites a re-run of something that was
never meant to run twice.

The two directories therefore mean different things, and that is the point:

| | what it holds | ordering | applied? |
|---|---|---|---|
| `supabase/*.sql`, `sql/` | everything up to 2026-09-02 | none; read the file's own header | assume yes, but **verify** |
| `supabase/migrations/` | everything after | the number | read the file's header |

### 3. A migration ships with its test beside it

Where a file adds or changes an RLS policy, a grant, or a revoke, it gets a
sibling that proves the boundary holds:
`NNNN_add_practice_log_rls_test.sql`.

The pattern already exists in this repo and it works. `feedback_rls_test.sql`,
`member_applications_rls_test.sql` and `parent_responses_rls_test.sql` each run
inside a `begin ... rollback`, so they are safe against live data, and each
carries **positive controls** so a broken-shut policy cannot fake a pass.
`feedback_rls_test.sql`'s own history is the argument for them: seven negative
controls were run against it and the first version caught only six -- an UPDATE
has to FIND its rows, and row lookup goes through the SELECT policy, so a test
that thought it was checking UPDATE was checking SELECT again.

Three of the frozen SQL files have a test sibling; every numbered migration has
had one since `0001`, which made seven on 2026-10-01, eight on 2026-10-04, nine on 2026-10-05 with
`0007`, ten later that day with `0008`, eleven on 2026-10-06 with `0009`, and
twelve the same day with `0010`, and thirteen on 2026-10-16 with `0012`
(a pure data seed such as `0006` has no boundary to test). That is the number
this rule exists to move.

## How SQL actually reaches this database

**By hand, in the Supabase SQL editor, until the repository secret
`SUPABASE_MIGRATE_DB_URL` is set. After that, `.github/workflows/migrate.yml`
applies every file in this directory that the database has not recorded.**
`docs/subsystems/database.md` has the whole path and the one-time setup.

What the workflow does with this directory, on a push to `main` touching it:

- applies every `NNNN_name.sql` not recorded in
  `supabase_migrations.schema_migrations`, in number order, each in its own
  transaction with its record row inside it, stopping at the first failure.
  **Never** an `_rls_test.sql`, never the frozen files. Two files with one
  number stop it before it connects.
- 0001 to 0026 are recorded as hand-applied by the tool itself
  (`BASELINE` in `tools/apply-migration.mjs`) and are never replayed. Do not
  extend that list; a later file is recorded by being applied.
- so a migration that lands on `main` is live a minute later, while Vercel
  deploys the same push. It must still be re-runnable, and code that reads it
  must still degrade through `src/schemaMissing.js`.
- **A file pasted by hand after the secret exists is not recorded.** Record it:
  `insert into supabase_migrations.schema_migrations (version, name) values
  ('NNNN', 'name_after_the_number') on conflict do nothing;`
- `node tools/apply-migration.mjs --dry-run --offline` lists what is pending
  beyond the baseline without a database.

Until the secret exists, the rest of this section holds as written:

- There is no `supabase db push` in any workflow, and `ci.yml` reads no
  credential. Without the secret, nothing records which files have run.
- So **a file existing on `main` says nothing about the database having it.** The
  only proof a migration is live is querying the live project for the objects it
  creates -- the table, the index by name, the constraint by name, the function
  in `pg_proc` -- and reporting what was found.
- Nearly every existing file opens with a line like *"Run once in the Supabase
  SQL editor, BEFORE testing the UI"*. That line is the apply instruction, and
  it is addressed to a person.
- `supabase/config.toml` pins `verify_jwt = false` for the six Edge Functions
  that are invoked by pg_cron or by capability URL. Deploying those is a
  separate manual step (`npx supabase functions deploy <name>`), and
  `discord-calendar` is the one function that is not single-file and so cannot
  be deployed from the Dashboard editor.

**This is why `deploy.yml` asks for a typed confirmation** rather than a button
press (its sentence predates the Migrate workflow; once the secret exists, a
migration that reaches `main` is applied by that workflow). The sentence a person types is the one fact no check in this repository
can establish: that the SQL this deploy depends on has already been run. A
deploy of code whose migration has not been applied ships an app that calls a
table the database does not have, to students who are checking in on their
phones.

## Writing one

The conventions below are this repo's, learned from files that had to be pasted
twice:

- **Make it re-runnable.** Hand application invites a second paste. Guard every
  `create` with `if not exists`, wrap constraint adds in a `do $$` block that
  checks `pg_constraint`, use `create or replace` for functions, and precede
  every `create policy` with a `drop policy if exists`. Only ever drop what the
  same file creates -- a `drop policy if exists` naming a policy this file does
  not create is a no-op today and one re-paste away from silently deleting a
  policy a later migration added under that name.
- **Say what undoes it**, in the file, before it is applied: the SQL that
  returns production to its prior state, or an explicit statement that the
  change cannot be reversed and why.
- **Grants are not optional and their absence is silent.** The project's
  bootstrap `ALTER DEFAULT PRIVILEGES` grants `authenticated` everything on a
  new public table, so a table with no policy for an operation fails at **0
  rows, with no error**, rather than raising. Where an operation must be
  impossible, `revoke` it explicitly. `feedback.sql` and `weekly_surveys.sql`
  both carry that revoke and both say why at the line.
- **A revoke does not block `ON DELETE CASCADE`,** and this was measured against
  a real PostgreSQL 16 rather than reasoned about (see
  `docs/history/record-50-survey-management-surface.md`): a cascade runs as the
  referencing table's owner with row security not forced, so the caller's grants
  and RLS are not consulted for the rows it removes. Do not "fix" a working
  cascade by granting delete on the child tables -- that hands every member a
  direct delete on other people's rows.
- **A column revoke is a no-op while a table-level grant exists.** Effective
  column privileges are the UNION of the column ACL and the table ACL. Hiding a
  column means dropping the table-level grant and re-granting every other column
  individually; `parent_responses.sql` does this for `parent_token` and explains
  it. `calendar_token.sql` uses the naive form and is flagged in `CLAUDE.md` as
  probably not blocking anything.
- **Additive, or it is an outage.** Schema lands and is applied by hand while the
  code that uses it is still on a branch. Between those two events production
  runs the old code against the new schema. Dropping a column, a policy, or an
  RPC signature the deployed app still calls is not a risk, it is a certainty.
  Add the new thing, keep the old shape alive, and drop it in a later migration
  once nothing calls it.
- **Test against seeded PRE-migration data,** not only against an empty chain. A
  backfill run over an empty database is correct in every row and proves nothing.

**No apostrophes in SQL comments.** Postgres ignores them, but the Supabase
SQL editor's statement splitter does not: an odd number of `'` in `--`
comments made it cut `0008_event_hub_families_rls_test.sql` mid `$pre$` block
("unterminated dollar-quoted string", 2026-10-06). Write "the rules", not
"the rule's".

**No `$` directly before a quote inside a dollar-quoted body.** The same
splitter read the regex end anchor in `'...[0-9]{2,4}$'` as the start of a
dollar tag and cut `0010_event_hub_roster_names.sql` mid `$fn$` body (same
error, 2026-10-06). In a Postgres regex write `\Z` for end of string instead.

### 0048: member feedback corrections

`0048_frc_feedback.sql` follows 0047: withdrawn probation and meeting attendance corrections, immutable staff evidence, and protected session pauses across shared hours calculations. `0048_frc_feedback_rls_test.sql` is rollback-only; `tools/sql-harness/mutants-0048.mjs` must catch every listed permissive mutation. On the current chain the 0025 test recognizes the deliberate ordinary-NFC attendance change; when 0025 is tested alone its original negative control remains. The migration is additive and applied only by Migrate on push. Named service_role revokes remove inherited Supabase defaults; `tools/sql-harness/default-acl-0048.mjs` replays those grants in rollback transactions and requires the omitted-revoke mutation to fail. Do not re-paste earlier standing functions over it.

### Explicit function role sets (security recheck)

Every new or changed function must remove inherited EXECUTE grants from
`PUBLIC`, **`anon` by name**, `authenticated` and `service_role`, then grant
exactly its intended role set. Internal trigger/cron helpers have no API role
grant; checked app RPCs normally grant only `authenticated`; a capability API
must explicitly name any anon access. An omitted named revoke is not repaired
by revoking PUBLIC. Test the effective ACL for every API role, the allowed
path, and a permissive grant mutation. Do not change an existing capability
API to a different role set without its own review/test.

The security-recheck migration follows 0048, preserves the frozen member
policies while decisions remain open, closes legacy internal execution,
protects direct client attendance inserts, and rebuilds profile column grants
without the calendar secret. Adding a profile column now requires an explicit
column grant if clients need it. Its rollback-only RLS sibling and
`tools/sql-harness/mutants-security-recheck.mjs` prove these boundaries; the
0046 test isolates its inner guard from the new outer guard so its original
mutation proof remains meaningful. Edge Functions deploy separately from SQL.

### 0050: roster participation and account workflows

0050_roster_accounts.sql follows 0049, with its rollback-only test and mutants-0050.mjs. Automatic folding ships OFF. All new tables are closed to public, anon, authenticated and service_role; exposed RPCs grant exactly authenticated, with named revokes on every function. Existing account roles are snapshotted without a role backfill. The merge rule catalog includes each new member reference, retaining proof on original accounts. Active-only permission predicates accept folded members without changing role/approval checks or active-team list filters. Read decision 54 before enabling folding. Applied by migrate.yml on push, never by a separate manual live write in this job.

### 0051: FRC operations

Named parent actual service intervals/exports, competition venues with server-expiring event/member exemptions, and mentor-only newer/strong designations. All five new tables have RLS and closed named-role grants; nine checked app RPCs grant exactly authenticated and the internal helpers have no API grant. The complete account-merge catalog adds the three new member keys. `0051_frc_operations_rls_test.sql`, `mutants-0051.mjs` and `default-acl-0051.mjs` prove the boundaries and named-default replay. No real parent/member data or strength designations are seeded, and no historical hours are retagged. Apply only via migrate.yml on push. Before installation, new features show setup states; ordinary shop check-in and existing role assignments continue.

### 0052: internal helpers closed

Fifteen definer helpers that ask nothing about their caller lose EXECUTE for every browser role (they read member and parent emails by id and could open a probation or propose a removal on anyone), and `event_role_blocker` answers only staff or the member themselves. Changes no table and no page. Its test carries a census: a definer function a browser role can run that never asks who is calling fails the harness until it is closed or named with its reason. History: `docs/history/internal-helpers-closed-0036.md`.

### 0056: robot match files arrive by themselves

Needs 0028, 0038 and 0041 (it raises otherwise). `robot_match_sync` (one row: on/off, last check, last commit, last import) and `robot_match_sync_files` (one row per file the scheduled sync tried: imported, merged, already, or failed with its reason, plus typed names waiting on a choice), both read by approved members (`_driver_member_ok`) with no client write. `private.robot_match_sync_config` holds the Vercel URL and the shared secret; null keeps the 10-minute pg_cron job a no-op. `robot_match_auto_import`, `robot_match_auto_load_tests` and `robot_match_sync_finish` grant exactly `service_role` and run 0038/0041's own functions as a staff account (`_rm_sync_actor`, claims put back after); `robot_match_sync_set` and `robot_match_sync_check_now` grant exactly `authenticated` and check `_robot_match_writer`. A before-insert trigger logs one auto run only when a file carries `auto.result`. `0056_robot_match_auto_import_rls_test.sql` (26 checks) and `mutants-0056.mjs` (12 mutants). One-time setup after applying: `ROBOT_MATCH_SYNC_SECRET` in Vercel, then the `update private.robot_match_sync_config` in the file header. History: `docs/history/robot-match-auto-import-0042.md`.

### 0057: build season mirror

One closed row, `idea_build_mirror`, written by `idea_build_sync(p_secret, p_snapshot)` from ideabosco.com's Robot build on the certification mirror's own secret (`idea_cert_sync_key`, 0001), and read by `build_season_read()`, which strips every address and returns the caller's own work and lead areas by email. Needs 0001. Its test is rollback-only and swaps in a throwaway secret. Applied by migrate.yml on push. History: `docs/history/build-season-hub-0043.md`.

### 0059: security watch catch-up

One call to `security_watch_wrap_all()` so the role-gated functions 0055 to 0058 add are watched on a fresh database as well as live (where 0057 and 0058 ran before 0054). Wrappers only; no table, grant or policy. Needs 0054. Its test unwraps and rewraps inside its transaction as a positive control. History: `docs/history/probe-watch-0040.md`.

### 0060: match strategy

Needs 0022 (`scouting_private.caller_access`, `can_manage`) and 0028/0031 (`role_slots`, `role_requests.status`); it raises otherwise. Two tables, `match_strategy` (one plan per event and match key, a version for conflicts) and `match_strategy_plays` (the event's named plays), with RLS on, no policy and every table privilege revoked from public, anon, authenticated and service_role. Three definer functions grant exactly `authenticated`: `match_strategy_get` (anyone who can scout; parent-only accounts refused), `match_strategy_save` (staff, scouting managers, the event's scouting lead, or the drive coach for that match through `event_roles` or an assigned role board slot covering the qualification number; a stale version raises PT409) and `match_strategy_plays_save` (managers). The helpers `strategy_coach_ranges`, `strategy_can_edit` and `strategy_valid_plan` live in `scouting_private` with no API grant. The saver is stored inside the plan jsonb, so no member column and no merge catalog entry. Ends with `select public.security_watch_wrap_all();`. `0060_match_strategy_rls_test.sql` (28 checks, rollback-only) and `tools/sql-harness/mutants-0060.mjs` (13 mutants). Applied by migrate.yml on push. History: `docs/history/match-strategy-0046.md`.
