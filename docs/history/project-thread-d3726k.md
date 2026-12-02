---
title: "Phone and accessibility audit: iOS tap-zoom, real dialogs, named fields, hidden-tab polling, security headers"
date: 2026-12-02
branches: [main]
commits: []
migrations: []
subsystems: ["Design system", "Landing page and nav", "Hours", "Roster, access and capabilities", "Scouting", "Event family hub", "Fixture mode"]
---

A whole-app audit asked for by Mr. Pina's project ("deep audit: bugs, accessibility, performance, security (RLS and auth), phone UX, then fix"). Solo mode, straight to main after the local gate. No migration.

## What was measured first

- SQL harness (`node tools/sql-harness/run.mjs`) on the base tree: 1273/1273 checks across 49 test files. Every table created anywhere has row level security enabled (the hub and connector tables enable it inside a loop, which a static grep misses; read and confirmed). No RLS change was needed and none was made.
- Vitest on the base tree: 1671/1671.
- New `tools/e2e/phone-audit.mjs`: every route in `src/dev/fixture/routes.js`, student and admin, 375px with touch emulation, 142 page views. Before: 0px horizontal overflow, **127 text fields under 16px** (iOS Safari zooms the page on focus and stays zoomed), **59 fields with no accessible name** (most named only by a placeholder), 0 images without alt.
- Seven pop-up panels (job detail, application detail, log-hours correction, delete account, flag a session, Team Hours goal and session panels) had no `role="dialog"`, no Escape, no focus handling. `AttendanceHistory.jsx` and `FeedbackPage.jsx` already did it right.

## What changed

