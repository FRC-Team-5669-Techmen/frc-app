// The shared match plan (ledger 0046): src/strategy/plan.js, its stroke
// encoding, and its limits held equal to the server's in 0060.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_PLAYS, LIMITS, canEditPlan, cleanPlan, cleanPlays, decodePoints, emptyPlan, encodePoints, makeStroke,
  planProblem, playsOf, restorePlan, samePlan, simplify, suggestRoles, threatOf,
} from '../src/strategy/plan.js'

const SQL = readFileSync(new URL('../supabase/migrations/0060_match_strategy.sql', import.meta.url), 'utf8')
const validator = SQL.slice(SQL.indexOf('function scouting_private.strategy_valid_plan'), SQL.indexOf('revoke all on function scouting_private.strategy_valid_plan'))

describe('stroke encoding', () => {
  it('round-trips within one step of 1295 and writes 4 characters a point', () => {
    const pts = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0.123, y: 0.987 }, { x: 0.5, y: 0.25 }]
    const s = encodePoints(pts)
    expect(s).toMatch(/^[0-9a-z]+$/)
    expect(s.length).toBe(16)
    decodePoints(s).forEach((p, i) => { expect(Math.abs(p.x - pts[i].x)).toBeLessThan(1 / 1295); expect(Math.abs(p.y - pts[i].y)).toBeLessThan(1 / 1295) })
  })
  it('clamps points off the field and refuses a malformed string', () => {
    expect(decodePoints(encodePoints([{ x: -1, y: 2 }]))).toEqual([{ x: 0, y: 1 }])
    expect(decodePoints('abc')).toEqual([])
    expect(decodePoints('AB12')).toEqual([])
  })
  it('simplify keeps the corner of an L and drops points along a line', () => {
    const line = Array.from({ length: 20 }, (_, i) => ({ x: i / 19, y: 0.5 }))
    expect(simplify(line)).toHaveLength(2)
    const ell = [...Array.from({ length: 10 }, (_, i) => ({ x: i / 9 * 0.5, y: 0.2 })), ...Array.from({ length: 10 }, (_, i) => ({ x: 0.5, y: 0.2 + i / 9 * 0.5 }))]
    const kept = simplify(ell)
    expect(kept.length).toBe(3)
    expect(kept[1]).toEqual({ x: 0.5, y: 0.2 })
  })
  it('makeStroke: a path, an arrow from first to last, and nothing for a tap', () => {
    const pts = Array.from({ length: 30 }, (_, i) => ({ x: 0.1 + i / 100, y: 0.3 + Math.sin(i / 3) / 20 }))
    const path = makeStroke({ team: 5669, kind: 'path', phase: 'auto', points: pts })
    expect(path).toMatchObject({ r: 5669, k: 'path', ph: 'auto' })
    expect(decodePoints(path.p).length).toBeGreaterThan(2)
    const arrow = makeStroke({ team: '254', kind: 'arrow', phase: 'end', points: pts })
    expect(arrow.r).toBe(254)
    expect(decodePoints(arrow.p)).toHaveLength(2)
    expect(makeStroke({ team: 1, points: [{ x: 0.5, y: 0.5 }] })).toBe(null)
    expect(makeStroke({ team: 1, points: [{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }] })).toBe(null)
  })
  it('a long scribble still fits the server limit', () => {
    const pts = Array.from({ length: 2000 }, (_, i) => ({ x: (i % 100) / 100, y: ((i * 37) % 100) / 100 }))
    const s = makeStroke({ team: 1, points: pts })
    expect(s.p.length).toBeLessThanOrEqual(LIMITS.strokeChars)
    expect(planProblem({ strokes: [s] })).toBe(null)
  })
})

