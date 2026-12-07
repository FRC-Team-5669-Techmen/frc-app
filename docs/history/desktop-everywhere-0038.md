---
title: "Every page uses the wide screen: a measured width share for every route, and the narrow pages fixed"
date: 2026-12-07
branches: [claude/lane-0038-wide]
commits: []
migrations: []
subsystems: ["Landing page and nav", "Certifications", "Hours", "Meet a team", "Families and records", "Weekly survey", "Fixture mode"]
---

Mr. Pina asked for the app "laid out for desktop as well as phones": on a
computer every page fills and uses the screen, scrolls only for content, and
puts content before buttons. Home, My Hours and My standing were widened in
d836144. This bundle measured every other route and fixed the ones that still
left a narrow column or a big empty band at 1440. Ledger 0038. No migration.

## Research first

Read before building, each cited where it decided something:

1. **Material Design canonical layouts** (Android developers, "Canonical
   layouts", https://developer.android.com/develop/adaptive-apps/guides/canonical-layouts):
   list-detail shows both panes on expanded widths; a supporting pane takes
   "70% of the space to the main content, 30% to the supporting content"; a
   feed "can adapt from a single, scrolling column to a multi-column scrolling
   feed". Used for the No-photo list (list beside its add control, about
   62/38) and the Meet a team competitions (an adaptive card grid).
2. **GitHub Primer PageLayout** (https://primer.style/components/split-page-layout,
   which serves the PageLayout docs): a pane "sits only beside the content
   area", default minimum 256px, sidebar collapses below 768px. The 18rem
   (288px) minimum on the No-photo add panel follows that floor.
