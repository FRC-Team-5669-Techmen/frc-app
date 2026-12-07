---
title: "Match simulator finished: live scoring by phase, human player, fouls, drills, trends"
date: 2026-12-07
branches: [claude/lane-0039-sim]
commits: []
migrations: ["0055_match_sim_live.sql", "0055_match_sim_live_rls_test.sql"]
subsystems: ["Match simulator", "Robot match log", "Driver leaderboard", "Human player leaderboard", "Fixture mode", "Testing"]
---

Ledger 0039. Mr. Pina asked for "a full 2026 match simulator with phases" and "Simulated matches should include a human player. Full simulation, as good as possible." The tracker said Partial: the page (ledger 0017, part D3) ran the official clock and the HUB order, but nothing was counted until the match was over, as two typed FUEL totals and a TOWER. This lane was resumed from an earlier agent cut off by a usage limit; its migration, test, mutants and the scoring core were sound and kept. This session finished the page styles (the pad, trends and breakdown had no CSS), fixed a layout collision, added passes and drills, wrote the fixture port and the browser spec, and wrote this record.

## Research first

Sources read before building, and what each changed:

1. **2026 Game Manual** (firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf), read 2026-12-07. 6.5: "Assessment of FUEL scored in the HUB continues for 3 seconds after the HUB deactivates to account for FUEL processing time", and for up to 3 s after AUTO's 0:00. So a tap within 3 s of a deactivation still scores (`hubCounts`). 5.4, Table 5-3: "HUB deactivation warning. Starts 3 seconds before and continues until deactivation", lights pulsing in the alliance color: the OUR HUB panel pulses for the same 3 s. 6.1: "HUMAN PLAYERS can deliver FUEL to ROBOTS or score them in their HUB": two separate human player keys (scored, fed). 6.6, Table 6-6: MINOR FOUL 5 and MAJOR FOUL 15 points credited to the opponent.
2. **2026 REBUILT cheat sheet** (firstinspires.org/hubfs/web/volunteer/frc/2026-rebuilt-cheat-sheet.pdf): FUEL 1 point in an active HUB, 0 in an inactive one; AUTO TOWER LEVEL 1 15; TELEOP LEVEL 1, 2, 3 at 10, 20, 30; ENERGIZED 100 FUEL, SUPERCHARGED 360, TRAVERSAL 50 TOWER points; win 3 RP, tie 1. Every constant in `SCORE_RULES`.
3. **REBUILT Team Updates, combined** (firstfrc.blob.core.windows.net/frc2026/Manual/TeamUpdates/REBUILT_TeamUpdate-Combined.pdf): checked that the period table still reads AUTO 20, TRANSITION 10, four 25 s SHIFTS, END GAME 30.
4. **WPILib, 2026 Game Data** (docs.wpilib.org/.../2026-game-data.html): the FMS sends 'R' or 'B', the alliance that goes inactive first, about 3 s after AUTO; that alliance is active in SHIFTS 2 and 4. Same as `hubActive`.
5. **FIRST, 2026 scoreboard and live stream graphics** (firstinspires.org/community-blog/2026-scoreboard-and-live-stream-graphics): the field shows the time left in the current shift, progress through the six TELEOP shifts, and the alliance's FUEL against the RP threshold. The runner copies all three: the shift line, the phase bar and the RP bars.
6. **Team 5669's robot code**, `frc/robot/practice/MatchPhase.java` and `PracticeMatch` (FRC-Team-5669-Techmen/2026-5669-Official, read through `gh api`): the same timeline, "the auto WINNER's hub is inactive in shifts 1 and 3", and a practice scorecard split into auto, hub open, hub closed and passes. The sim now counts passes too, so a sim and a robot file read the same way.
7. **The Blue Alliance blog, "How To Train Your Driveteam"**: "Running simulated matches, stopping, starting on the line, are all fantastic ideas." Full, timed matches are the core drill.
8. **FIRST Chesapeake, "Improving driving performance"**: split each cycle into acquisition, travel and scoring, "time cycles or record practice sessions so you have objective data", and review it. That is the per-phase breakdown and the trend charts across saved sims.
9. **FTC Practice Timer** (ftc-docs.firstinspires.org, tech tip): the pro tool starts a practice match at Autonomous, the transition, TeleOp or Endgame, with audio cues. The sim now starts from the full match, TELEOP or END GAME (`START_FROM`), cues before the start skipped.
10. **Wikipedia, "Rebuilt (FIRST)"**: the OUTPOST holds the CORRAL and CHUTE; robots preload up to eight FUEL. Context only.

Elite teams (6328, 1678, 254, 2910) publish robot code and build threads, but no practice-match scoring tool of theirs was found; the team's own robot repo already encodes what 6328 and 1678 do in matches (passing volume, shift timing), and the sim follows it.

## What changed

- `src/matchSim.js` (pure): `SCORE_RULES`, `hubCounts`, `phaseKeyAt`, `hubCountdown`, `summarize` (with passes), `pointsFrom`, `rpProgress`, `rowPoints`, `simTrend`, `tallyColumns`, `START_FROM`. The only place a point is added; the page, the after-screen and the history all read it.
- `src/MatchSimPage.jsx`: the tap pad (FUEL takes two columns and two rows, the thumb's home key; it goes dashed and says "HUB INACTIVE · 0 pts" while a ball would not score), live points, HUB countdown, RP bars, AUTO climb and TOWER keys, laptop keys, Start from, the after-screen chart and table, trends and a by-driver table linking to `/drivers`. Points never duplicate the Driver Score: a sim is logged as drive time and `src/driverScore.js` is unchanged.
- `src/MatchSim.css`: all the new styles. The page class `ms-wrap` collided with My schedule's `.ms-wrap` (max-width 760px) and with layout.css's grid for the old page's children; the page is now `ms-sim` and lays out its own columns.
- `0055_match_sim_live.sql`: the live columns and `sim_save_match_live`, which calls 0028's save, then logs drive time once under the driver/staff/`robot.matches` rule.
- Fixture port `src/dev/fixture/features/simlive.js`; spec `tools/e2e/features/match-sim.mjs`.

## Measured

- `0055_match_sim_live_rls_test.sql` 14 PASS; harness 1302/1302 across 51 files; `mutants-0055.mjs` 7/7 caught.
- `tests/match-sim.test.js` 17 tests, every "does not score" paired with the same tap scoring elsewhere.
- `match-sim` feature spec 77/77 at 375, 1152 and 1440: a whole match with red inactive first scores 44 live, on the after-screen and in the row; SHIFT 1 FUEL wasted against SHIFT 2 FUEL scoring; one drive session; the robot match row carries the foul.

## Not verified

- Not applied to the live database; nothing queried there. 0055 must be applied before its columns are read, and until then the page saves through 0028.
- Not tried on a real phone at the field, or with the cue sounds audible; fullscreen is requested and silently skipped where refused.
- The 3 s field pause between AUTO and TELEOP is a modelling choice (ledger 0017), not a manual value.

## Deferred

- Alliance partners' scoring (the sim counts this robot and its human player only, so RP bars are this robot's share).
- Video review import of FUEL counts.
