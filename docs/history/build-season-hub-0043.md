---
title: "Build season: the robot build mirrored from ideabosco.com, /build, and every role's season by phase (ledger 0043, migration 0057)"
date: 2026-12-07
branches: [claude/project-thread-bsa2tn]
commits: []
migrations: ["0057_build_mirror.sql", "0057_build_mirror_rls_test.sql"]
subsystems: ["Build season", "Robot", "Testing", "Documentation"]
---

Mr. Pina, 2026-12-06: two robots functional four weeks after kickoff, two more weeks to integrate and test, every platform ready and connected before the game is released, and every role on the team covered.

What changed: migration 0057 (the one-row mirror, `idea_build_sync` on the certification mirror's secret, `build_season_read` with addresses stripped and the member's own work and lead areas by email); `/build` with the season clock, a donut per robot, the member's parts and lead areas, what is coming up, and every role's season by phase linked to the page where the work happens; a Robot hub tile, a nav title and a feature guide entry.

Decisions: the build is edited in one place (ideabosco.com) and read here, so the two apps never disagree; the Home tile the ledger allowed was left for the Robot hub tile, because Home is being edited by the parallel Techmen thread.

Measured: the 0057 test 10/10 in the SQL harness, 8/10 with the read widened (leads with addresses and every member's work), restored by md5; `tests/build-season.test.js` and the feature guide test 21/21; `build.mjs` 37/37 at 375, 1152 and 1440.

Not verified: the live project (0057 applies through the Migrate workflow), a real snapshot from the site (its sending end lands with idea-app migration 0536).
