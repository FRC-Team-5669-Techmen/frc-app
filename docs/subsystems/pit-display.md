# Pit display

Built by ledger 0045 (no migration) for competition days: the screen on the TV in our pit, read from three meters by someone carrying a battery. Research and measurements: `docs/history/pit-display-0045.md`.

## What the best do (and what this display takes from each)

- **Nexus pit display** (https://guides.frc.nexus/guides/pit-display): the queuing match or the estimated queue time for the next one, how far ahead or behind schedule the field is, rankings, announcements and parts requests; in playoffs each alliance's next match. Taken: the countdown from Nexus's own estimated queue time, the pace line, announcements and parts requests.
- **Nexus API v1** (https://frc.nexus/api/v1/docs): the live event status carries `nowQueuing`, every match with `status` and `times` (`estimatedQueueTime`, `estimatedOnDeckTime`, `estimatedOnFieldTime`, `estimatedStartTime`, scheduled start), `announcements` and `partsRequests`. `api/nexus.js` now passes those on, bounded (`statusDetail`).
- **FeDS 201** (https://feds-handbook.vercel.app/Strategy/Tools&Setup): wanted scouting data on the pit monitor because the coach relayed it by hand. Taken: the six team cards read the pick board's confirmed scouting.
- **RoboEagles 4828 Insight**: an offline pit display with the next match and the upcoming ones. Taken: the last good copy stays up offline and says its age.
- **1678's 2014 scouting white paper**: per upcoming match, a predicted score and short offense and defense summaries per team. Taken: a predicted score per alliance, a win chance, and per robot expected points, the FUEL and TOWER split, breakdown rate and defense.
- **Statbotics EPA** (https://statbotics-git-api-fixes-avgupta456.vercel.app/blog/epa): match predictions from per-robot expected points sum the alliance and turn the margin into a win probability (EPA about 72 percent accurate 2016 to 2022). Taken: the same shape, with the spread measured on this event's own played matches.
- **The FMS pit display** (https://fms-manual.readthedocs.io/en/latest/pit-display/configuration/index.html): rankings in qualifications, the bracket in playoffs. Taken: top 8 with us marked, our rank always shown.
- **Event rule E301**: teams may not run Wi-Fi and a phone hotspot counts, so the pit screen lives on a weak venue connection. Taken: every panel says how old its data is, and offline the last copy stays.

## The page

- **`/pit`** opens the competition running today (a day of slack either side), else the next one, else the latest (`pickPitEvent`). **`/pit/:eventId`** is the display. Students and staff; a parent-only account is told it is for students and staff (the pick board's gate). Linked from the event scouting page ("Pit display for the TV") and in search (`/pit`, words tv, monitor, queue, countdown).
- **TV mode** (`?tv=1`, or the TV mode button; Escape or Exit TV leaves it): hides the top bar, the feedback button and the tour invitation (`html.pd-tv`), goes full screen, asks for a screen Wake Lock (the footer says whether it held), and reloads the page every 4 hours while online so a long event picks up a new version. The data polls by itself: the Blue Alliance feed every minute and Nexus every 20 seconds during the event (`useEventFeed`, `useFieldQueue`), scouting, batteries and the robot's last match every minute.
- **One screen at TV sizes.** At 900 px wide and 540 px tall or more the display is a grid the height of the window under the top bar (all of it in TV mode), every size tied to that height, so 1920x1080 and 1280x720 show everything with no scroll. Below that it stacks and scrolls like any page. Dark and light themes from `src/theme.css`; alliance red and blue are the field's meaning here and always sit beside the word RED or BLUE.
- **Panels**: our next match (number, alliance and station), the countdown (Nexus's estimated queue time; Now queuing, On deck, On the field from the queue; without Nexus "Queue in about", from matches away times 7 minutes less the 2 matches the queue holds), matches away and the match on the field (`liveField`), how far behind or ahead the field runs, the win chance and predicted score; six team cards (our three, theirs) with expected points a match, FUEL and TOWER, and tags (broke down, defense, climbs high, not scouted yet); the battery to use next (`nextBattery` over `batteryBoard`: Good and match-ready first), how many are ready and charging and which is in the robot; the robot's last match file (shots, lowest voltage, brownouts); our W-L-T and rank; our next four matches; the top 8; Nexus announcements and parts requests when there are any.

## Rules (all in `src/pit/model.js`, pure, `tests/pit-model.test.js`)

- **Predicted score**: the sum of each robot's expected points a match, the pick board's `value` (`board.rankRows`: The Blue Alliance results fitted per robot, pulled toward the 2026 season prior, adjusted by confirmed scouting only). One unknown robot counts as the average of the two known; with fewer than two known there is no prediction.
- **Win chance**: a normal margin, `Phi((ours - theirs) / sigma)`. `sigma` is the root mean square of (actual margin minus predicted margin) over this event's played qualification matches with both alliances rated, at least 8 of them; otherwise 30 percent of an average alliance score, never under 10.
- **Freshness**: every panel prints its age (just now, N min ago, N h ago). Offline, the battery, robot and queue panels show the last copy saved on this device (`localStorage` `techmen:pit:*`), the feed its own cached copy (`techmen:tba-feed:*`), and scouting the IndexedDB event cache; a banner says no connection. Online, a Nexus that stops answering shows nothing rather than an old queue.
- **Nothing is invented**: a number nobody measured is `--`, "No data" or "Not ranked yet", never 0.

## Proof

`tests/pit-model.test.js` (every rule, positive and negative), `tests/pit-nexus.test.js` (`statusDetail` and the route's new fields beside the old ones), `tools/e2e/features/pit-display.mjs` on fixture mode at 375, 1152 and 1440, plus 1920x1080 and 1280x720 in TV mode (no scroll, with a positive control), oracles from the fixture's Blue Alliance stand-in and the store. The fixture's Nexus stand-in (`localStorage['fx:nexus']`) now also answers match times 7 minutes apart with the field 6 minutes behind, one announcement and one parts request. `tools/e2e/layout.mjs` lists `.pd-wrap` as full width on purpose.

Future timestamps more than a minute ahead of the display clock report unknown age. A corrected replay under the same match key replaces the original for record and rank.

The pit uses the same result choice as the pick board for scores, record, rankings, field progress and predictions. Its feed age is the timestamp of the source that won. The display retains its existing margin model.
