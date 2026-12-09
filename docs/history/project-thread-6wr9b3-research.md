---
title: "Scouting research pass: the field queue from Nexus, and crews that take 45-minute shifts with breaks"
date: 2026-12-06
branches: [claude/project-thread-6wr9b3]
commits: []
migrations: []
subsystems: ["Scouting"]
---

Mr. Pina asked whether proper research was being done on every front. It had not been for this morning's scouting automation (`docs/history/project-thread-6wr9b3.md`), so it was done afterwards and the work was measured against it. Two things were weaker than the best tools and were changed. No migration.

## What the research found

| Reference | What it does that matters here | Signal |
| --- | --- | --- |
| Nexus (frc.nexus) | The queue volunteers run at events: Queuing soon, Now queuing, On deck, On field; live API and webhooks | 140+ events by 2024 (Chief Delphi announcement) |
| Maneuver (Chief Delphi, 2025-26) | Offline-first strategy suite; TBA for the event, Nexus for pits and live data | 46 likes on its Chief Delphi announcement |
| Octoshift (Team 9084) | Pings each scout when their shift starts, timed from Nexus | Chief Delphi early access |
| RESOLUTE | Shifts covering all six stations for N matches, robot and station assigned at login | Called "an absolute game changer" by a lead scout |
| Scouting Schedule Generator (Chief Delphi) | Rotates a scout out after 4 matches in a row (soft) and never more than 8 (hard) | Chief Delphi |
| 1678 Citrus Circuits whitepaper (2019) | 45-minute shifts with required breaks; 3 scouts per robot; super scouts on the same break schedule | Elite team, whitepaper |
| "Your scouts hate scouting... 6 years later" (Chief Delphi) | Longer breaks took one team's scouted share from 12% to 97% | 170 likes |
| CyberapK FRC Scout (8020) | Smart Scheduler auto-assigns shifts with manual adjustments and notifications | App Store 5.0 (5 ratings) |
| Lovat (Highlander Robotics) | Shared scouter schedules, break scouting, weighted pick lists | App Store 5.0 (13 ratings) |
| 2638 Scout (Rebel Robotics) | Offline QR sync, TBA prematch data, backend assignments | App Store 4.6 (21 ratings) |
| Statbotics | EPA ratings and match predictions used across the community | Community standard |
| Tableau Research, dashboard reading order (2025) | Reading starts at the title and runs top-left to bottom-right; short text and big numbers are read first | 64 reading flows, 16 users |

## What changed

- **The current match reads the field queue.** The Blue Alliance only knows a match happened once its score posts, so a "now" read from scores runs a match behind. `api/nexus.js` and `useFieldQueue` read Nexus's on-field match; `liveField` takes the later of the two. The event strip and the Now panel agree. It needs `NEXUS_API_KEY` set in Vercel; without it nothing changes.
- **Plan it for me builds crews with breaks.** The planner balanced load across everyone, so every scout was spread across every shift and nobody got a real break. Crews of 6 (or 12 for pairs) now take 6-match shifts (about 45 minutes) lined up with the Now panel's blocks, then rest. Tested on 36 matches with 18 scouts: every robot is covered with 0 gaps, each scout scouts 12 matches in exactly 2 shifts, and the longest run is 6. The positive control is the same plan without crews, which puts scouts in more than 2 shifts.
- Desktop layouts were checked against the reading-order research: the big numbers and goal sit top-left, and the long lists sit in the right column. No change was needed.

## Measured

- `tests/scouting-autoplan.test.js`: 29 tests.
- Three permissive mutants were each caught: crews never restricting, the queue winning even when behind the scores, and pairs at 12 scouts. The files were restored and md5-checked.
- The scouting browser spec passed 283/283 at 375 and 1440. It covers the queue showing Q43 with the frc.nexus link and the event strip agreeing, plus a positive control that falls back to Q41 from scores.
- Gate: build passed; `npm test` 1720/1720; `ds:audit` ok; `discord:calendar:test` 19/19; `history:verify` OK; `test:checkin` 51/51; `test:features` 9088/9088 at 375, 1152 and 1440.

## Not verified

- A real Nexus response. The field names and the "On field" status come from the Nexus API docs and queuing guide, and no key exists in this container.
- Whether `NEXUS_API_KEY` is set in Vercel.
- Real phones, a live event, and the live role board.