describe('the plan shape matches the server', () => {
  it('every limit here is the number in strategy_valid_plan (0060)', () => {
    expect(validator).toContain(`) > ${LIMITS.teams} then return 'Roles`)
    expect(validator).toContain(`length(e.value #>> '{}') > ${LIMITS.auto})`)
    expect(validator).toContain(`length(p->>'note') > ${LIMITS.note}`)
    expect(validator).toContain(`jsonb_array_length(p->'strokes') > ${LIMITS.strokes}`)
    expect(validator).toContain(`between 8 and ${LIMITS.strokeChars}`)
    expect(validator).toContain('> 65536')
    expect(SQL).toMatch(new RegExp(`jsonb_array_length\\(p_plays\\) (not between 1 and|>) ${LIMITS.plays}`))
  })
  it('accepts a good plan and names the first problem of a bad one, with the server sentence', () => {
    const good = { roles: { 5669: 'scorer' }, autos: { 5669: 'Left two' }, note: 'Go', strokes: [{ r: 5669, k: 'path', ph: 'auto', p: '00000a0a' }] }
    expect(planProblem(good)).toBe(null)
    const bad = [
      [[], 'A plan is an object.'],
      [{ extra: 1 }, 'A plan has roles, autos, a note and strokes only.'],
      [{ roles: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(n => [n, 'scorer'])) }, 'Roles are up to six teams.'],
      [{ roles: { abc: 'scorer' } }, 'Each role is a team number and a play.'],
      [{ roles: { 1: 'Scorer!' } }, 'Each role is a team number and a play.'],
      [{ autos: { 1: 'x'.repeat(61) } }, 'Each auto is a team number and up to 60 characters.'],
      [{ note: 'x'.repeat(1001) }, 'The note is up to 1000 characters.'],
      [{ strokes: Array(81).fill(good.strokes[0]) }, 'A drawing is up to 80 strokes.'],
      [{ strokes: [{ ...good.strokes[0], p: '000' }] }, 'Each stroke is a robot, a path or arrow, a phase and its points.'],
      [{ strokes: [{ ...good.strokes[0], ph: 'later' }] }, 'Each stroke is a robot, a path or arrow, a phase and its points.'],
      [{ strokes: [{ ...good.strokes[0], r: 1.5 }] }, 'Each stroke is a robot, a path or arrow, a phase and its points.'],
    ]
    for (const [plan, msg] of bad) {
      expect(planProblem(plan)).toBe(msg)
      expect(validator).toContain(`'${msg}'`)
    }
  })
  it('cleanPlan drops empty and malformed parts; samePlan ignores who saved it', () => {
    const c = cleanPlan({ roles: { 1: 'scorer', 2: '', abc: 'feeder' }, autos: { 1: '  Left  ', 2: '' }, note: 'n', strokes: [], by: 'x', at: 'y' })
    expect(c).toEqual({ roles: { 1: 'scorer' }, autos: { 1: 'Left' }, note: 'n', strokes: [] })
    expect(samePlan({ ...c, by: 'someone' }, c)).toBe(true)
    expect(samePlan({ ...c, note: 'other' }, c)).toBe(false)
    expect(restorePlan({ strokes: [{ r: 1, k: 'path', ph: 'auto', p: '0000' }] }).strokes).toEqual([])
    expect(restorePlan(null)).toEqual(emptyPlan())
  })
})

describe('plays', () => {
  it('the defaults until a lead names some', () => {
    expect(playsOf(null)).toBe(DEFAULT_PLAYS)
    expect(DEFAULT_PLAYS.map(p => p.id)).toEqual(['scorer', 'feeder', 'defense', 'shuttle'])
    expect(playsOf([{ id: 'cycle', label: 'Cycle' }])).toEqual([{ id: 'cycle', label: 'Cycle' }])
  })
  it('cleanPlays makes ids from names, unique, and drops blank ones', () => {
    const out = cleanPlays([{ label: 'Fast cycle' }, { label: 'Fast cycle' }, { label: '   ' }, { label: '2 Stack!', hint: 'h' }])
    expect(out).toEqual([{ id: 'fast_cycle', label: 'Fast cycle' }, { id: 'fast_cycle_2', label: 'Fast cycle' }, { id: 'stack', label: '2 Stack!', hint: 'h' }])
  })
})

describe('who may edit', () => {
  it('a manager edits every match; a coach only their range; a reader none', () => {
    expect(canEditPlan({ manager: true, coach: [] }, 'sf1m1')).toBe(true)
    const coach = { manager: false, coach: [[10, 20]] }
    expect(canEditPlan(coach, 'qm10')).toBe(true)
    expect(canEditPlan(coach, 'qm20')).toBe(true)
    expect(canEditPlan(coach, 'qm21')).toBe(false)
    expect(canEditPlan(coach, 'sf1m1')).toBe(false)
    expect(canEditPlan({ manager: false, coach: [[null, null]] }, 'sf1m1')).toBe(true)
    expect(canEditPlan({ manager: false, coach: [] }, 'qm10')).toBe(false)
    expect(canEditPlan(null, 'qm10')).toBe(false)
  })
})

describe('suggested roles', () => {
  const r = (id, fuel, defense = 0) => ({ id, fuel, points: fuel, signals: { defense } })
  it('two best scorers score; a good defender defends a real threat', () => {
    expect(suggestRoles([r(1, 50), r(2, 40), r(3, 10, 0.8)], [r(4, 60)])).toEqual({ 1: 'scorer', 2: 'scorer', 3: 'defense' })
  })
  it('the same third robot feeds when it cannot defend, or when there is nothing to stop', () => {
    expect(suggestRoles([r(1, 50), r(2, 40), r(3, 10, 0.2)], [r(4, 60)])).toEqual({ 1: 'scorer', 2: 'scorer', 3: 'feeder' })
    expect(suggestRoles([r(1, 50), r(2, 40), r(3, 10, 0.8)], [r(4, 5)])).toEqual({ 1: 'scorer', 2: 'scorer', 3: 'feeder' })
  })
  it('uses only plays the lead offers, and finds the top threat', () => {
    expect(suggestRoles([r(1, 50), r(2, 40), r(3, 10, 0.8)], [r(4, 60)], [{ id: 'scorer', label: 'S' }])).toEqual({ 1: 'scorer', 2: 'scorer', 3: 'scorer' })
    expect(threatOf([r(4, 20), r(5, 60), { id: 6 }]).id).toBe(5)
    expect(threatOf([])).toBe(null)
  })
})
