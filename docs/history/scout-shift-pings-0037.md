---
title: "Scouts get a ping when their scouting shift is about to start and when it ends (0053)"
date: 2026-12-07
branches: [claude/lane-0037-pings]
commits: []
migrations: ["0053"]
subsystems: ["Scouting", "Push notifications"]
---

Ledger 0037. Mr. Pina's direction for scouting is "as automated as possible with smooth overrides", one scout per robot every match. The app already knew the match on the field (Nexus, then The Blue Alliance, then a lead's number) and Plan it for me already built the shifts, but nothing told a scout their shift was coming unless their page was open. Now each scout gets a push and an in-app notice before their shift starts and when it ends, counted in matches, sent from the database with nobody's browser open.

## What the research found

| Reference | What it does that matters here |
| --- | --- |
| The Blue Alliance webhooks, `upcoming_match` (thebluealliance.com/apidocs/webhooks) | "These notifications are after scores have been posted for match N - 2", and the first match of a day goes "~7m before the start of the match". The FRC standard for "your match is coming" is two matches ahead, in matches, not minutes. |
| Scoutradioz (Team 102), `webhook/src/webhook.ts` (github.com/FIRSTTeam102/scoutradioz) | The closest existing system: on TBA's match score for N, it pushes every scouter assigned to match N + 2 ("Match 14 will start soon", body "You're assigned to team 254 on the red alliance.", a Scout Match action), and skips the push across a schedule break. Per match, not per shift. |
| Nexus API v1.1.0 (frc.nexus/api/v1/docs) | Pushes the live event status to a registered webhook "when a match status is updated", with a `Nexus-Token` header; "Return a 200 status"; failing webhooks "will be automatically disabled"; "Build your application to handle repeated requests"; link back to frc.nexus. |
| Nexus volunteer queuing guide (guides.frc.nexus/guides/queuing) | Two matches queue at once by default (Now queuing and On deck); venues with a long walk may add one. Same two-match lead, from the field side. |
| 1678 Citrus Circuits 2016 Electronic Scouting System whitepaper (chiefdelphi.com upload) | Their viewer alerts a starred match "3, 2, 1, and 0 matches away"; the super scout advances the match automatically with a manual override. Match counts, automatic with an override. |
| Octoshift (Team 9084), per `docs/history/project-thread-6wr9b3-research.md` | Pings each scout when their shift starts, timed from Nexus. Not re-fetched this session. |
| Team 2708 scouting app (blog.ajay.app, "Competition Time") | Shows each scout's time on and time off on the start screen; no alert. The gap this ledger closes. |

## Decisions and why

- **Lead: 2 matches, a lead may set 1 to 4 per event.** TBA's notice and Nexus's two queued matches agree on two; at a normal cycle that is about 15 minutes, the walk from the pit to the stands. 1678's 3-2-1-0 is why the range goes to 4.
- **Per shift, not per match.** Scoutradioz pings every match. Our shifts are blocks (Plan it for me makes 6-match crew shifts), so a scout gets one "starting" ping and one "done" ping per shift instead of six. Matches closer than lead + 2 are one shift, so an end window and the next start window never land on the same match.
- **The server sends, on pg_cron every minute** (`scouting_shift_pings_run`), through the existing `_push_one` and `send-push` Edge Function. No new sender. Category `scout_shift`, listed in Notifications, on by default; quiet hours still apply.
- **The field match reaches the server two ways.** Any scout's open Now panel reports the match it sees (`scouting_field_seen`, forward only; a non-manager may jump at most 3 past the current match unless nobody reported for 15 minutes, so one student cannot fire everyone's pings early). And `api/nexus-webhook.js` takes Nexus's push and moves every event linked to that Blue Alliance key (`scouting_field_push`, service role only), which is what keeps it running with every phone in a pocket. It answers 200 to every authenticated push, as Nexus asks.
- **The override.** A scouting manager's report is taken as sent, forward or back, so a bad report is undone with "Move pings back to Qn" in the ping settings (also on the connector). Pings already sent are never sent again (keys in `schedule_reminders_sent`, plus send-push's own `notifications_sent` dedupe).
- **Two copies of the timing rule, on purpose**: the SQL (the pushes) and `src/scouting/shiftPings.js` (the in-app notice, which adds the station from the schedule; the database has no schedule). `tests/scouting-shift-pings.test.js` pins the constants and the words to the SQL text, and both tests run the same fixture.
- The previous lane's work was kept. Found and fixed on review: the Now panel never received the event key (the webhook could never find an event); a page-level `reported` ref blocked reports after a move back; a key not matching the SQL pattern made every report fail; "1 matches"; class names that collided with the Set match input; the webhook route and service-role function were missing from the connector exclusions.

## What was measured

- `0053_scout_shift_pings_rls_test.sql`: 25/25 on the SQL harness; whole harness 1313/1313 across 51 files; `tools/sql-harness/mutants-0053.mjs` 17/17 caught.
- `tests/scouting-shift-pings.test.js`: 21 tests (rule, words, webhook token, 200-on-failure).
- `tools/e2e/features/scouting.mjs`: mid-shift no notice; at lead 1 the notice at Q4 with the super-scout job, the shift and the seat; Got it hides it across a reload; a manager sets the lead, the seat, off and on. Scouting spec 452/452 at 375, 1152 and 1440.

- Gate on this tree: build green; `npm test` 129 files, 1745/1745 (one earlier run under a load average of 25 failed `tests/scouting-options-dom.test.js` on a timing wait; it passes 4/4 alone and in the next full run); `ds:audit` ok; Discord calendar 19/19; `history:verify` lossless; `test:checkin` 51/51; `test:features` 9208/9210, the 2 a read of the ping summary before React re-rendered (now waited for), then the scouting spec 452/452.

## Not verified

- No push was delivered to a real phone; `send-push` and pg_cron were not exercised (the harness stubs `pg_net` and `pg_cron`).
- The Nexus webhook was never called by Nexus; the payload reading is `fieldQueue` from `api/nexus.js` and follows the documented shape.
- Migration 0053 is not applied to the live project.

## Setup by hand

- Apply 0053 (needs 0024, 0030, 0043).
- Vercel env `NEXUS_WEBHOOK_TOKEN` (the token frc.nexus/api shows), plus the existing `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; register `https://frc-app-liard.vercel.app/api/nexus-webhook` at frc.nexus/api. Without it pings still follow any scout's open Now panel.

## Deferred

- A push per match (Scoutradioz style) for scouts who want it.
- Break detection across a lunch or end-of-day gap (Scoutradioz skips across one); here the field simply stops moving.
