---
title: "The standing hold emails once, not every morning"
date: 2027-01-01
branches: [claude/project-thread-c8fq4w]
commits: []
migrations: ["0072"]
subsystems: ["Member standing"]
---

The ask, through the project's coordinator: "Standing check held: 37 of 37 members at once" reached the admin inbox nearly every day. Find why every member trips it, and email once when a hold starts and again only if something changes. The 25 percent limit, standing, hours and attendance stay as they are.

**Why every member trips it.** A held run rolls back completely, so no week is ever recorded as judged (the live `member_standing` of the two members read shows no judged weeks) and each morning judges every finished week since November 2 again. One week under 2 hours trips a member. Nobody has checked in since December 18, so the first full week of winter break has every member at 0 hours. The December 20 run, before that week finished, already held 36 of 37, so the earlier weeks trip nearly everyone too. More weeks only add to it: the hold cannot clear by itself.

**Why daily.** 0044 spaced the alerts 20 hours apart, and the job runs every 24.

**The change.** `_standing_hold_state` remembers the hold in force and the numbers last sent. An email goes out when a hold starts, when the number held, the number judged or the limit changes, and once when a run goes through again. The migration seeds the memory from the newest alert, so applying it sends nothing. The email now says why a hold repeats and how to clear it. Applying it prints, as counts only, how many members each week since November 2 trips and whether the week was marked as a break.

**Left for Mr. Pina.** Clearing the hold needs a decision: moving the start date in Settings lets the check start fresh from there. Break weeks can only be marked 14 days ahead.

**Measured, 2027-01-01.** SQL harness 1,589 of 1,589 in 68 files; `mutants-0072.mjs` 9 of 9 caught.

**Not verified.** The live database: whether any November or December week is marked as a break is read by the migration's own notice when it applies.
