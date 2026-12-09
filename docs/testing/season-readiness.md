# Season readiness: how the Techmen app is battle-tested before kickoff

Mr. Pina, 2026-12-06: "The FRC season is not a test. It is action... Now is
testing grounds." Every test here runs the way the team will really use the app:
many members at once, real journeys, phones on bad Wi-Fi, people who double-tap.

## How professionals test for a peak day, and what we took from each

| Source | Practice | What it became here |
| --- | --- | --- |
| [Shopify, BFCM readiness 2025](https://shopify.engineering/bfcm-readiness-2025) | Scripted real journeys at forecast peak, flash-sale bursts, injected network faults; each bottleneck "fixed and revalidated" before moving on | The 3:10 bell rush and the 5 PM sign-out rush, with double taps and replays |
| [Shopify, four steps to effective Game Day tests](https://shopify.engineering/four-steps-creating-effective-game-day-tests) | Rehearse failure on the critical journeys before the day | Lost answers, retried writes, two mentors on two phones |
| [Google DiRT (O'Reilly, Chaos Engineering ch. 5)](https://www.oreilly.com/library/view/chaos-engineering/9781492043850/ch05.html) | Planned disaster tests against real systems | The drill runs against real PostgreSQL with every migration, not a mock |
| [AWS, designing realistic test scenarios](https://docs.aws.amazon.com/solutions/latest/performance-testing/designing-realistic-test-scenarios.html) | Whole journeys, real user mix, think time, varied data, 1.5x to 2x peak | 48 students (1.5x a build day), random think time, a different note and team per member |
| [Chaos engineering (O'Reilly)](https://www.oreilly.com/content/chaos-engineering/) | State a steady state, then prove it holds under faults | Every scenario states what must be true afterwards and counts both directions |
| [FIRST, team organization](https://www.firstinspires.org/hubfs/web/program/frc/resources/team-org.pdf) | The roles a team runs on | The persona list below |
| [Team 254 handbook](https://media.team254.com/2018/08/8eb507a6-Team-254-Handbook.pdf) | Subteams, leads, mentors, accountability | Leads and mentors as their own personas |
| [FEDS handbook, scouting tools](https://feds-handbook.vercel.app/Strategy/Tools&Setup) | Scouting must survive no Wi-Fi at the venue | The offline replay in the scouting scenario |
| [FIRST, From the FTA Notepad](https://www.firstinspires.org/node/21246) | Venue Wi-Fi is crowded and unreliable | Replays sent while the first save is still in flight |
| [Onshape, agile FRC robot development](https://www.onshape.com/en/blog/first-robotics-agile-robot-development) | Design, release, manufacture in short cycles | The design and manufacturing personas (ideabosco.com side) |

## Personas (every role, every ability level)

Management (captain, project manager), strategy lead, design/CAD (veteran and
first-week), manufacturing (machinist, first-time shop user), electrical,
programming, scouting (lead scout, first-event scout), drive team (driver,
operator, coach, human player), pit crew, safety captain, business and
sponsorship, outreach, social media and photography, parents (driver, food
sign-up), mentors (approving on a phone), Mr. Pina (admin, on the connector).
Ability: a veteran who knows every shortcut, a new member on day one, a student
on a cracked phone with a weak signal, a student who double-taps everything.

## The instruments

- `node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/season-day.mjs`
  The season-day drill. Real PostgreSQL, a request pool sized like PostgREST,
  every request as the member. Bell rush (20% double taps), sign-out rush (25%
  double taps), two mentors pressing Approve all at once, 24 matches of
  six-scout crews where 30% of phones replay their save. Prints latency
  (p50/p95/max) per action. `SEASON_DAY_STUDENTS=80` raises the load.
- `npm run test:checkin` step S1: a check-in the server says is already open
  (a second tab, or a retry after Wi-Fi dropped the answer) shows the open
  session instead of SYSTEM FAULT.
- `npm run test:features`, `node tools/e2e/phone-audit.mjs`,
  `node tools/e2e/dialog-check.mjs`: every route and pop-up at phone and laptop.

## Found and fixed (round 1, 2026-12-07)

1. Two mentors pressing Approve all at the same moment each read "Approved 48"
   for the same 48 students (migration 0058).
2. A student whose check-in landed but whose answer was lost to Wi-Fi, or who
   tapped the tag twice into two tabs, saw SYSTEM FAULT while checked in
   (`src/CheckinPage.jsx`).

## Round 2, 2026-12-07: every page, every persona, slow answers

`node tools/e2e/phone-audit.mjs --personas student,mentor,admin,parent,pending,signedout --latency 400`
(new `--latency` flag: every fixture answer waits 400 ms, a phone at the far
end of the pit). 432 page views at 375 px: 0 console errors, 0 sideways scroll,
0 iOS zoom fields, 0 images without alt, 0 unnamed dialogs. One finding: the
login page's email and code fields had only a placeholder for a name, so a
screen reader read nothing. Both now carry a label; re-measured 0 unnamed.
