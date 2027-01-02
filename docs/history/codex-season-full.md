---
title: "A full season on a phone"
date: 2027-01-02
branches: [codex/season-full]
commits: [cf49cd2, a7acb0c, 4e166e5, d72b1ca, 3d1d91e, 9658ff3, 48ac50c, 50790c6, 93ca347]
migrations: []
subsystems: ["Hours", "Standing", "Scouting", "Connector", "Scheduling", "Parent dashboard", "Fixture mode", "Tooling"]
---

## Faults, worst first

| What someone would see before the repair | Regression test | Commit |
|---|---|---|
| The leaderboard credited pending and voided checkouts to all 60 students. One student saw 208 build hours and 20 FLL hours instead of 176 and 16. The roster showed 252 instead of 216 and omitted staff corrections. | Capped April pages, plus a separate negative correction | 4e166e5, 9658ff3 |
| Staff saw only 1,000 of 1,080 pending logs and 500 of 720 missed checkout durations. Approve all could confirm fewer approvals than the database made. A lost response could say nothing changed. | Verify Hours, failed page two, capped and dropped receipts | 4e166e5, 3d1d91e |
| A staff emergency sheet crashed on a refused read. Families could be told no student was linked or get an empty medical form over a saved record. | Refused and offline sheet, picker and editor | d72b1ca, 3d1d91e |
| The connector lost 1,400 of 2,400 records for one pick board. It dropped 200 of 1,200 battery runs or driver sessions. The local connector also stopped at 1,000. | Capped connector selections and rating function | 4e166e5, 48ac50c |
| Jobs lost 200 tasks and their claims. Large lists could also lose a deadline, calendar event, RSVP or reminder. Undo could omit the last feedback reports. | Row 1,001, calendar feed, weekly count, push and feedback batches | 4e166e5, 3d1d91e, 9658ff3 |
| After a dropped read, students could see no jobs, competitions, matches or results. Profile and Standing printed a network exception. | Route state checks | d72b1ca, 3d1d91e |
| At double text the account menu ran off desktop. Parents had an unnamed selector and three fields that invited phone zoom. Some controls were too small, counts faint, spinners silent and focused fields partly covered. | Keyboard, accessibility tree, geometry and background samples | d72b1ca, 3d1d91e |
| During this repair, wrapping the header hid Search behind Home in desktop training. Letting the header grow restored access. | Guided tour, 243/243 checks at three widths | 93ca347 |
| The fixture denied volunteer letter progress even with 28 hours. | Standing card | 4e166e5 |

## Season and checks

From main `e3e4342`. All members and activity were synthetic. Run `node tools/e2e/season-data.mjs` for sizes and `node tools/e2e/season-full.mjs` for the capped browser run.

| Why this size | Result |
|---|---|
| 60 students, 30 parents with two students each, one mentor and one admin. Five weekdays for 24 weeks. One excused absence in 20 per student. | 120 meetings, 7,200 answers, 360 excuses, 6,840 check-ins, 13,680 paired ledger rows |
| Alternate two and three hours by student. Every eleventh offset goes to FLL. Mix pending and voided checkouts every tenth and seventeenth offset. | 1,082 excluded sessions. Planned durations plus verified logs gave 15,833 hours. All 60 matched My Hours, team categories, service letters and weekly calculations. The 8,280-row detail CSV agreed after excluding flagged rows. |
| One verified log per student per week, 18 weeks of additional pending logs and one notice per log. | 1,440 verified, 1,080 waiting, 2,520 notices |
| Ten jobs, claims, updates, pack runs and driver sessions per meeting, enough to cross 1,000. | 1,200 each. Twelve packs averaged 100 runs. Each driver had 200 minutes and scored 14. Each log totaled 12,000 minutes. |
| Three competitions with 80 qualifications, six robots, two scouts per robot, one message per robot. | Each retained 960 assignments, 960 observations, 480 messages and 1,920 fuel at a 333-row cap. |

My Hours, Team Hours, service letters and scouting pagination already passed. Standing counts eligible work under its own rules. All 60 matched PostgreSQL for attendance, current weekly standing, monthly meeting counts and volunteer letter progress. Each attended 114 counted meetings.

