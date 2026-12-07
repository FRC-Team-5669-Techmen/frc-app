# `tools/e2e/features/` -- the standing feature specs

`npm run test:features` runs every module here against fixture mode
(`src/dev/fixture/`): the real app, every real route and component, an
in-memory Supabase seeded with fictional people, no credential and no network.
It exists because every lane on 2026-10-01 checked its screens with a scratch
harness and then deleted it; each spec here is one of those checks, made
permanent.

```bash
npm run test:features                                   # every feature, 375, 1152 and 1440
node tools/e2e/features.mjs --only feedback,announce    # some features
node tools/e2e/features.mjs --port 5412 --verbose       # another port; every PASS line too
```

The runner (`tools/e2e/features.mjs`, documented at its top) boots or reuses a
fixture server for THIS checkout through `tools/e2e/lib.mjs`, and runs each
spec at 375x812 (touch, `isMobile`, an Android Chrome user agent), 1152x900 and
1440x900 -- each time in a fresh browser context in America/Los_Angeles with
Playwright's clock installed at Thursday 2026-10-01 4:00 PM PDT. Every
assertion prints `PASS` or `FAIL` with its measurement (FAIL always, PASS with
`--verbose`), each feature prints `<feature>: N/N passed (375, 1152, 1440)`, and
the run ends `features e2e: N/N passed (375, 1152, 1440)`, exiting non-zero on any
failure. Screenshots of every state land in `artifacts/e2e/features/` and every
result in `artifacts/e2e/features/results.json`. Features run sequentially;
each feature's three widths use independent browser contexts concurrently.
Use `--serial` to run the widths sequentially for diagnosis.

## What each spec holds

