---
title: "Scouting, event feed and hours hardening: one match per spelling, consistent schedule order, honest filters"
date: 2026-12-02
branches: [main]
commits: []
migrations: []
subsystems: ["Scouting", "Hours"]
---

Code-only bundle, solo mode, no migration. A bug hunt over the scouting, match data, event feed and hours modules after the accessibility, security and speed pass in 690a8f3 (not redone here). Every fix has a test in `tests/scouting-hardening.test.js` that was red on the base tree (7 of 12 at first run, then 2 more for the hours bounds) beside a positive control that passes on both trees.

What changed:

- `matchIdentity` (provenance.js) now canonicalizes the short key, so "Q3", "3", "qm003" and the TBA key all name qm3 and "P3" names pm3. Before, a lead typing "Q3" in the planner's Unavailable box (placeholder "qm3, qm4") still got that scout assigned to qm3, and a row saved under a variant spelling split from its match in coverage, tallies and summaries. Prior-event (external) keys are untouched; playoff keys are unchanged.
- `covered()` (eventLink.js), which marks robots already scouted in the form's match picker, compared spellings with `canonicalMatchKey`, so an observation saved under TBA's full key (from an imported assignment) never counted, and it counted prior-event footage of the same match number. It now uses `matchIdentity` and skips external evidence.
- `useEventFeed` kept the previous event's feed on screen when the linked key changed and nothing was cached for the new one. It now clears to the new key's cache or nothing.
- `matchOrder` (schedule.js) compared times only when both matches had one, which is not a consistent order: one untimed match among timed ones could sort differently depending on input order. Timed matches now come first by time, untimed after by label.
- `filterTeamRows` treated a null or non-numeric filter as a limit and hid every team. Now it is no filter.
- `breakdownFromSessions`: the season lookup now accepts an open-ended season the way `resolveCurrentSeason` does (the column is NOT NULL today, so this is the one-rule alignment, not a live bug), and one unreadable logged-hours row no longer turns a season total into NaN.
- Log hours and its correction form accepted 0.1 hours while the input and message said 0.25; both now use `validLoggedHours` in hoursUtils.js, and the message lost its en dash.

Measured: full gate on the pushed tree (numbers in the commit report). Not verified: no live Supabase, no real event feed, no device. The server's own scouting dedupe still keys on the stored `match_key`; this change unifies the client's view only, and the form already canonicalizes new saves.
