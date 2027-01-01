---
title: "Competition weekend rehearsal"
date: 2027-01-01
branches: [codex/comp-weekend]
commits: [12ed054, 2afdd75, a6ab0e3, fd6ac69]
migrations: []
subsystems: ["Event scouting", "Pit display", "Match strategy", "Event rosters", "Scheduling", "Battery log", "Event family hub"]
---

## Faults, highest impact first

| What someone would see | Repair |
|---|---|
| A lost ride read erased the driver's name. A lost station read could imply the student was free. Failed calendar reads said no upcoming events or no competition. | 2afdd75 keeps the same event's last good information, marks partial reads, suppresses misleading next steps and offers retry. |
| The pit showed 1-0-0 after a slow feed replaced 2-1-0. Even a fresh device ignored a manager's 15 posted scores when the public feed had eight. | 2afdd75 keeps older replies out of the cache. a6ab0e3 shares the saved source with the pit, scouts and strategy. |
| Republish two matches twice, including one with only a red score. Scouting counted four played, and rankings counted the replay twice. An hour-late correction could lose to the saved pull. A substitute appeared covered by a scout who watched the original team. | 12ed054 counts each key once, checks both scores and current teams, and compares timestamps on equal completion. a6ab0e3 also takes the final copy from repeated source page rows. |
| One absent tower result halved a measured ten-point average. A team with only total scores lost its entire sample when another alliance had breakdowns. An unrated team appeared 100% likely to remain available. | 12ed054 separates missing climbs, counts measured attempts and uses a score fit where needed. a6ab0e3 keeps blank source cells and unmodeled odds unknown. |
| Without any evidence, the drive screen predicted 0-0 with a win chance and flag. A slow phone clock called future data fresh. | 12ed054 withholds unsupported predictions and reports clock discrepancies. |
| A cached board could say Live through a failed read. Feed, plan, battery, ride and schedule ages were absent or ambiguous. | 2afdd75 dates each source separately, including Drive team view. a6ab0e3 also dates a board save. |

The scouting approval test could read the old count immediately after the row changed. fd6ac69 reproduces a 40 ms delay and waits for both the stored approval and its visible count. The product behavior passed.

## Two minutes between matches

Native stopwatch on a 375 px Chromium touch viewport. These are single automated runs starting on the named screen with controls loaded. They exclude thinking, typing, travel and watching the robot.

| Person and task | Taps | Seconds | What still takes judgment |
|---|---:|---:|---|
| Scout, New observation to robot, +5 auto FUEL, save offline | 4 | 0.42 | Confirm the field number if a replay interrupts the queue. Blank means unseen. Local save still needs delivery. |
| Drive coach, strategy list to next lineup | 1 | 0.16 | Confirm the latest shared plan and whether partners can still run it. |
| Pit lead, ready pack to history | 1 | 0.14 | Verify the physical label, charger and voltage. A charge state alone cannot do that. |

## Agreement and remaining differences

Run `node tools/e2e/comp-weekend.mjs`. Friday evening through Sunday, March 19 to 21, 2027, Pacific time. Eight fixture views at opening and after every one of 80 qualifications. All comparisons passed. The 40 fictional entries included the app's home number. Thirty student identities contributed 479 observations. One robot missed a match, a scout left, a substitute took later assignments, and two scouts disputed a breakdown. No invented observation filled either gap.

The scout strip, TV, match list, pick board, batteries, team calendar, personal schedule and carpool used the same generated snapshots. Checks included an 18-minute delay, a repeated schedule, Q17 replay, corrected Q1, rotating packs, changed driver and both days' stations. Our 12 results ended 9-3-0. The TV's rank, robot files, shots and next six teams matched the independent tally.

The runner checks 3,240 board rows. A separate coordinate-descent fit uses raw alliance HUB totals, a two-sample pull toward average robot fuel, measured tower levels and the agreed breakdown fraction with its reliability adjustment. It compares displayed value, climb, breakdown count, order and automatic rank. All 40 detail cards were checked on Friday and after each day, including missing season and defense fields. Another calculation replayed 300 noisy draws for one pick before ours. All 38 visible availability percentages matched. Declining excludes a team from picks but still permits promotion to captain.

**The two forecasts use different models.** In 73 post-match snapshots with another home match, the pit withheld four predictions with too few known partners. Of 69 comparisons with two forecasts, 52 displayed different win percentages. The TV estimates margin error, filling one missing robot from its partners. Strategy uses event-average replacements, alliance error and a 2% to 98% range. Both matched independent calculations, including numerical integration of win probabilities. Neither is an official score.

Ten rounds included added latency. Separate checks stopped both external feeds, supplied an older copy, offset a device by two hours and dropped ride, station and calendar reads. A waiting observation survived unloading the page and reopening the same browser profile, then synced once.

## Not checked

The runner remounts pages at each checkpoint. It uses generated records for 30 students in eight browser contexts. Simultaneous use by 30 phones remains untested. No live data, external venue services, physical radios, actual battery hardware, permanently destroyed device storage or real push delivery. Feed times date retrieval. A provider can return stale content with a new timestamp. No season priors, manager ranking adjustments, full playoff bracket or distribution of human task times was measured. No external access was needed or refused for this job.