| spec | feature, lane, migration | the claims, each asserted both ways |
| --- | --- | --- |
| `certifications.mjs` | `/certifications`, lane a, 0001 | mig none: only the not-set-up line for all five personas (against the ready page); counts equal an active-and-unexpired count computed from the store, and differ from a count-every-row count exactly where a suspended / revoked / expired / lapsed row sits; "Your certifications" by sign-in email (a row under another email is not yours); parent sees only the linked student and no counts (0 against 6); staff see the sync line and the refused attempt; the page only ever selects |
| `feedback.mjs` | `/feedback` and the widget, lane c, 0002 | export bar first and naming the count; tabs and five filters against the store; detail; markdown in one part and in numbered parts past 50,000 characters; a real zip (CRC-checked here and by `unzip -t`); bulk Done and an Undo restoring status, reviewer and time exactly; every console checkbox ticks in gold; mig none: not-set-up line, legacy spellings, 0 bulk moves (against 6); non-admins get one sentence; nav badge and link; the widget sends with no type, keeps "what did you try", shows and sends the build stamp, and takes the insert ladder's rungs; no widget on the check-in paths |
| `announce.mjs` | `/announce`, lane e, 0003 | admin only (mentor and student: 0 composer, 0 reads, 0 function calls); mig none: the card and nothing else; `allowed_mentions` is `parse: []` and exactly the ticked ids as roles tick and untick; `@everyone` never renders as a literal ping; the role editor both ways, a new role stored `active` true by the column default; an empty role table; the fixture's own 404 reads not deployed; the function not deployed, still answering, needing setup, and ready (stubbed per page), Send off, off, off, on, and the confirm step never says it "answered" while it is still being asked; a send carries exactly the ticked ids |
| `permissions.mjs` | `/schedule` and `/roster`, lane f, 0004 | a holder gets "+ New event" and Edit/Delete on exactly their own non-mandatory events; a non-holder gets neither; staff unchanged; holder and staff forms differ as claimed; a holder creates an event; without 0004 the holder's page equals the non-holder's and staff's equals itself; roster grant/revoke writes both ways and unlocks / locks `/schedule`; 44px touch targets at 375, small at 1440 |
| `display-history.mjs` | `/display` and the Team Hours drill-down, lane d | staff names are 44px buttons with the gold focus ring opening a read-only history (exactly one button, Close); Escape and backdrop close it; non-staff: the same board with 0 buttons, 0 tabindex and no history read (0 of N against N of N); `/hours` drill-down with and without staff controls; a press 1.5px inside "+ Manual session"'s edge opens the adjust panel without closing the history; the panel survives Escape; a matrix cell opens one day; identical in both migration states |
| `my-hours.mjs` | `/my-hours`, lane b1 | on lane b1's isolated seed, lane b1's exact numbers (This Week 7h at the fixed clock included) AND the same numbers computed from the store with no app code; the 8 newest sessions with their markers; a positive control (verifying the pending logged row moves Outreach 1h to 3h); on the full merged seed, All Time = the category rows = the season cards; identical in both migration states |
| `dashboard-checkout.mjs` | the dashboard Check Out tile, lane b2 | checked in: status, since, a 44px button, no hint or error; one tap writes exactly one OUT and flips the tile; a stale two-day IN reads Not checked in (positive control); both migration states |
| `event-hub.mjs` | the event family hub, `/e/<token>`, `/trips/<id>`, `/trips/<id>/manage`, ledger 0003, 0005 | outside the shell (0 nav, 0 launcher, against 1 and 1 on `/trips`); Trips in the menu for a student and staff, not a parent-only account; a fresh family signs up start to finish (Days in form order with Friday's card first, "Saved h:mm" on a tap and in the store, the status line, Finish to lock-in, one tap per day to "All set"); two failed saves keep the typed value and land it; a driver's phone reaches the family in that car (1) and not one outside it (0); an open pickup spot reaches the pickup driver (1), not a driver without pickups or a family (0), and after acceptance only the accepting driver and staff; allergy names for staff, counts for families; the last seat raced from two tabs, one wins and the other reads "That car just filled"; the one-minor rule refuses the first student into an empty mentor car (a family car takes one), a rider leaving turns a two-rider mentor car red and emails mentors, and Left is refused without a reason and accepted with one; no Leave on a car that left (against one that has not), no Claim on a meal that started (against one that has not), nothing enabled once the event ends (against a live one); students read boards with 0 write controls and 0 phones (staff see them); lost link answers the same for a known and an unknown address; five readiness lines and Send invites confirming its count; 0005 off: not set up yet, and the family page cannot open; 44px at 375, no sideways scroll |
| `job-certs.mjs` | `/jobs`, `/certifications`, the retired addresses, ledger 0006, 0012 | 0012 applied: one IDEA badge per coded job and locks exactly where Sam lacks the code (oracle from the store); a missing, suspended and active-but-expired holding all lock, with the ideabosco link; the claim RPC refuses Sam 42501 with 0 claim rows; an unmapped job claims without the old skill; the student and mentor forms show 0 pickers, the admin's offers None plus every active catalog code and no retired one, saves SAFE-1 through `admin_set_task_cert` (a mentor's direct call is refused), and Sam can then claim it while Riley reads Full rather than a lock; 0012 not applied: the old badges, "Needs one of" and skill chips, 0 IDEA controls and the requirement read answered PGRST205; `/skills` `/certify` `/coverage` `/study` land on `/certifications` for a student and a mentor, 0 links to them against the `/certifications` links; the dashboard tile counts Sam's held codes; one verify link per holder row to `verify?serial=`; the earned-only-at-IDEA line in both mirror states; Export sync log for an admin only (0 for a mentor and a student), a 44px button, a zip of exactly README, JSON and CSV holding every store row; no export when the mirror does not exist |
| `family-link.mjs` | family link recovery, ledger 0016, 0023 | Send link queues one email per address and none again in the hour (0 against 1); a fixed typo saved, then Send link beside it reaches exactly that address; Reset links asks first and then turns off every live link; without 0023 it says so and queues 0; `/join`'s already-started screen keeps the masked address and adds the typo line, with a mentor mailto only when 0023 is on and the event has a contact (1 against 0 and 0); the family link lists the token student's coming trips only (from the store), sends the sign-up link once an hour, and shows no address and no hub token; without 0023 no trip card |
| `inbox.mjs` | the feedback inbox items, ledger 0016, 0014/0003/0024 | sent back shows on the dashboard with the note (1, and 0 for an older send-back), Ask again carries it, a waiting tile turns into it within the 20 s look; a stand-in recognizer replaying Android's events writes the spoken note once from one start, a blocked microphone says so; Announce on every schedule row for an admin (0 for a mentor and a student) opens `/announce` filled from the event with no role ticked; Replay tour opens the guide-built tour; an admin answers Sam's report (1 row, Seen), Sam reads it under Your reports, Riley sees only her own; without 0024 both say not set up |
| `robot-match.mjs` | `/robot/matches` and `/robot/matches/:id`, ledger 0028, 0038 | mig without 0038: not set up and 0 robot_match calls; every match newest first against the store; the robot shot count first and a counted cell only where someone counted (1 against 0); driver filter equals the store's rows; compare marks the best (balls in high, brownouts low); a trend card per driver and battery from the store; detail bars per phase and reason, the timeline, the unknown field kept; student 0 import panel and 0 edit form against 1 and 1 for a mentor; GitHub pull (stubbed) offers 2 new of 4, 1 unreadable, waits for a typed driver to be chosen, then +1 row and 1 merge (same id, source both), +2 battery runs and +2 drive sessions, and a second pull writes nothing; a dropped file is +1 and its typed driver, chosen once before, links with no choice; a pit note saves; `/roster?perm=robot.matches` focuses one card per database capability, one pick adds a holder and one tap removes them (store both ways), and the match log links an admin there (1) but not a mentor (0); parent 0 rows |
| `robot-calc.mjs` | `/robot/calc`, ledger 0041 | drivetrain top speed and slip current equal `src/calc/physics.js` for the robot's defaults; FOC moves top speed to 4.39 m/s (the robot repo's figure) and into the address; a 6.75:1 chip reaches the address, a reload shows the same speed and the plain address the default; Imperial shows ft/s; the slip warning with the limit above slip and not below (1 against 0); all 8 tools draw a chart or table; the CAN table has the 23 rows of `reference.js`; the Robot hub links here (1); 0 database calls moving between tools, against the hub's reads; 44px controls, no sideways scroll |
| `team-pulse.mjs` | `/display` layouts, feedback a51bdc10 | each of shop, teams and timeline lists every member once (rows equal the header total) with the same names, present cards equal the present count, parent-only accounts off the board against their profiles in the store, three layout links with one marked, an unknown layout falls back to shop |
| `robot-match.mjs` | `/robot/matches` and `/robot/matches/:id`, ledger 0028, 0038 | mig without 0038: not set up and 0 robot_match calls; every match newest first against the store; scorer count over robot count; driver filter equals the store's rows; compare marks the best (balls in high, brownouts low); a trend card per driver and battery from the store; detail bars per phase and reason, the timeline, the unknown field kept; student 0 import panel and 0 edit form against 1 and 1 for a mentor; GitHub pull (stubbed) offers 2 new of 4, 1 unreadable, waits for a typed driver to be chosen, then +1 row and 1 merge (same id, source both), +2 battery runs and +2 drive sessions, and a second pull writes nothing; a dropped file is +1; a pit note saves; parent 0 rows |
| `verify-hours.mjs` | `/verify-hours` Approve all, ledger 0028c, 0040 | a mentor gets one Approve all naming the pending count from the store, a student 0 (against 1); the confirm states the count and hours summed from the store; Cancel writes nothing (N stay pending); an entry rejected elsewhere before the confirm is not counted (N-1 approved, stamped by the mentor, the one named, the list re-read to 0); an injected failure reports "Nothing changed" with N still pending, then the same tap approves all N; without 0040 one PGRST202 then one direct UPDATE; 44px targets, no sideways scroll |
| `scouting-teams.mjs` | the scouting Teams tab table, 2026-10-29 | rows equal the store's teams (count and every number, default team order); a store team is a row with its name; 0 cards until a row is tapped, then exactly that team's card (agreeing with its row's FUEL), and 0 again on a second tap; 6 of 11 columns on the phone, 11 on the laptop, and the shown columns fit without sideways scroll; search to 1 row, to 0 with the message, back to all; with 40 synthetic teams added to the store, the FUEL header orders rows by a store-derived per-match median (positive control: not the team order), ascending keeps empty last, the sort survives a reload from localStorage; an observed 0 reads 0 against a never-observed `--`; driver mean and TRENCH ratio from the store; 44px rows, no page scroll; light theme open-row bar is `--gold-fill`; document height under 3 phone and 1.5 laptop screens with the core seed, both numbers reported for 44 teams |
| `pick-board.mjs` | `/scouting/:eventId/board`, ledger 0032, 0042 | a lead saves the key and pulls results (60 played quals with HUB points and three TOWER values in the store; the board's #1 in the top 5 by naive average alliance score); Must pick to the top and Avoid to the bottom with the automatic rank still shown, Reset back; a student sees the marks and 0 controls (against the lead's 4 or more); selection with us as captain 3: one tap records a pick and moves the clock, a lower captain picked dissolves that alliance and promotes the next seed, decline keeps the clock and removes the pick button, Undo removes it, we are on the clock with the best team named; a student's page shows the same alliances and no pick controls; Rate teams one tap per team saved in the scout's list; laptop fits the screen with three columns, phone three tabs with 44px rows; before 0042 the board ranks and says the shared part is not set up |
| `my-schedule.mjs` | `/my-schedule`, ledger 0033, 0043 | nothing assigned reads No stations yet (0 cards) against the cards after a mentor's assignments; one card per slot from the store (Pit crew + Scout, Pit and Stands), the backup marked Backup, the ride with driver, car and meeting place, Next is the ride; another student sees 0 of Sam's 3 items; one tab per competition day; the reminder card shows; before 0043 stations still show and rides say not set up; the role board links here; 44px day tabs, no sideways scroll |
| `event-link.mjs` | `/api/tba` stand-in, ledger 0035 | the scouting strip links Fixture Regional to 2026cabl by date with quals played and 6 of 6 robots needing a scout in qm41; the form opens on qm41's six robots in order with no Team number box; a tapped robot saves as that team in qm41; the strip then says 5 of 6 and only that robot reads has a scout; Not on the schedule flags 9999 (1) and not an event team (0); the scout station card links to scouting; 44px robots |

`tools/e2e/checkin.mjs` (`npm run test:checkin`) owns the `/checkin` and
`/checkin-volunteer` paths; nothing here drives them except to prove the
feedback widget is absent from them (as a checked-out member, writing nothing).

## Rules every spec follows

- **Both directions, with both counts.** An absence is asserted against a
  presence on the same fixture, and the measurement names both numbers.
- **Numbers that depend on the seeds come from the store.** Several lanes'
  seeds land on the same personas (Sam carries the core seed's history, lane
  b1's sessions and lane b2's open check-in), so a lane's hard-coded count is
  only checked where its own seed is isolated, and an oracle computed from
  `__fx.rows(...)` is checked everywhere.
- **The test owns its precondition.** Where the merged seed breaks a lane's
  fixture (the defects below), the spec repairs exactly that in the store,
  says so in a `precondition` line, and the defect is reported, not hidden.
  A precondition asserts the STATE it needs, never that the defect is still
  there: fixing the fixture must change its measurement and nothing it
  asserts. (Measured: a first version asserted "7 rows re-keyed" and "more
  than 0 rows removed", and went 330/336 the moment `a.js` and `d.js` were
  fixed the way this file asks.) Where a seed's subject can move, the spec
  finds it rather than assuming it -- lane d's member is the owner of the
  one OUT at `side-door`.
- **textContent, raw.** `t.text()` collapses whitespace; read raw
  `textContent` when whitespace is the claim (the announce payload JSON).
- **No `waitForTimeout` as a wait for the app.** `t.settle()` waits until the
  fixture call log has been quiet for 400 ms.

## Traps found writing these (each measured)

- **A fullPage screenshot drops touch emulation** (playwright-core 1.62.1,
  Chromium 141): before it `(pointer: coarse)` matches and
  `navigator.maxTouchPoints` is 1; after it, `(pointer: fine)` and 0 for the
  rest of that page, across reloads. The schedule's 44px touch buttons then
  measure 25px. `t.shot()` re-enables touch through a CDP session it KEEPS
  open (an Emulation override dies with the session that set it), and every
  phone tap-target check fails outright if it sees a fine pointer.
  `tools/e2e/checkin.mjs` restores it the same way after every fullPage shot
  and reports a `z-touch` result at 375 (coarse after every shot); `shoot.mjs`
  takes fullPage shots on the phone context and does not restore it.
- **React StrictMode runs every load effect twice in dev**, so a page reads
  each table twice; a "the page reads exactly X" claim is about which tables,
  not how many selects.
- **The core seed's generated sessions interleave with a feature's rows.** The
  core generator only avoids its own sessions, so when lane d seeded Riley,
  Riley's ordinary build sessions landed inside lane d's 12.5 h and
  auto-closed sessions and absorbed them (paired in time order, the later IN
  wins). A feature whose rows must pair as written seeds its own member.

## Fixture defects found writing these (owned by `src/dev/fixture/`)

1. FIXED (lane fin): `features/a.js` keyed the student personas' holder rows
   by fallback emails, so "Your certifications" read 0 held for Sam on the seed
   as shipped. It now uses the personas' sign-in emails;
   `certifications.mjs` checks 2 held on the seed as shipped, and
   `tests/fixture-fin.test.js` holds it.
2. OPEN: `features/c.js` declares no `alters` for 0002, so with 0002 "applied"
   the fixture still refuses a null `feedback.category` (23502) and the
   widget's type rung runs when it should not. Fix: add
   `alters: { feedback: { category: { nullable: true }, status: { values: STORED_STATUSES } } }`.
3. FIXED (lane fin): `features/d.js` seeded Riley's history at times the core
   seed's build generator also uses. It now seeds its own member (Emerson
   Vale, `D_IDS.member`), keeping the one OUT at `side-door`, so
   `display-history.mjs`'s precondition removes 0 core rows, and asserts it
   (reverting d.js onto Riley fails that one check: 4 core rows inside).
