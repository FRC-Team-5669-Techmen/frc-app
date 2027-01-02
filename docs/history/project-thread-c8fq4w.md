---
title: "Weak Wi-Fi at the tag no longer reads as a system fault"
date: 2026-12-31
branches: [claude/project-thread-c8fq4w]
commits: []
migrations: []
subsystems: ["Check-in", "PWA and login"]
---

Mr. Pina, 2026-12-31: "FRC app sign-ins are a complete mess ... It just tons of refusals." The largest cause, an unapproved sign-out leaving a session open that blocked the next day's scan, was fixed on 2026-12-19 (0066 to 0068), and the location check went off on 2026-12-17. This bundle removes what was left that could refuse a student without a reason:

- Any single failed read on either tag route ended in "System fault". Reads now go through `retryRead` (`src/readRetry.js`): two more tries when the connection dropped, none when the server refused. Writes are never repeated on their own.
- A dropped connection shows "No signal" and what to do. "System fault (code)" is kept for a real server error.
- `my_event_checkin_venues` was read on every arrival and any failure stopped the check-in, though only a competition link needs it. An ordinary shop check-in now goes through without it. A competition link still stops.
- The login screen told students to use an `@boscotech.edu` account. Theirs is `@boscotech.net`; it now names both.

`tools/e2e/checkin.mjs` takes `--widths`, so the two widths can run side by side on two ports.

Not changed, on purpose: how sign-out, approval, meetings and hours work. He wants the whole day planned for every person first. A migration that stopped hours at the ask was written and set aside before landing; no migration number was used.

Not verified: a real student phone on the shop Wi-Fi. The team is on break until 2027-01-05.