- `src/App.css`: one `@media (pointer: coarse)` block sets the small field classes to 16px on touch screens only; desktop density is unchanged. `.rb-form input` (Role board, add a slot) inherited its label's 11.5px uppercase mono font into the typed value on every screen; it now uses the body face at 1rem.
- `src/Dialog.jsx` (`useDialog`, `DialogPanel`): role, aria-modal, named by the panel's first heading, focus in on open (the first field on a mouse device, the panel on touch so the keyboard does not pop up), Tab trapped, Escape closes the TOP dialog only (a stack, so the Team Hours adjust panel over a member history closes alone, alongside the history's existing `covered` rule), focus back to the opener on close. `canClose` holds Escape while an account delete is in flight, and stays off on the two Team Hours adjust panels, which hold a half-typed manual session (`tools/e2e/features/display-history.mjs` requires Escape to keep both). Applied to the seven panels.
- 35 fields got an `aria-label` (Verify Hours correction fields, whose visible `<label>`s were not associated, searches, quiet hours, survey answers, standing and roster notes, Meet a team notes, trips, invites).
- `src/visiblePoll.js`: Home (30 s, the member's whole attendance history each time), the glance strip, Sign-outs, My schedule and the parent home now pause while hidden and re-read once on being shown. Home's own visibility listener was folded into it.
- `api/tba.js`: the public Blue Alliance feed refuses any query name other than event, detail, team, year, and any repeated name or detail value other than 1. Before, `?event=2026cabl&x=<anything>` was a fresh cold CDN key each time, up to 70 Blue Alliance page fetches per request, unauthenticated.
- `vercel.json`: nosniff, strict-origin-when-cross-origin, X-Frame-Options DENY with `frame-ancestors 'none'` (the connector consent card cannot be framed), HSTS. Nothing embeds the app (checked: no iframe of it in frc-app or idea-app).
- `src/safeHref.js`: staff-typed trip links (map, medication, school, FIRST registration, info links) render only http(s), mailto and tel. React 18 renders `javascript:` hrefs, and the family pages show these links to signed-out parents. Scouting and robot-match video links were already refused server-side unless HTTPS.
- The applications CSV is named by the Los Angeles date (`laDateKey`), not the UTC date.
- `src/updates.js`: a student-readable What's new entry.

## After

- Phone audit: 142 page views, 0px overflow, 0 zoom fields, 0 unnamed fields.
- `tools/e2e/dialog-check.mjs` (kept): the job detail opened from the keyboard is a named modal dialog, focus inside, still inside after 40 Tabs, Escape closes it and focus returns to its row; 7/7, with the no-dialog-before-open control.
- `tools/e2e/features/frc-operations.mjs` read its newest What's new date as a literal (2026-11-08), so any new entry failed it; it now reads the newest date from `src/updates.js`.
- New tests: `tests/visible-poll.test.js`, `tests/safe-href.test.js`, and two in `tests/tba-feed.test.js` (the cache-busting refusals, plus a positive control that the plain event query still reads and caches).

## Not verified

- A real iPhone. The zoom rule is the documented Safari behaviour and is measured here as computed font size under Chromium touch emulation.
- The headers on the live deployment; read them with `curl -I` after Vercel deploys.
- A screen reader pass; the dialog names and field names are measured from the DOM.

## Left alone on purpose

- Small reads such as "since 7 days ago" computed from the UTC date: a lookback window a few hours wide either way changes nothing shown.
- A Content-Security-Policy beyond `frame-ancestors`: the inline theme script and Supabase origins need a nonce or hash plan, its own job.

## Second pass, same day

- Live check after the deploy, read in a browser on the live site: every response carries `X-Frame-Options: DENY`, `frame-ancestors 'none'`, nosniff and the referrer policy; `/api/tba?team=5669&year=2026` answers 200 with 3 events, the same with `&x=1` answers 400; the connector's protected-resource metadata answers 200; `/rules` renders.
- `tools/e2e/scouting-decision-controls.mjs` had been broken since `src/scouting/model.js` gained `./superscout.js` (0030): the harness loads mutants as `data:` modules and rewrote only the `./provenance.js` import. It now points every relative import at its file; 10/10 mutants caught again.
- `tools/e2e/scouting-accessibility.mjs` with axe-core 4.11.1 (installed outside the app as its header says): 20/20 scouting screens with no automated violations.
- `tools/e2e/phone-audit.mjs` takes `AXE_CORE_PATH` and runs the WCAG 2.1 A/AA rules on every route. First run, 284 page views (375 and 1440, student and admin): 1,244 color-contrast nodes on 47 routes, 32 list, 5 scrollable-region-focusable, 4 aria-prohibited-attr. Almost all contrast failures were one token: `--muted` `#5A6068` on dark measured 3.1 on the ground and 2.66 on `--surface-2`; light `#6B717A` measured 4.08 on `--surface-2`. Raised to `#7F858E` (5.3 / 4.87 / 4.54 on the dark ground, plate and plate-2) and `#5F656E` (5.88 / 5.34 / 4.88 on light). Muted stays below steel (5.25 on plate-2). Before and after at 375: project file `frc-app-audit/muted-text-before-after-375.png`.
- The jobs list (`li role="button"` inside a `ul`) takes `role="none"` on the `ul`; the trip seat dots are `role="img"` so their label is read; the handbook diagrams and report tables that scroll sideways are focusable named regions.
- After: 44 contrast nodes on 16 views, 0 of the other three rules. What is left is deliberately dimmed voided rows, a few small `<i>`/`<small>` labels and fault-colored text, each its own design call.
- Trips setup (`TripsAdmin.jsx` Setup): a failed read of the trip, its days or its meals used to show empty days and meals, inviting staff to add them again, or "Loading." forever when the trip itself failed. It now keeps what is on screen and says it could not read the trip, with Try again.
- Third pass: the dark theme's bug chip on the feedback list (white on fault red, 3.9:1) takes ink text (4.9:1); the human-player live setup hint on its gold tint (4.05:1) uses steel. Left as near misses for a design call: fault-red log text on the announce page (4.29), the family page's info bar small text on tinted cards (4.37, 4.46), the light theme's sent pill (4.42).
