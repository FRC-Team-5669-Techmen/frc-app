---
title: "Team standing reads on a phone: one card per member, tabs without sideways scrolling"
date: 2026-12-06
branches: [lane/standing-mobile]
commits: []
migrations: []
subsystems: ["Member standing"]
---

Feedback from Mr. Pina on 2026-12-03, an iPhone at 325x577 on `/standing/team`: "Mobile formatting here is completely unacceptable". Measured before the fix on fixture mode as the admin: the Overview was the five-column desktop table squeezed into 293px, so names, badges and hours broke in the middle of words ("Dakot a Hale", "GOOD STAN DING", "MEETIN GS THIS MONTH"), member links were 20px tall, five of the nine tabs were hidden past a sideways scroller, and the first member started 547px down a 577px screen, under the Family links card. `tools/e2e/phone-audit.mjs` reported the page clean (overflow 0, zoom fields 0), because the table scrolled inside its own wrapper and nothing it counts sees a word broken across lines.

What changed (`src/StandingTeamPage.jsx`, `src/Standing.css`, no new component and no new token): under 640px each Overview row is a card, name and standing badge on the first line, then This week, Meetings and Safety labelled from `data-label`; the header row is visually hidden, not removed. The tabs become a three-column pad (9 of 9 visible, 44px). The Overview now comes before Family links at every width, so the member list is the first thing under the tabs. 640px and up keep the table exactly as it was.

Measured: `tools/e2e/features/standing-team-phone.mjs` (new, in `npm run test:features`), 95/95 at 375, 1152 and 1440, and at 325x577 and 320x568 inside the phone run: cards on the phone and a table on the laptop, 0 words broken across lines in 16 rows, every cell inside its row, first member above the fold and above Family links, every tab: no horizontal page scroll, controls 44px or taller, no visible text field under 16px. Against the pre-fix tree (restored from a copy, md5 checked) the same spec fails 13 checks. `phone-audit.mjs` at 325x577 and 375, admin and mentor: overflow 0, zoom fields 0, unnamed 0, before and after.

Not verified: a real iPhone or WebKit (Chromium with touch emulation only), the light theme on the phone (dark only in the screenshots), and tab contents other than Overview were checked for overflow, targets and field size but not redesigned.
