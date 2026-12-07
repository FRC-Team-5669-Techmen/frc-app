---
title: "Pit display for the TV in our pit (ledger 0045)"
date: 2026-12-07
branches: [claude/lane-0045-pit]
commits: []
migrations: []
subsystems: ["Pit display", "Scouting", "Landing page and nav", "Connector", "Fixture mode", "Testing", "Documentation"]
---

One lane session built `/pit/:eventId` and `/pit`, a full screen display for
the TV in our pit. No migration was taken; 0061 was left unused. Everything it
shows comes from reads that already exist: The Blue Alliance feed
(`useEventFeed`), the Nexus field queue (`useFieldQueue`), the pick board's
ratings over CONFIRMED scouting records (`scouting_pick_board_get`,
`boardInputs`, `rankRows`), the battery board, and the latest robot match file.

What changed:

- `src/pit/model.js` (pure, `tests/pit-model.test.js`): our schedule, the next
  match, record, rank, a countdown with phases (on field, queuing, on deck,
  queue time from Nexus, or an estimate at 7 minutes a match), schedule pace,
  freshness levels, the next battery to grab, team cards, and the prediction:
  each alliance's predicted score is the sum of its robots' average scored
  points (an unknown robot takes the mean of the known ones, at least 2 known),
  and the win chance is a normal CDF of the margin over a spread measured from
  this event's own residuals (floor 10 points; fallback 0.3 of the average
  score when fewer than 8 matches are played).
- `src/PitDisplayPage.jsx` and `src/PitDisplay.css`: the hero (our next match,
  alliance and station as words beside the color, countdown, ahead or behind),
  partner and opponent cards, predicted score and win chance, battery strip,
  last robot match, record and rank, upcoming matches, the top 8, Nexus news,
  a freshness tag on every panel, and the last good copy kept in localStorage
  for offline. TV mode (`?tv=1` or the button) hides the app chrome, asks for a
  Wake Lock, goes full screen, reloads every 4 hours and leaves on Escape. A
  parent-only account is refused like the pick board.
- `api/nexus.js`: an additive `statusDetail` (per match times, announcements,
  parts requests, bounded, numeric times only, `tests/pit-nexus.test.js`);
  `src/scouting/eventLink.js` passes them on. Both files sit outside the
  pit display's own paths; the change only adds fields.
- Route entries in `src/App.jsx` and the fixture routes, a guide entry, nav
  search words, a link from the scouting event page, the fixture Nexus
  stand-in with times and news, `.pd-wrap` in the e2e layout lists, and the
  regenerated connector registry (a new caller of an existing RPC).

Research ("What the best do" in `docs/subsystems/pit-display.md`):

- Nexus pit display guide: https://guides.frc.nexus/guides/pit-display
- Nexus API: https://frc.nexus/api/v1/docs
- FeDS 201 strategy tools: https://feds-handbook.vercel.app/Strategy/Tools&Setup
- Statbotics EPA (about 72 percent of matches called right): https://statbotics-git-api-fixes-avgupta456.vercel.app/blog/epa
- FMS pit display: https://fms-manual.readthedocs.io/en/latest/pit-display/configuration/index.html

Decisions: confirmed scouting data only, so an unconfirmed record never moves
a prediction; the kept Nexus queue is shown only while the browser is offline,
so a turned-off Nexus never leaves an old queue on screen; odds print as "<1%"
or ">99%" rather than 0 or 100; alliance color is never the only signal.

Measured: the pit-display feature spec at 375, 1152 and 1440 plus TV mode at
1920x1080 and 1280x720 (dark) and 1920x1080 (light), with a positive control
that stretches the wrap and must fail the one-screen check. The gate numbers
are in the session's report.

Not verified: the real Nexus field names for announcements and parts requests
(parsed defensively); Wake Lock on real TV hardware (headless reports "Screen
may sleep"); live Supabase; a playoff alliance view.

Deferred: playoff alliance and bracket view; a per-robot EPA from Statbotics.
