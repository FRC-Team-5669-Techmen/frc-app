---
title: "Kickoff weekend, January 9, 2027"
date: 2027-01-01
branches: [codex/kickoff-day]
commits: [b26db33, 32f9922, d089eeb, 7e89352, 62b7622]
migrations: []
subsystems: ["Scheduling", "Rosters", "Landing and navigation", "Standing", "Parent dashboard", "Push notifications", "Discord", "Build season", "Member application", "Roster and access", "Fixture mode"]
---

## Faults, worst first

Each row had a failing test. All fixes are on this branch.

| What a person saw and how to repeat it | Fix | Commit |
|---|---|---|
| On a UTC phone, enter 9 AM on Saturday. Schedule showed 1 AM in Los Angeles. Moving a series shifted every Saturday. | Read and write the shop's wall time, including repeats and overlap warnings. | 7e89352 |
| Lose the scheduled push sender's preferences read. It could notify an opted-out member. Lose a subscription read and a later retry was marked duplicate. Failed event or response reads looked successful. | Stop on read failures. Read subscriptions before reserving a send. | d089eeb |
| Cap the API at one row. January lost Kickoff after December's event, or the member disappeared from Going. | Page events and responses in stable order. | 7e89352 |
| Lose the event read. Home claimed no events and a closed shop. Schedule mixed a failure with an empty agenda or silently lost job deadlines. On roster failures members saw no events, unpublished rosters or zero members. Staff could mark attendance without a complete roster. | Identify unavailable data, retry schedule reads and withhold incomplete roster results. | 32f9922, 7e89352 |
| Give an event a midnight finish. Staff got another day to mark absences. Discord also listed a finished event on Monday or put Sunday's start time under Monday. | Exclude the end instant. Show the actual start date for carryovers. | 7e89352, d089eeb |
| On Friday evening Home advertised Saturday's opening as today's. After midnight an active shop looked closed. Finished events lingered. | Use LA dates and still-active windows on both dashboards and the agenda. | 32f9922, 7e89352 |
| Stay on Request sent during approval. The application never appeared. Drop a status read and a pending student got a fresh request form. | Check while visible, retry unknown status and reenter the normal approval gate. | b26db33, 62b7622 |
| Change Going on another phone. Home and Schedule kept old answers. A double tap sent twice, although only one row survived. Home allowed answers with RSVP turned off. A failed write could leave a warning on the next event. | Refresh on return and periodically, lock pending writes and disable closed controls. Tie the warning to its event. | 32f9922, 7e89352, 62b7622 |
| Drop an RSVP read during a personal calendar refresh. A successful feed omitted meetings. | Fail the refresh so a partial calendar cannot replace a complete one. | d089eeb |
| Keep Build open across midnight. Friday's guide still said kickoff was tomorrow. Fixture standing also stayed at two hours on the next Monday. | Refresh the LA date. Match the fixture's target to the existing Monday rule. | 32f9922 |

Only two files from the hours work changed. Both had new schedule faults. `src/HomePage.jsx` displays the event and handles responses. `src/useGlance.js` supplies both dashboards. No attendance, hours or eligibility rules changed.

## What agreed and what differed

Started at `9288356`. In Chromium on a UTC device, sampled Home or the gate hourly from Friday 6 PM through Sunday 11 PM Pacific. Seven roles at 375 and 1440 pixels made 756 observations. The original run had 120 mismatches. The repaired run had zero. No horizontal overflow appeared on those samples.

| Person | Need | Saw at both widths |
|---|---|---|
| New student | Know what happens next | Pending stayed gated, including a Schedule visit. |
| Returning student | Find the shop, jobs and standing | Kickoff, Jobs and the weekly card. This fixture student has an event creation grant. |
| Subteam lead | Plan work and see the team | Schedule editing, three roster entries, management and readiness. |
| Mentor | Review staffing | Staff tools and readiness, with no admin member roster link. |
| Admin | Manage membership and events | Member roster link as well as the staff tools. |
| Parent of two | Tell the students apart | Two student cards linked to different standing results, good and probation. |
| Parent and mentor | Keep staff access | Staff Home and readiness. The family-only layout does not apply. |

At 11 PM, midnight and 1 AM, the application and Team Hours season stayed Biocore 2027, beginning January 7 in the fixture. The weekly period stayed January 4. At LA midnight the build clock advanced to day 1 of 28 and the 15 guides switched phases. The weekly standing check uses the Monday date. The target changes from 2 to 10 on Monday, January 11. The date change alone triggers no grade decision or weekly judgment.

A 9 AM start moved to 10 AM on Home, Schedule, the generated phone feed and fresh Discord renders. The feed kept its UID. Deletion removed the event from refreshed lists. Discord marks cancellations. A sent weekly digest is a snapshot. Discord's reminder is two hours ahead. Push groups the next 24 hours. The personal feed includes builds and Going, while push can include Maybe and mandatory events. The year boundary covered two dates during a deliberately quiet Discord week.

Six concurrent contexts per batch simulated 60 arrivals over 283.2 seconds, with 120 to 330 ms fixture latency. Across 190 visits, 77 injected read failures produced warnings and 113 healthy visits returned data. Opening pages sent no event or response writes. The rapid tap sent one response after repair. Simulated guest login through approval and eight application steps produced one request, one application and student Home.

Run `node tools/e2e/kickoff-NAME.mjs` for each of `weekend`, `events`, `pages`, `crowd` and `join`. Weekend writes hourly observations to `artifacts/e2e/kickoff.json`. Delivery tests are in `tests/kickoff-delivery.test.js`.

## What was not checked

No live accounts, database, deployments, OAuth, email, webhooks, device push or calendar client caching. Fixture approval was simulated. Two browser tabs shared storage. The crowd used isolated stores and simulated time, so this does not measure server capacity, real network loss or simultaneous database commits. No production settings, SQL policies or scheduled job execution were verified. The existing sign-in and hours investigation was not repeated.
