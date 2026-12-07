---
title: "Season readiness round 1: the season-day drill, Approve all counted once, check-in retries never read as a fault"
date: 2026-12-07
branches: [claude/project-thread-rw5ze0]
commits: []
migrations: ["0058_approve_all_counts_once.sql", "0058_approve_all_counts_once_rls_test.sql"]
subsystems: ["Check-in", "Scouting", "Testing"]
---

Ledger 0044, project thread "Battle-test every platform before kickoff". The
method and the research behind it are in `docs/testing/season-readiness.md`.

What changed:

- `tools/sql-harness/season-day.mjs`: a kept, re-runnable drill. 48 students
  (1.5x a build day) tap in at the bell with 20% double taps, ask to sign out
  at 5 PM with 25% double taps, two mentors press Approve all at the same
  moment, then three six-scout crews scout 24 matches with 30% of phones
  replaying their save. Every check counts both directions and the file ends
  with a positive control (a planted duplicate IN is counted).
- Migration 0058: `approve_all_signouts` counts a request only when this call
  decided it (`decided_by` is the caller and `decided_at` is this
  transaction's `now()`). Before it, the drill read 96 approvals for 48
  students; after, 48. No student was ever signed out twice (the member lock
  held); the number each mentor saw was wrong.
- `src/CheckinPage.jsx`: a 22023 from the check-in write (the server's
  "session already open") re-reads the status instead of showing SYSTEM FAULT.
  That answer means the member IS checked in: a second tab from a double tag
  tap, or a retry after Wi-Fi lost the first answer.
- `tools/e2e/checkin.mjs` step S1 proves it and has a control (a dropped
  connection still reads SYSTEM FAULT). Mutation: with the new branch removed,
  S1 fails at 375 and 1440 (49/53); restored from a copy, md5 identical, 53/53.

Measured (2026-12-07, this container): season-day 11/11; 0058 test 7/7;
latency p95 check-in 5.0 ms, sign-out request 3.2 ms, scouting save 6.0 ms
on the harness database (not the hosted project). test:checkin 53/53;
test:features all specs passed; the drill without 0058 fails 10/11.

Not verified: the hosted Supabase project under this load (the drill runs on
the disposable harness, not production), real phones, real venue Wi-Fi.
0058 reaches the database through migrate.yml on push.

Round 2 (same day): `tools/e2e/phone-audit.mjs` takes `--latency <ms>`, and a
sweep of every route as six personas at 400 ms found one defect: the login
page's email and sign-in code fields had no accessible name (placeholder
only). Both carry an `aria-label` now; the two em dashes in the login copy
became a colon and a period.
