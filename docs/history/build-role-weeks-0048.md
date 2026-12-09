---
title: "Build season: every role's live weeks from the FRC task board on /build (ledger 0048, migration 0062)"
date: 2026-12-07
branches: [claude/project-thread-bsa2tn]
commits: []
migrations: ["0062_build_role_weeks.sql", "0062_build_role_weeks_rls_test.sql"]
subsystems: ["Build season", "Robot", "Testing", "Documentation"]
---

Lane: every FRC role's workflow end to end across Techmen, Armory and the task system, for two robots on the four-plus-two plan.

What changed: idea-app 0547 gave every role (captains to social media, 15 areas, 58 items) a week-by-week plan that a lead posts to the FRC task board, and its mirror snapshot now carries that plan with each item's live state. Migration 0062 passes `roles` through `build_season_read` (the rest of the read is 0057's, byte for byte) and calls `security_watch_wrap_all()` when present, per 0054's rule. `/build` shows each role's items for the shown phase on its card: a done bar, a chip (not posted, open, doing, done, late) and the week, due date and task number; the static guide steps move behind a disclosure when live items exist.

Measured: sql harness 22/22 (0062 12, 0057 10); mutation, dropping `roles` from the read: 10 PASS 3 FAIL, restored by md5. `tests/build-season.test.js` and the fixture seed test 59/59. Features e2e `build` 52/52 at 375, 1152 and 1440.

Not verified here: the live read after Migrate applies 0062, and the page signed in on production (the Vercel host is blocked from this container; checked in Chrome after landing).
