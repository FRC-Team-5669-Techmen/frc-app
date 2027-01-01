# project-thread-c8fq4w-kickoff-day Check the codex/kickoff-day weekend fixes and land what holds

- Issued: 2027-01-01
- By: Claude project thread, for Mr. Pina (asked through the project's coordinator)
- Owns: src/SchedulePage.jsx, src/useGlance.js, src/HomePage.jsx (schedule tiles only), src/AccessGate.jsx, src/RostersPage.jsx, src/RosterPage.jsx, tools/e2e/kickoff*.mjs
- Migration permitted: no
- Status: landed 2027-01-01
- Branch: claude/project-thread-c8fq4w, pushed to main (solo mode)

## Result

docs/history/project-thread-c8fq4w-kickoff-day.md. Gate on the landed tree: ds:audit ok, discord:calendar:test 19 of 19, history:verify lossless, test:checkin 55 of 55, test:features 10,024 of 10,024 (10,015 in the full run; the 9 that read src/updates.js while this entry was being added to it pass when their two specs are rerun).

Still owed: deploy the Edge Functions `calendar-feed` and `cron-notify` by hand.
