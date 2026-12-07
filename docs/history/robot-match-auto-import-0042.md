---
title: "Robot match files arrive in the app by themselves"
date: 2026-12-07
branches: [claude/lane-0042-import]
commits: []
migrations: ["0056_robot_match_auto_import.sql"]
subsystems: ["Robot match log", "Battery log", "Connector"]
---

Ledger 0042. Mr. Pina, 2026-12-07: every match the robot plays, practice and real, logged with its full telemetry and readable by Claude, with nobody pressing anything (open item "Match logs from the robot during real matches"). Until now a robot file reached the app only when a writer pressed Pull and Import on `/robot/matches`. An earlier agent on this lane was cut off by a usage limit after writing the migration, its test, the mutants and the sync module; this session reviewed and kept them, fixed what is below, and built the rest.

## Research (before building)

1. **Vercel cron, Hobby plan**: "Cron jobs can only run once per day" and a daily job "will trigger anywhere between 1:00 am and 1:59 am" (https://vercel.com/docs/cron-jobs/usage-and-pricing). A Vercel cron cannot be the heartbeat; it is kept as a daily backstop.
2. **Supabase scheduling**: pg_cron plus pg_net is the documented way to call a function on a schedule, the secret read from a table the API cannot see; Supabase notes pg_net writes the request headers to `net.http_request_queue` until it is sent (https://supabase.com/docs/guides/functions/schedule-functions, https://supabase.com/docs/guides/database/extensions/pg_net). This repo already runs that pattern (`private.discord_calendar_config`, `private.push_config`), so 0056 uses `private.robot_match_sync_config`, revoked from every API role.
3. **GitHub Actions schedules**: "In a public repository, scheduled workflows are automatically disabled when no repository activity has occurred in 60 days" (https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows). The robot repo goes quiet every off-season, so a scheduled Action in it would silently stop. A push-triggered Action is not affected, which is why the optional robot-repo workflow below is push-triggered.
4. **GitHub REST limits**: 60 requests an hour per address unauthenticated, 5,000 with a token (https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api). Best practice is webhooks over polling, and polling only as often as needed (https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api). The sync asks one question per run (the newest commit on `match-data/`), 6 an hour, and downloads only when it changed; `ROBOT_REPO_TOKEN` is optional because Vercel functions share addresses.
5. **WPILib data logs**: logs live in `/home/lvuser/logs` or `/u/logs` (USB), are pulled by SFTP, and should be downloaded and deleted regularly (https://docs.wpilib.org/en/2024/docs/software/telemetry/datalog-download.html). The robot already serves its `.wpilog` files on port 5807 and its match JSON through `Sync Match Data.bat`; the app keeps the JSON and the `.wpilog` name, not the log itself.
6. **AdvantageKit and AdvantageScope (Team 6328)**: AdvantageKit records everything for deterministic replay (https://docs.advantagekit.org/); AdvantageScope's log download lists the newest first and "skips any that are already found in the destination folder" (https://mechanical-advantage.github.io/AdvantageScope/getting-started/open-file). The same rule here: a file name is imported once, ever (0038's unique `file_name`), and a re-run changes nothing.
7. **An automated uploader in the wild**: MARSLib's log uploader pushes new logs to a separate GitHub repository only while disabled and never with an FMS attached (https://marslib.pages.dev/advanced/uploader/). Same shape as this team's robot: files reach GitHub between matches, and the app reads GitHub, so nothing ever talks to the robot during a match.

Conclusion: pg_cron every 10 minutes as the heartbeat (in the database we already run, no plan limit), the work in a Vercel function that imports the same `src/robotMatches.js` the page and the connector use (an Edge Function would be a second copy of the rules, deployed by hand), a daily Vercel cron as the backstop, and an optional push-triggered robot-repo Action for seconds instead of minutes.

## What changed

- **0056** (reviewed, kept): `robot_match_sync` and `robot_match_sync_files` (read by approved members, no client write), `private.robot_match_sync_config`, three service-role functions that run 0038/0041's own `robot_match_import` and `battery_import_load_tests` as a staff account with the claims put back, two writer functions (on/off, check now once a minute), the 10-minute pg_cron job, and a before-insert trigger that logs an auto run only when a file says how the auto went. Fixed this session: the trigger function was still executable by `service_role`, which `0049`'s census of trigger ACLs caught in the full harness run (25/26); revoked, with a check and a mutant.
- **`api/robot-match-sync.js`** (new): accepts the database's `x-sync-secret` or Vercel's `Bearer CRON_SECRET` (sha256, constant time; a secret under 24 characters is refused), builds the service-role client, adds the optional GitHub token to `api.github.com` calls only, scrubs every secret from anything it logs or answers. Six Vercel functions now, under the Hobby cap of twelve.
- **`api/_lib/robotMatchSync.js`** (reviewed, changed): files that failed before now go after new ones, so 40 unreadable files cannot block a good one; a GitHub non-200 on a file says so instead of "not valid JSON"; the missing-routine line no longer counts as a choice left for a person when the routine is added.
- **`src/robotMatches.js`**: `telemetrySections`, `telemetryText`, `autoResultOf`, `latestDataCommit`, `syncSummary` (kept from the earlier agent; group field names re-checked against `MatchTelemetry.java` and the robot repo's sample file this session).
- **Match page**: "Everything the robot recorded", every field grouped with units, unknown fields kept, a by-phase table. **Log page**: `src/RobotMatchAutoImport.jsx` status panel. Styles only in `src/RobotMatches.css`.
- **Connector**: `list_robot_matches` carries `auto_import`; `get_robot_match` carries `telemetry` and `auto_result`. The three service-role functions and the route are excluded with reasons; the registry regenerated.
- **Fixture**: `src/dev/fixture/features/robotmatchsync.js`; `tools/e2e/features/robot-match.mjs` gains the automatic import step.

## Measured

- SQL harness, everything: 1314/1314 checks across 51 test files, 55/55 frozen files; 0056 test 26/26. `mutants-0056.mjs`: 12/12 caught.
- `tests/robot-match-sync.test.js`: 21 tests. Feature E2E robot-match: 250/250 at 375, 1152 and 1440. Full gate numbers are in the commit report.

## Not verified

- Nothing ran against the live project: 0056 is not applied, the secret is not set, the pg_cron job has never fired, and no Vercel deployment answered a real pg_net request.
- The robot repo has no `match-data/matches/` folder yet (only `match-data/sample/`), so no real file has gone through the sync; it was proven on the sample and fixture files.
- Whether pg_cron and pg_net are enabled on the live project was not checked; the migration schedules only where `cron` exists.

## The optional robot-repo workflow (not pushed there)

`FRC-Team-5669-Techmen/2026-5669-Official`, `.github/workflows/notify-app.yml`, with the repository secret `ROBOT_MATCH_SYNC_SECRET` (same value as Vercel's):

```yaml
name: Tell the team app about new match data
on:
  push:
    branches: [main]
    paths: ['match-data/**']
  workflow_dispatch:
jobs:
  notify:
    runs-on: ubuntu-latest
    timeout-minutes: 2
    steps:
      - name: Ask the app to import now
        env:
          SYNC_URL: https://frc-app-liard.vercel.app/api/robot-match-sync
          SYNC_SECRET: ${{ secrets.ROBOT_MATCH_SYNC_SECRET }}
        run: |
          if [ -z "$SYNC_SECRET" ]; then echo "No secret set; the app still checks every 10 minutes."; exit 0; fi
          curl -fsS --max-time 60 -X POST -H "Content-Type: application/json" -H "x-sync-secret: $SYNC_SECRET" -d '{"force":true}' "$SYNC_URL"
```

## Deferred

- Decision 52 (match performance in the Driver Score) is unchanged.
- Auto runs are logged only when a file carries `auto.result`; the robot cannot judge its own auto, so schema 1 files log none. Adding a drive-coach "auto result" field to the robot's Match tab would fill it.
