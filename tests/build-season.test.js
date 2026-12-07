// The build season page's pure half (ledger 0043). The clock cases are the
// same as idea-app tests/robot-build-model.test.ts, because the two copies of
// seasonClock must agree (src/build/season.js says why there are two).
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { seasonClock, robotTally, upcoming, weekPhase, weekName, roleWeeks, roleProgress } from '../src/build/season.js'
import { ROLES, PHASES, rolesFor, stepsPhase } from '../src/build/roles.js'

const season = { kickoff_on: '2027-01-09', functional_on: '2027-02-06', integrated_on: '2027-02-20' }
const ms = [
  { kind: 'review', title: 'Critical design review', due_on: '2027-01-24', done: false },
  { kind: 'gate', title: 'Both drive bases driving', due_on: '2027-01-16', done: true },
  { kind: 'gate', title: 'Both robots functional', due_on: '2027-02-06', done: false },
  { kind: 'event', title: 'San Gabriel Valley District at Bosco Tech', due_on: '2027-04-02', ends_on: '2027-04-04', done: false },
]

describe('the season clock', () => {
  it('matches the IDEA site, day for day', () => {
    expect(seasonClock(season, ms, '2026-12-07').headline).toBe('Kickoff in 33 days')
    expect(seasonClock(season, ms, '2027-01-08').headline).toBe('Kickoff is tomorrow')
    expect(seasonClock(season, ms, '2027-01-09').headline).toBe('Build day 1 of 28')
    expect(seasonClock(season, ms, '2027-01-22').headline).toBe('Build day 14 of 28')
    expect(seasonClock(season, ms, '2027-02-06').headline).toBe('Integration day 1 of 14')
    expect(seasonClock(season, ms, '2027-03-20').phase).toBe('compete')
    expect(seasonClock(season, ms, '2027-04-05').phase).toBe('after')
  })
  it('lists what is still to come, a late one first', () => {
    const u = upcoming(ms, '2027-01-25')
    expect(u.map((m) => m.title)).toEqual(['Critical design review', 'Both robots functional', 'San Gabriel Valley District at Bosco Tech'])
    expect(u[0].inDays).toBe(-1)
  })
  it('tallies pieces per robot, leaving assemblies and unplanned parts out', () => {
    const parts = [
      { planned: true, qty_per_robot: 2, kind: 'part', process: 'router', robots: [{ code: 'A', made: 2, installed: 1 }] },
      { planned: true, qty_per_robot: 1, kind: 'assembly', process: 'assembly', robots: [{ code: 'A', made: 1, installed: 1 }] },
      { planned: false, qty_per_robot: null, kind: 'part', robots: [] },
      { planned: true, qty_per_robot: 4, kind: 'part', process: 'cots', robots: [{ code: 'A', made: 9, installed: 0 }] },
    ]
    expect(robotTally(parts, 'A')).toEqual({ need: 6, made: 6, installed: 1 })
    expect(robotTally(parts, 'B')).toEqual({ need: 6, made: 0, installed: 0 })
  })
})

describe('every role\'s live weeks (0062)', () => {
  const items = [
    { area: 'media', week: 2, title: 'b', due_on: '2027-01-22', state: 'open' },
    { area: 'media', week: 1, title: 'a', due_on: '2027-01-15', state: 'done' },
    { area: 'media', week: 5, title: 'c', due_on: '2027-02-12', state: 'unposted' },
    { area: 'design', week: 1, title: 'd', due_on: '2027-01-15', state: 'open' },
    { area: 'media', week: 7, title: 'e', due_on: '2027-03-16', state: 'open' },
  ]
  it('puts each week in its phase', () => {
    expect([0, 1, 4, 5, 6, 7].map(weekPhase)).toEqual(['before', 'build', 'build', 'integrate', 'integrate', 'compete'])
    expect([0, 3, 7].map(weekName)).toEqual(['Before kickoff', 'Week 3', 'Event week'])
  })
  it('shows one role in one phase, in week order, late only when undone past its date', () => {
    const w = roleWeeks(items, 'media', 'build', '2027-01-20')
    expect(w.map((i) => i.title)).toEqual(['a', 'b'])
    expect(w.map((i) => i.late)).toEqual([false, false])
    expect(roleWeeks(items, 'media', 'build', '2027-01-25').map((i) => i.late)).toEqual([false, true])
    expect(roleWeeks(items, 'design', 'build', '2027-01-20')).toHaveLength(1)
    expect(roleWeeks(items, 'media', 'compete', '2027-01-20').map((i) => i.title)).toEqual(['e'])
    expect(roleWeeks(undefined, 'media', 'build', '2027-01-20')).toEqual([])
    expect(roleProgress(w)).toEqual({ done: 1, of: 2 })
  })
})

describe('every role\'s season', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const routes = new Set([...app.matchAll(/path="(\/[^"]*)"/g)].map((m) => m[1]))

  it('covers every area of the team, each with steps in every phase', () => {
    expect(ROLES.map((r) => r.key)).toEqual(['captain', 'strategy', 'design', 'manufacturing', 'electrical', 'programming', 'drive', 'scouting', 'pit', 'safety', 'business', 'outreach', 'media', 'awards', 'events'])
    for (const r of ROLES) for (const p of PHASES) expect(r.steps[p.key]?.length, `${r.key} ${p.key}`).toBeGreaterThan(0)
  })
  it('links only to pages that exist here, or to ideabosco.com', () => {
    const bad = ROLES.flatMap((r) => r.links).filter((l) => !(l.external ? l.to.startsWith('https://ideabosco.com/') : routes.has(l.to)))
    expect(bad).toEqual([])
    // Positive control: the route reader sees the build page itself.
    expect(routes.has('/build')).toBe(true)
  })
  it('puts the member\'s own lead areas first', () => {
    expect(rolesFor(['electrical', 'scouting']).slice(0, 2).map((r) => r.key)).toEqual(['electrical', 'scouting'])
    expect(rolesFor([])[0].key).toBe('captain')
    expect(stepsPhase('after')).toBe('compete')
  })
  it('has no em or en dash in a word students read', () => {
    expect(JSON.stringify(ROLES)).not.toMatch(/[–—]/)
  })
})