4. FIXED (lane fin): `features/e.js` declared no `discord-announce`
   stand-in, so the page read "answered but did not say it is ready". It now
   answers the gateway's 404 (not deployed), which `announce.mjs` checks.
5. FIXED (lane fin): `features/e.js` gave `discord_announce_roles` no column
   defaults, so a role added through the editor was stored with no `active`.
   It now declares the table's columns (`active` default true, `sort_order`
   default 0; `id` and `created_at` from the engine), which also makes the
   table strict. `created_by` (`auth.uid()` live) and `updated_at` (`now()`
   live) default to null: a feature column default is a constant in the
   contract. `announce.mjs` checks the stored `active`.

## Adding a spec

Write `tools/e2e/features/<name>.mjs` exporting `default { async run(t) }`,
add `<name>` to `FEATURES` in `tools/e2e/features.mjs`, and use the harness:
`t.open(route, { persona, mig, reset, ready })`, `t.as(state)`,
`t.check(label, ok, measurement)`, `t.eq(label, actual, expected)`,
`t.count/visibleCount/text/texts/rows/calls/e2e()`, `t.press(target)`,
`t.noHScroll()`, `t.tapTargets(selector, label)`, `t.shot(name)`,
`t.newPage({ stubs })`. Shared oracles live in `_util.mjs`.
