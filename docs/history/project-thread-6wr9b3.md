---
title: "Scouting runs from the field, Plan it for me, desktop layouts for three student pages, folding stays off"
date: 2026-12-06
branches: [claude/project-thread-6wr9b3]
commits: []
migrations: []
subsystems: ["Scouting", "Landing page and nav", "Hours", "Member standing"]
---

Mr. Pina's open Techmen asks from the IDEA Development tracker ("he knows what to do as far as development goes. Get to it."): participation folding, desktop layouts, and scouting automation with smooth manual overrides. Solo mode, straight to main after the local gate. No migration.

## Participation folding

Before asking, the live standing data was read through the connector: weekly checks have been held by the 0044 mass-change hold since Nov 2 (24 of 38 active members under 2 h/week), and a held evaluation saves nothing, so turning 0050's folding on would fold nobody. He was shown that on a card and chose "Leave folding off". Recorded in decision 54. No setting was changed.

## Scouting automation with overrides

- `fieldMatch(schedule)` and `effectiveNow(stored, field)` in `src/scouting/shifts.js`. The field match is the first unscored qualification match once any score is posted (the last match when all are). The stored `scouting_now` value still runs everything until then, or when TBA is down or no event is linked.
- `ShiftNow.jsx` says where the number came from. A lead can go ahead of the field (+1, Set), never behind it (Set refuses a lower number, -1 only works when a lead is ahead), and "Follow the field" writes the field's match back. Writes still go through `scouting_now_set` via `writeVia`; no SQL change.
- `src/scouting/autoPlan.js` and the "Plan it for me" button at the top of the shift planner: TBA schedule from the first unscored match, scouts already chosen kept, otherwise the role board's assigned scouts, otherwise every eligible member minus the drive team (assigned or requested drive roles on `role_board`). It opens the existing preview; nothing saves until Save.
- The fixture's TBA stand-in goes dark with `localStorage['fx:tba-off'] = '1'`, so the browser spec covers both the fed and the unfed paths.

## Desktop layouts

The bounded-width work of Nov 3 was already in. What was left was dead space at 1152 and 1440:
- Home's YOU tile spans two rows, with Shop and Next up stacked beside it.
- My Hours splits into two columns (goal, corrections, categories, trend | recent sessions and seasons). The wrappers are `display: contents` below 1024px, so phones are unchanged.
- My standing flows its cards in two balanced CSS columns, with the header, summary, open items and shop gate spanning both.

## Measured

- `npm run build` passed.
- `npm test`: 1708/1708 after `npm run connector:build` regenerated the registry, which had a stale `called_from` for `role_board` because the planner now reads it.
- `ds:audit` ok; `discord:calendar:test` 19/19; `history:verify` OK; `test:checkin` 51/51.
- `test:features`: 9073/9073 at 375, 1152 and 1440 (scouting 410/410, desktop-layout 2792/2792).
- `tests/scouting-autoplan.test.js`: 18 tests. Three permissive mutants each turned tests red: drive-team exclusion removed, lead override disabled, plan start forced to match 1. The file was restored and its md5 checked.
- Layout audit for /dashboard, /my-hours and /standing: 27/27 at 375, 1152 and 1440, no horizontal overflow.

## Not verified

- Live production after deploy.
- Real iPhone and Android devices.
- A real TBA event mid-competition; the fixture's 2026cabl has 40 of 60 matches played.
- The live role board's contents feeding Plan it for me.
