---
title: "Match strategy board: predicted score and Must win per match, a shared drawn plan, a drive team view (0060)"
date: 2026-12-07
branches: [claude/lane-0046-strategy]
commits: []
migrations: ["0060_match_strategy.sql"]
subsystems: ["Scouting", "Match strategy"]
---

Ledger 0046. Mr. Pina asked for a match strategy board good enough to plan against 254, 1678, 971 and 6328, built for someone who scans pictures and rarely reads. Before this, the only plan was MatchBrief, a draft on one device that nobody else saw. The full description is `docs/subsystems/match-strategy.md`; this entry records the decisions and what was and was not measured.

What was built. `/strategy/:eventId` lists our matches from The Blue Alliance with a predicted score, a win gauge, a flag (Must win, Swing, Favored, Underdog), likely bonus RP, rank if we win or lose, and whether a plan exists, Next up on top. `/strategy/:eventId/:matchKey` shows six team cards from the pick board's rows and a shared plan: a named play and an auto per robot, a note, and paths and arrows drawn per robot and phase on a vector schematic of the REBUILT field. `?view=drive` is the big, simple drive team view. Migration 0060 adds `match_strategy` and `match_strategy_plays`, closed tables reached only through `match_strategy_get`, `match_strategy_save` and `match_strategy_plays_save`. Links from the event scouting page and the pick board; one search entry (`/strategy/:eventId`, chooser via Scouting, reusing an open event id from either family).

Decisions and why.
- No new strength math. The pick board's `rankRows` is the single source of a team's value; `predict.js` multiplies by reliability and sums. The pick board's own merging of live and saved results was moved into `board.js` (`feedResults`, `latestResults`) so the two pages cannot disagree about which results they read.
- Win chance is a normal curve over a measured spread (the RMS miss on played alliances), the Statbotics idea, with a 2 to 98 percent clamp. Bonus RP is read from the event's own played alliances near our predicted score, because 2026 breakdowns carry only total RP and typing a threshold would be a guess.
- Must win is decided by projecting the qualification ranking twice, once with the match won and once lost, against the pick board's captain count. It is a question about the captain line, not about win chance.
- Drawings are stored as fractions of the field in base 36, 4 characters a point, simplified first, always with our wall on the left. A REBUILT field is rotationally symmetric, so one frame serves both colors; on a phone the same points draw in portrait.
- Editors are the people who would actually change the plan in a queue: managers and the drive coach for that match (event role, or an assigned role board slot covering the match). Readers are everyone who can scout; parents are refused, as for every scouting surface.
- The saver is inside the plan jsonb (`by`, `at`), as on the pick board, so the account merge catalog needs no new entry.
- A conflict is PT409, not 40001: hosted PostgREST retries 40001 by itself.
- Writes are drafts first (IndexedDB) and are sent about a second after the last change with the version they were edited from; waiting drafts are flushed when the page opens and when the signal returns.

Measured.
- `node tools/sql-harness/run.mjs`: 0060's rollback-only test, 28 checks, every visibility and edit rule in both directions with positive controls (a mentor, a student, a drive coach by event role and by slot range, a parent-only account, a meeting event, a second competition). `mutants-0060.mjs`: 13 of 13 permissive mutants caught (among them any scout saving, a parent-only account reading, an asked rather than assigned coach counting, a coach of any event or any match, no version guard, no stroke cap, a drive coach editing the plays).
- Vitest: `tests/strategy-predict.test.js`, `tests/strategy-plan.test.js` (limits and messages read from the SQL), `tests/strategy-sync.test.js`, and the navigation test's new chooser cases.
- Fixture e2e `match-strategy` at 375, 1152 and 1440: the list against the TBA stand-in (9 matches, real W/L for the 6 played, a flag on each unplayed), a mentor drawing a stroke with the pointer and saving, a student reading it with 0 edit controls against the mentor's count, the drive coach saving version 2, a change made with no signal sent when the signal returns (version 3), the drive team view, a parent refused (0 matches against 9), and before 0060 the predictions with the not-set-up note (and its absence after).

Not verified. 0060 has not been applied to the live database; nothing here was written live. No real phone or tablet drew on the field; touch drawing is exercised by mouse events in a touch-emulated Chromium only. The fixture's TBA stand-in is synthetic, so whether the predictions are well calibrated at a real event is unknown until one is played. Light theme was not screenshotted (the CSS uses theme tokens only). The 1678 white paper is cited from the ledger brief and was not re-read.

Deferred. Opponent tendencies on the field (needs positions in scouting records), playoff alliance plans and flags, and a sync between a match plan and the role board's drive team assignments.
