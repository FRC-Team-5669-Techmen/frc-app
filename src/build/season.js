// The build season, the pure half (ledger 0043). Reads the picture the IDEA
// site mirrors here (migration 0057, `build_season_read`). The same season
// clock is written in idea-app `src/lib/robot-build/model.ts` (`seasonClock`);
// the two apps are separate repositories, so this is a deliberate copy, held
// to the same cases by tests/build-season.test.js and that repo's
// tests/robot-build-model.test.ts. Change both together.

const day = (iso) => Math.floor(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5)

/** Today in Los Angeles as YYYY-MM-DD. */
export function laToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export function shortDate(iso) {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(day(iso) * 864e5))
}

/** Where the season is: before, build, integrate, compete or after, with a headline. */
export function seasonClock(season, milestones, today) {
  const t = day(today), k = day(season.kickoff_on), f = day(season.functional_on), i = day(season.integrated_on)
  const last = (milestones ?? []).filter((m) => m.kind === 'event').reduce((n, m) => Math.max(n, day(m.ends_on ?? m.due_on)), i)
  const base = { buildDays: f - k, integrateDays: i - f, toKickoff: 0, day: 0, toGate: 0 }
  if (t < k) { const n = k - t; return { ...base, phase: 'before', toKickoff: n, headline: n === 1 ? 'Kickoff is tomorrow' : `Kickoff in ${n} days` } }
  if (t < f) { const d = t - k + 1; return { ...base, phase: 'build', day: d, toGate: f - t, headline: `Build day ${d} of ${f - k}` } }
  if (t < i) return { ...base, phase: 'integrate', day: t - k + 1, toGate: i - t, headline: `Integration day ${t - f + 1} of ${i - f}` }
  if (t <= last) return { ...base, phase: 'compete', headline: 'Competition season' }
  return { ...base, phase: 'after', headline: 'Season complete' }
}

/** Pieces needed, made and installed on one robot, over planned parts that are not assemblies. */
export function robotTally(parts, code) {
  const t = { need: 0, made: 0, installed: 0 }
  for (const p of parts ?? []) {
    if (!p.planned || !p.qty_per_robot || p.kind === 'assembly' || p.process === 'assembly') continue
    const r = (p.robots ?? []).find((x) => x.code === code)
    t.need += p.qty_per_robot
    t.made += Math.min(r?.made ?? 0, p.qty_per_robot)
    t.installed += Math.min(r?.installed ?? 0, p.qty_per_robot)
  }
  return t
}

export const pct = (n, of) => (of > 0 ? Math.round((100 * n) / of) : 0)

/** The milestones still to come, soonest first, with how many days away each is. */
export function upcoming(milestones, today, n = 4) {
  const t = day(today)
  return (milestones ?? []).filter((m) => !m.done).map((m) => ({ ...m, inDays: day(m.due_on) - t }))
    .sort((a, b) => a.inDays - b.inDays).slice(0, n)
}

// Every role's live weeks (ledger 0048, migration 0062): the week-by-week plan
// each role keeps on ideabosco.com (idea-app 0547), posted to the FRC task
// board. Week 0 is before kickoff, 1 to 6 the build and integration weeks,
// 7 the first event; a phase on this page covers its weeks.

/** The page phase a plan week belongs to. */
export const weekPhase = (w) => (w <= 0 ? 'before' : w <= 4 ? 'build' : w <= 6 ? 'integrate' : 'compete')

/** A plan week as a reader says it. */
export const weekName = (w) => (w <= 0 ? 'Before kickoff' : w >= 7 ? 'Event week' : `Week ${w}`)

export const STATE_LABEL = { unposted: 'Not posted', open: 'Open', doing: 'Doing', done: 'Done' }

/** One role's items in one phase, in week order, each marked late when its date passed undone. */
export function roleWeeks(items, area, phase, today) {
  const t = day(today)
  return (items ?? []).filter((i) => i.area === area && weekPhase(i.week) === phase)
    .map((i) => ({ ...i, late: i.state !== 'done' && !!i.due_on && day(i.due_on) < t }))
    .sort((a, b) => a.week - b.week)
}

/** Done over all items of one role in one phase. */
export function roleProgress(items) {
  return { done: items.filter((i) => i.state === 'done').length, of: items.length }
}