3. **Stripe Dashboard full-page apps** (https://docs.stripe.com/stripe-apps/patterns/full-page-apps):
   overview and detail pages are a `primaryColumn` beside a `secondaryColumn`;
   lists are full-width data tables. The pattern every two-stack page here
   follows.
4. **Linear, issue view layout** (https://linear.app/changelog/2021-06-03-issue-view-layout):
   on large windows the content is centered and "the issue details panel will
   also grow proportionally with your screen size". The app keeps its 80rem
   centered frame (the frame is not the problem; empty frames are).
5. **Linear, how we redesigned the UI** (https://linear.app/now/how-we-redesigned-the-linear-ui):
   increase "the hierarchy and density" while reducing noise. Density over
   stretching.
6. **Fluent 2 layout** (https://fluent2.microsoft.design/layout): x-large is
   1024 to 1365px on a 12-column grid divided into halves, thirds and fourths.
   The 1024px breakpoint every rule here uses is Fluent's x-large start.
7. **NN/g, breakpoints in responsive design** (https://www.nngroup.com/articles/breakpoints-in-responsive-design/):
   "designers usually accommodate only 2-3 breakpoints"; above 1400px "the
   12-column grid is generally continued". So no new breakpoint; one desktop
   block at 1024px.
8. **Baymard, line length** (https://baymard.com/blog/line-length-readability):
   "The optimal line length for body text is 50-75 characters", and long lines
   are "intimidating" and avoided. Every change here adds columns; no
   paragraph got wider, and the existing 68ch caps on ledes stay.
9. **Statbotics** (https://statbotics-m8952jwbi-team-avgupta456.vercel.app/blog/intro):
   the FRC analytics site shows data as tabs and tables color coded by
   percentile; nothing it says argues for a narrow page. Its live team page
   and The Blue Alliance's team page (thebluealliance.com/team/5669) both
   refused the fetch from this container, so their desktop layouts are cited
   from the blog only and were not inspected.

## The measurement (kept, repeatable)

`tools/e2e/wide.mjs` (`measureWide`) rasterises every painted box under
`#root` (background, border, shadow, image, control) and every text line box
onto a 16px grid, leaving out the nav bar, fixed layers and page-wide
surfaces, and reports:

- **widthShare**: the median, over content rows, of a row's painted extent
  over the viewport. The 80rem frame minus its padding reads 0.867 at 1440,
  so 0.867 is "fills the frame".
- **foldFill**: painted share of the first screen below the nav.
- **coverage**: painted share of the content's own bounding box (holes).

`node tools/e2e/wide-audit.mjs --widths 1440 [--personas ...] [--routes ...] [--shots]`
runs it over every route in `src/dev/fixture/routes.js` and writes
`wide.json`. `tools/e2e/features/wide-screen.mjs` (added to
`npm run test:features`) holds a floor for each route this bundle changed at
1440, 0px overflow at 375 and 1152, and a positive control: the same live
/meet page squeezed into 40rem must read under 0.6, then read wide again once
restored.

## What the audit found (1440, before)

71 admin or signed-out page views: 53 already at 0.84 to 0.93. The low ones
split three ways:

- **Real layout faults** (fixed): /meet 0.289 (four cards in a 3-column grid
  leaving one stranded, eyebrow inline with the title); /log-hours 0.378 (the
  history column had no heading and its empty state floated at the top of
  nothing); /certifications 0.433 (catalog rows paired per category, leaving
  holes beside single-cert categories); /updates 0.433 (a grid by rows, so the
  eleven-update Oct 23 day left the right column empty for 1,500px);
  /family/:token 0.433 (rows of mismatched card heights); student /surveys
  0.378 (the refusal line sat in the detail column, the title in the side
  column); /no-photo (a full-width select bar under a short list).
- **Content-limited in the fixture** (not changed): /members/:id, /my-hours,
  /my-schedule, /driver-docs, /rosters, /trips/:id, /signouts. Each already
  uses columns; the fixture admin simply has no rows. Filling them would mean
  inventing content.
- **Refusals** (not changed): student and parent views of staff pages are a
  one-line "for mentors" message. A refusal is supposed to be short.
- **Owned elsewhere** (not touched): /match-sim, /scouting, /scouting/:id
  (other lanes), /checkin and /checkin-volunteer (the fast path).

## What changed

All layout is one block in `src/layout.css`, inside `@media (min-width: 1024px)`,
so a phone gets none of it:

- **Certifications**: the "All certifications" section is two balanced CSS
  columns; a category never splits. Tried three columns first: Chromium's
  balancer left the third column empty with five groups, and letting groups
  split stranded "WELD-3" at the top of a column with no category above it,
  which reads as the wrong category. Two columns, whole categories, no holes.
- **Log hours**: "My entries" heading shows whenever entries have loaded
  (also on a phone), and an empty history is a dashed panel the height of the
  form. Copy "Log your first hours above." became "Hours you log show up
  here." because on a desk the form is beside it, not above.
- **Meet a team** index: the eyebrow sits on its own line above the title and
  competitions are `repeat(auto-fit, minmax(16rem, 1fr))`: four across at
  1440, never one stranded.
- **No-photo list**: `data-page="no-photo"`; the list (or a dashed empty
  panel) beside an "add" panel, 1.6fr and minmax(18rem, 1fr). A viewer without
  the add control keeps one column.
- **Family link**: two balanced stacks (CSS columns, cards whole), the head
  spanning both. Page height 1388 to 1110px.
- **What's new**: days flow down two columns, newest first at the top of the
  first. Page height 4903 to 3585px.
- **Surveys** refusal spans the page.
- `tools/e2e/features/desktop-layout.mjs` counts CSS columns as columns and
  now checks the certifications catalog section, since `.ic-certs` is a plain
  stack inside its column.

## Measured (1440, widthShare)

| Route | Persona | Before | After |
| --- | --- | --- | --- |
| /meet | admin | 0.289 | 0.867 |
| /log-hours | admin | 0.378 | 0.856 |
| /certifications | admin | 0.433 | 0.644 |
| /certifications | student | 0.433 | 0.578 |
| /updates | admin | 0.433 | 0.867 |
| /family/:token | signed out | 0.433 | 0.867 |
| /surveys | student | 0.378 | 0.867 |
| /no-photo | admin | 0.444 | 0.444 |

/no-photo's share did not move: its median row is the two-line lede, which
keeps its 68ch measure on purpose. The visible change is that the add control
became a panel beside the list instead of a 1,150px select bar. Certifications
reads below 0.867 for the same reason (its lede and sync lines are prose).

Phone: `node tools/e2e/phone-audit.mjs` after the change, 142 page views,
overflow 0px, zoom inputs 0, unnamed 0, no alt 0, dialogs 0, errors 0.

## Not verified

- Real data: every number is fixture mode. A member with a long entries list
  or many certifications was not measured.
- Safari and Firefox: Chromium only. CSS multi-column balancing differs
  slightly across engines; nothing here depends on an exact split.
- 1920x1080: the frame caps at 80rem, so 1920 reads the same layout with wider
  gutters (share about 0.65 for a full frame). Whether the frame itself should
  grow past 80rem on large monitors is a decision this bundle did not take.
- Before/after PNGs (375 and 1440, seven routes, 28 files) are in the
  project files folder `techmen-wide-screen/`, not in the repo. At 375 every
  one of those routes measured the same before and after (share 0.939 to
  0.981, 0px overflow).
- `wide.mjs` first skipped the text inside any box 95% of the viewport wide,
  so at 1152 (where the frame is that wide) a refusal page read 0 rows. The
  spec caught it; only the box's paint is skipped now. 1440 numbers were not
  affected (the frame is 87% of 1440).
