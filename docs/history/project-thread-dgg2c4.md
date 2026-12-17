---
title: "Week-ahead Discord post stays quiet over winter break"
date: 2026-12-16
branches: ["claude/project-thread-dgg2c4"]
commits: []
sql: []
subsystems: ["discord"]
---

Mr. Pina asked that nothing post to Discord automatically over winter break 2026 (the final meeting is Fri Dec 18; the team meets again Tue Jan 5, 2027, the first school day back).

- `QUIET_WEEKS` in `api/_lib/weekAhead.js` lists the Mondays of weeks whose Sunday post is skipped (Dec 21 and Dec 28, 2026). `api/discord-week-ahead.js` answers 200 with `posted: false` and the reason for those weeks, so the silence is deliberate and readable in the cron log. Every other week still posts, empty or not.
- `tests/week-ahead-quiet.test.js` checks both directions: the two break Sundays are quiet, and the Sundays of Dec 13 and Jan 3 are not.
- Schedule changes made through the connector the same evening: the Dec 18 final meeting (12:15 to 12:45, noon dismissal on a final exam day) and daily meetings Jan 5 to 8 (Tuesday and Friday mandatory in the notes). No team event existed between Dec 19 and Jan 4, so nothing was removed.

Gate on the pushed tree: build, `npm test` 1927/1927, ds:audit, discord:calendar:test 19/19, history:verify, test:checkin 53/53, test:features 2213/2216 with the 3 signout failures a closed browser page (all 163 signout checks pass on their own re-run).

Not verified: the live Vercel cron run on Dec 20. The hourly #calendar poster was not changed: it will list kickoff (Jan 9) and the January meetings in #calendar once each is within its 14-day horizon, without a ping; its 2-hour reminders fire only on the day.