The query scan in `tests/season-reads.test.js` found 154 unpaged candidates on main, including lists small in this season. The final scan covered 189 reads across 54 tables or functions. It checks query structure and replays pagination with a sentinel. Browser, Edge and connector tests exercise actual callers separately. Singletons, exact counts and intentional previews stay bounded.

### Database timing

The local harness anchored dates to its Los Angeles day for clock-dependent functions and rolled back. Run `node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/season-full.mjs` for every line. Of 270 functions, 115 succeeded with three samples each. The other 155 timings measure one refusal or invalid call each.

| Successful call | Local median ms |
|---|---:|
| Member extras / standing / readiness | 4 / 5 / 33 |
| Team attendance / staff standing / mentor rotation | 148 / 149 / 151 |
| Standing evaluation / folding preview without prior weekly history | 7,930 / 7,131 |
| Same two backfills with proposed indexes in a separate rollback | 5,543 / 5,225 |

SQL proposal only. Both backfills remain slow. Measure again with populated weekly history before deploying.

```sql
create index sf_logs on public.logged_hours (member_id, date)
  where status = 'verified';
create index sf_mtg on public.events (public._la_date(starts_at))
  where kind = 'meeting' and official;
```

### One hand

`node tools/e2e/season-phone.mjs` covered 78 nondevelopment routes for student, lead, mentor, admin and parent, both themes, normal and doubled text. Counts from before the final header adjustment include redirects, repeated controls and disabled text. The header recheck covered 96 views. Contrast uses rendered backgrounds with text hidden.

| Width | Views | Named controls | Boxes below 44 px | Samples below 4.5 | Overflow at 200% |
|---|---:|---:|---:|---:|---:|
| 375 | 1,560 | 31,940 | 706 | 636 of 36,139 | 212 |
| 1440 | 1,560 | 31,824 | 1,120 | 229 of 76,194 | 0 |

No missing accessible names or normal-size overflow. No phone fields below 16 pixels. Desktop had 552. Remaining flags include inline links, disabled actions, handbook diagrams and wide job rows. Box checks can miss extended hit areas. One event signup field was partly covered at the first measurement. In 15 repeats, two showed the same 34-pixel overlap. All cleared within 250 ms without test scrolling (50790c6).

Each role visited every route in four states at normal phone size. Reads were held, list responses emptied, permission denied or fetch failed after sign-in. Structured objects stayed intact in the empty case. All 1,560 snapshots had text or a named status. Some routes redirect or have no page read. Run `node tools/e2e/season-summary.mjs artifacts/season/phone.jsonl /jobs student` after the sweep for route copy and accessible status messages.

| Screen | What a new student can do |
|---|---|
| Home, schedule, hours | Home shows unavailable status and Retry. Schedule says it will retry. Hours says reload. None invites a duplicate log. |
| Jobs and competitions | Loading is announced. Empty lists explain there are no postings. A failed read now says retry or reload. |
| Standing and emergency information | A lost connection prompts a reload. Staff and family data stay unavailable until confirmed. |
| Robot, handbook and simulator | Static content can still look normal when supporting data fails. Newcomers may miss that distinction. |

Ten representative tasks from a fresh student Home, including field focus and submit, excluding typing and scrolling. All completed by touch and keyboard using `season-taps.mjs` and its `--keys` option.

| Taps | Task |
|---:|---|
| 0 | Read check-in status |
| 1 | Pause hours, RSVP Going, open team schedule, find jobs, check certificates |
| 2 | Open My Hours |
| 3 | Open My Schedule |
| 4 | Request sign-out |
| 5 | Submit logged time |

A direct My Schedule link on Home would save the most taps per visit, two. No navigation change made.

## What was not checked

No live services, real records, physical keyboards, native screen readers or iOS zoom. Accessible names and touch field sizes are proxies. The simulated keyboard leaves 440 pixels. Contrast samples cover visible text, not every pixel or interaction. No usage analytics, exhaustive dialog walks, successful timings for invalid calls, production load, or simultaneous edits during pagination. The inventory cannot prove every dynamic query. The phone sweep uses standard fixtures separately from the large ledger.
