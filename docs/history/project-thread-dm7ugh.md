---
title: "A scan the next day is never refused because of yesterday's open session (0066)"
date: 2026-12-19
branches: ["claude/project-thread-dm7ugh"]
commits: []
sql: ["supabase/migrations/0066_stale_session_rescan.sql", "supabase/migrations/0067_auto_close_check.sql", "supabase/migrations/0068_auto_close_installed.sql"]
subsystems: ["checkin"]
---

Mr. Pina, 2026-12-19: "Students can't use nfc sign in for volunteer hours", with a phone on `/checkin-volunteer` showing "Could not record your volunteer attendance (22023)" at 11:38 AM.

**Cause.** On 2026-12-18 eight students asked to sign out after the noon meeting and the requests were still waiting the next morning (read through the Techmen connector), so each build session was still open. `currentStatus` (src/attendanceState.js) calls an IN from an earlier Los Angeles day older than 12 hours stale, so the FLL tag offered a fresh check-in; the self attendance guard (0046) refused any student IN whose newest event is an IN, with 22023. The member was stuck on both tags. The 10 PM auto-close should have closed those sessions; whether its cron job runs on the live project was not checked (the container cannot reach the database).

**What changed.** The guard uses the app's rule. A stale IN is closed first by `_close_stale_session` (internal, closed to client roles): an OUT with method `auto_close` at the request time when a sign-out is waiting (request withdrawn with a reason, note and cleanup tick kept on the OUT), else that day's auto-close cutoff, else 12 hours after the IN, and a pending `session_reviews` row, so a mentor still decides whether it counts. The OUT is written under a transaction-local `app.stale_close` flag, the same pattern as 0014's `app.signout_switch`. A session open today or inside 12 hours still refuses a second IN. `/checkin-volunteer` re-reads on 22023 instead of showing a fault, as `/checkin` already did.

**Measured.** SQL harness: the 0066 test 9/9, with 0014 (23), 0046 (24) and 0049 (26) still passing; 0066 applies twice cleanly. Mutants: the old always-refuse rule fails 7 of 9; a never-refuse rule fails check 6 (the 0046 boundary). The migration file was restored byte-identical (md5) after each.

**Not verified.** The live database (applied by migrate.yml on push; confirmed only by its run), a real phone scan, and why the auto-close did not close the 2026-12-18 sessions.

**Follow-up: why the 10 PM auto-close never closed them (0067, 0068).** 0067 printed the live project's pg_cron state into the Migrate log: `auto_close_open_checkins` MISSING, 0 auto-close jobs, no cutoff row, 0 auto-closed sessions in 14 days, 20 members whose newest event was an IN over 12 hours old; every other cron job ran with 0 failures. So `sql/forgotten_checkout.sql` was only ever partly pasted (its tables exist, its function and schedule do not), and the feature never ran. 0068 installs it: it reads the Los Angeles date (the original used the UTC `current_date`), it is not limited to the last 24 hours, and it closes through 0066's `_close_stale_session`, so a waiting sign-out closes at the time it was asked. It ran once on apply and is scheduled at 08:00 UTC. SQL harness: 0068 test 8/8; a mutant that closes every newest IN fails checks 1 and 4; file restored byte-identical (md5).
