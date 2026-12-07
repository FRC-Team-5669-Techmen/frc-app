# Build season

`/build` (ledger 0043, migration 0057): the FRC build season inside the Techmen app.

- **The robot build runs on ideabosco.com** (Robot build, idea-app ledger 0887, migration 0536 there): part numbers from the robot's CAD in IDEA Armory, made and installed counts on robots A and B, who is making what, the season plan and the area leads. This app does not keep a second copy of any of it to edit.
- **The mirror.** After every write there, the site posts the whole picture to `idea_build_sync(p_secret, p_snapshot)`, which keeps one row in `idea_build_mirror`. It checks the same bcrypt hash in `idea_cert_sync_key` as `idea_cert_sync` (0001), so the three `TECHMEN_*` variables the site already holds send both; there is nothing new to set up.
- **The read.** `build_season_read()` answers any signed-in member with the season, robots, plan, leads by name and parts, strips every address, and returns the member's own work (`mine`) and lead areas (`my_areas`) matched by school email. The table itself is closed to every client role.
- **Every role's season.** `src/build/roles.js` holds what each of the 15 areas does before kickoff, in the four build weeks, in the two integration weeks and at competition, each linked to the page in this app or on ideabosco.com where that work happens. The page opens on the current phase and puts the member's own lead areas first. The area keys are the IDEA site's lead areas; change both together.
- **The season clock** in `src/build/season.js` is a deliberate copy of idea-app's `seasonClock`; `tests/build-season.test.js` holds it to the same cases as that repo's test.
- Before 0057 is applied the page says the link is not set up and still shows the role guide.

Tests: `0057_build_mirror_rls_test.sql` (10 checks, mutation-proved by widening the read), `tests/build-season.test.js`, `tools/e2e/features/build.mjs` (fixture `src/dev/fixture/features/build.js`).
