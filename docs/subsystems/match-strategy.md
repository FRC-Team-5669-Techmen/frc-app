# Match strategy

Built by ledger 0046, migration 0060 (2026-12-07).

Mr. Pina's ask: a match strategy board that lets us plan like the best California teams (254, 1678, 971, 6328). He scans pictures and rarely reads, so the board is visual first, a few taps from anything, works on a phone, and leaves no dead space.

## The pieces

- **`/strategy/:eventId`**, our matches (`src/MatchStrategyPage.jsx`, styles `src/MatchStrategyPage.css`). Next up on top (predicted score, win gauge, Make plan, Drive team view), then every match of ours from The Blue Alliance in schedule order: predicted score (or the real W/L once played), win chance, a flag (Must win, Swing, Favored, Underdog), likely bonus ranking points, where a win and a loss leave us in the projected ranking, and whether a plan is saved. Reached from the event scouting page and the pick board (a Match strategy link on each), and from search (one entry in `src/featureGuide.js`, chooser in `src/navigation.js`).
- **`/strategy/:eventId/:matchKey`**, one match. Six team cards (our three in their drawing ink, their three with the top threat marked), each from the pick board row: points, fuel, tower, how often it works, defense rating. For our three: a play (from the event's named plays), an auto, and what the data suggests (`suggestRoles`). Then the field drawing, the note, and the save line.
- **`?view=drive`**, the drive team view: the match, our win chance, our three robots with their play in big type, the one opponent to watch, the drawing, the note. Nothing to tap but Back.
- **The plays editor** (managers, on the list page): 1 to 10 named plays with a hint each. The defaults are Scorer, Feeder, Defense and Shuttle (`DEFAULT_PLAYS` in `src/strategy/plan.js`).

## The numbers (`src/strategy/predict.js`, pure)

- A robot's expected points in a match = its pick board points (`src/scouting/board.js` `rankRows`, which is `pickRank.js` `teamValue`: TBA HUB points split by least squares toward the season prior, TOWER points per robot, adjusted by confirmed scouting) times its reliability. Nothing here re-derives strength; the pick board and this page read the same rows (`useStrategyData` loads them the same way, through the same extracted `feedResults` / `latestResults`).
- An alliance = the sum of its three. A robot with no row counts as the event average and is named "unscouted" on the card.
- Win chance = the normal curve of the predicted difference over sqrt(2) times one alliance's spread, kept within 2 and 98 percent. The spread is measured: the root mean square miss over the event's played qualification alliances (at least 12 percent of an average score), or 25 percent of the average before 8 alliances have played.
- Bonus RP: 2026 breakdowns carry only total RP, so bonus = total minus the win part (3, 1, 0). The chance is read from the played alliances that scored nearest our prediction. No threshold is typed.
- Must win: our projected average RP if we win and if we lose this match, every other unplayed match at its expected value. Must win when a win keeps us within the captain line (the pick board's alliance count, 8 by default) and a loss drops us below it. Otherwise Swing between 35 and 65 percent, else Favored or Underdog.

## The plan (`src/strategy/plan.js`, `src/strategy/FieldPad.jsx`)

- A plan is `{ roles: { team: playId }, autos: { team: text }, note, strokes: [{ r: team, k: 'path'|'arrow', ph: 'auto'|'teleop'|'end', p }] }`.
- **Strokes are compact vectors.** Points are fractions of the field, quantized to 1295 steps and written as 4 base-36 characters (2 for x, 2 for y), after Ramer-Douglas-Peucker simplification (tolerance 0.4 percent of the field). A stroke is at most 200 points; a plan at most 80 strokes and 64 KB. An arrow keeps only its two ends.
- **The field** is drawn from `src/strategy/field.js`: 2026 REBUILT dimensions from our robot code (hub centers, hub size, alliance zone depth, trench openings, towers, the bump band), as plain shapes, no FIRST art. Our wall is always on the left (REBUILT is rotationally symmetric), so a plan reads the same whatever color we are. On a phone held upright (700 px or narrower) the field turns to portrait, our wall at the bottom, so a finger gets the whole width; the stored points do not change.
- **Drawing** uses Pointer Events (touch, pen and mouse), maps through the SVG screen matrix, and sets `touch-action: none` only while Draw is on, so the page scrolls normally otherwise. Pick a robot, Path or Arrow, and a phase; Undo removes the last stroke; Clear asks first. Each of our robots has an ink and a dash pattern (solid, dashed, dotted) and every stroke shows its team number, so color is never the only signal. The phase buttons above the field show one phase at a time.

## Saving, offline and conflicts (`src/strategy/sync.js`)

- Every change is a draft in the scouting store (IndexedDB, per member and event, key `strategy:<match>`), saved at once, and a mark in `techmen:strategy-pending:<event>`. About a second after the last change it is sent with `match_strategy_save` through `src/writeVia.js`, naming the server version it was edited from.
- No signal: the draft waits ("Saved on this device, sends when back online"). Every waiting draft of the event is sent when the page opens and when the signal returns (`flushDrafts`).
- Someone else saved first: the server refuses (PT409) and the page shows "Someone else changed this plan" with Use theirs and Keep mine. Nothing is overwritten unseen.
- The last copy of the event's plans is kept in localStorage for a device with no signal, and the page asks again every 15 seconds while visible.
- Before 0060 is applied, predictions still show and the page says shared plans are not set up yet (`src/schemaMissing.js`); drafts stay on the device.

## Who (0060)

- **Read**: anyone who can scout (`scouting_private.caller_access`: an approved, active student or staff account). A parent-only account is refused, both by the page and by the function.
- **Edit a plan**: staff, a member with `scouting.manage`, the event's scouting lead (`scouting_private.can_manage`), and the drive coach for that match: an `event_roles` row `drive_coach` for the event (every match), or an assigned `drive_coach` request on a role board slot of the event whose match range holds the qualification number.
- **Edit the plays**: managers only.
- The tables `match_strategy` and `match_strategy_plays` have RLS on, no policy, and no table privilege for any role; only the three definer functions reach them. The plan is checked on the server by `scouting_private.strategy_valid_plan`, the same rules as `planProblem` (`tests/strategy-plan.test.js` reads the limits and messages from the SQL). The saver is kept inside the plan as `by` (with `at`), never in a member column, so account merge needs no new entry, as on the pick board.
- `0060_match_strategy_rls_test.sql` (28 checks) and `tools/sql-harness/mutants-0060.mjs` (13 mutants) prove it; the fixture port is `src/dev/fixture/features/matchstrategy.js` (seed: Riley is the fixture event's drive coach), driven by `tools/e2e/features/match-strategy.mjs`.

## What the best do

- **1678 (Citrus Circuits)**: its 2014 scouting white paper describes giving the drive team predicted scores and a short summary for each upcoming match; the match strategy itself was still drawn on paper. This board does both on one screen, shared. (Cited from the ledger brief; the paper itself was not re-read for this bundle.)
- **Team 695 Scoutify**: a Match Strategy screen with the predicted outcome of each upcoming match, used after day 1 to pick the must-win matches and which ranking points to chase. That is our list page and its flags. https://team-695-document.vercel.app/scouting
- **FeDS 201**: names its strategies before the event and picks one per match, rather than inventing them in the queue. That is the plays list. https://feds-handbook.vercel.app/Strategy/Tools&Setup
- **Statbotics EPA**: win probability from the predicted margin; EPA predicted the winner of 72.04 percent of matches from 2016 to 2022 against 70.13 percent for OPR. Our win chance is the same idea over the pick board's numbers. https://statbotics-git-api-fixes-avgupta456.vercel.app/blog/epa
- **EagleStrat (Team 114)**: an FRC strategy whiteboard with auto, teleop and endgame layers, color-coded robots and offline use. That is where the phase on each stroke comes from. https://apps.apple.com/si/app/eaglestrat/id6744465256
- **FIRST drive coach practices**: plan before queueing, give each robot a clear job, keep the message short. That is the drive team view. https://community.firstinspires.org/hubfs/web/program/frc/resources/drive-coach-practices.pdf
- **Before this**: our MatchBrief (`src/scouting/MatchBrief.jsx`) is a draft on one device and is not shared. The board replaces passing a phone around.

## Not built

- Live opponent tendencies by phase (where each robot scores from) on the field: the scouting records do not carry positions yet.
- Playoff alliance plans (playoff matches list and open, but carry no flag).
- Real-device validation on iPhone and Android, and in a real queue.

Before the first team rating, predicted scores, win odds, projection and flags are unavailable. A team with no rating still uses the event average once there is a sample.

Strategy and Drive team view show the ages of the feed, scouting snapshot and plans separately. Saving a single local edit does not advance the shared snapshot's age.

`useBoardSource` checks the shared event key and results every visible minute and on return. The weekend runner calculates the drive forecast separately from the pit model, including the event-average fallback and bounded win chance.
