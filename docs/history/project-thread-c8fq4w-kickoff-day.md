---
title: "The codex/kickoff-day weekend fixes, checked: kept, with two changes before landing"
date: 2027-01-01
branches: [claude/project-thread-c8fq4w, codex/kickoff-day]
commits: []
migrations: []
subsystems: ["Scheduling", "Landing and navigation", "Roster, access and capabilities", "Push notifications"]
---

The ask, through the project's coordinator on 2027-01-01: check ChatGPT's Kickoff weekend fixes (`docs/history/codex-kickoff-day.md`, one commit on `9288356`) for faults and land what holds before January 9. Its record is left as written. This is the check.

**Kept.** The schedule editor reads and writes the shop's wall time whatever zone the phone is in (`isoToZoned` and `zonedToIso` from `src/eventHub.js`), repeats and series moves included, and refuses a time that does not exist in Los Angeles. A failed schedule read says so instead of "no events" and "closed". Events and answers are read in pages. A person waiting on "Request sent" is let in when approved, without a reload (`src/AccessGate.jsx` polls while visible). Roster pages say a read failed instead of showing nobody. An event that has ended leaves the agenda at its end instant.

**Changed before landing, two things.**

1. `useGlance` replaced the Home tiles with "Schedule unavailable" on ANY failed poll. It polls every 15 seconds on shop Wi-Fi that is known to drop, so the tiles would have blinked to an alert through a normal afternoon. A failed poll now keeps what was read last; only a load that has never answered says unavailable.
2. It disabled Home's Going and Maybe for any event with RSVP switched off, calling the open buttons a fault. RSVP is off by default, so that is most meetings, and Home has always taken those answers (the reminder push goes to them). Closing them removes something people use, which needs Mr. Pina's say. They stay open; the drill asserts it.

**The two server functions.** `calendar-feed` and `cron-notify` changed (a failed read stops the run instead of sending a partial calendar or pushing a member who opted out). Edge Functions deploy by hand in this repo, and this session has no Supabase credential, so the source is on `main` and the deployed copies are unchanged until someone deploys them. Nothing in the app depends on the new copies.

**Measured, 2027-01-01, on this tree.** Build green. `npm test` 1,965 of 1,965 in 151 files. Its five walks (`tools/e2e/kickoff-{weekend,events,pages,crowd,join}.mjs`) pass, the crowd at 60 people and 0 mismatches. `ds:audit` ok, `discord:calendar:test` 19 of 19, `history:verify` lossless, `test:checkin` 55 of 55, `test:features` 10,024 of 10,024 (see the ledger entry for the two specs rerun).

**Not verified.** Real phones, the live page, a real approval, a real push, the Discord post, calendar apps' caching.
