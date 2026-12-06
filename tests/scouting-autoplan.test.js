// Scouting that runs itself, with a lead's override (2026-12-06):
// the current match follows The Blue Alliance (fieldMatch, effectiveNow) and
// "Plan it for me" fills the planner (autoPlan.js). Both directions of every
// rule are pinned: what the automation fills AND what it must leave alone.
import { describe, it, expect } from 'vitest'
import { fieldMatch, effectiveNow } from '../src/scouting/shifts.js'
import { plannerMatches, firstOpenIndex, suggestScouts, autoPlanConfig } from '../src/scouting/autoPlan.js'
import { planAssignments } from '../src/scouting/schedule.js'

const sched = (n, played) => Array.from({ length: n }, (_, i) => ({ key: `qm${i + 1}`, n: i + 1, red: [100 + i * 6, 101 + i * 6, 102 + i * 6], blue: [103 + i * 6, 104 + i * 6, 105 + i * 6], played: i < played }))

describe('fieldMatch: the match on the field from posted scores', () => {
  it('is null before any score posts, and with no schedule', () => {
    expect(fieldMatch(sched(10, 0))).toBe(null)
    expect(fieldMatch([])).toBe(null)
    expect(fieldMatch(undefined)).toBe(null)
  })
  it('is the first match without a score once scores post', () => {
    expect(fieldMatch(sched(10, 1))).toBe(2)
    expect(fieldMatch(sched(10, 7))).toBe(8)
  })
  it('stays on the last qualification once all are scored', () => {
    expect(fieldMatch(sched(10, 10))).toBe(10)
  })
})

describe('effectiveNow: the field runs it, a lead wins only while ahead', () => {
  it('follows the field when the lead number is behind or equal', () => {
    expect(effectiveNow(3, 8)).toEqual({ match: 8, source: 'field' })
    expect(effectiveNow(8, 8)).toEqual({ match: 8, source: 'field' })
    expect(effectiveNow(null, 8)).toEqual({ match: 8, source: 'field' })
  })
  it('keeps the lead number while it is ahead of the field', () => {
    expect(effectiveNow(9, 8)).toEqual({ match: 9, source: 'lead' })
  })
  it('falls back to the lead number with no field, and to nothing with neither', () => {
    expect(effectiveNow(5, null)).toEqual({ match: 5, source: 'lead' })
    expect(effectiveNow(0, null)).toEqual({ match: null, source: null })
    expect(effectiveNow(null, null)).toEqual({ match: null, source: null })
  })
})

describe('plannerMatches and firstOpenIndex', () => {
  it('turns the feed schedule into planner rows and skips a match with no teams yet', () => {
    const s = [...sched(3, 0), { key: 'qm4', n: 4, red: [], blue: [], played: false }]
    const rows = plannerMatches(s)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toEqual({ key: 'qm1', teams: [100, 101, 102, 103, 104, 105] })
  })
  it('points at the first unscored match, 0 before the event, -1 when all are scored', () => {
    expect(firstOpenIndex(sched(10, 4))).toBe(4)
    expect(firstOpenIndex(sched(10, 0))).toBe(0)
    expect(firstOpenIndex(sched(10, 10))).toBe(-1)
  })
})

const members = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(id => ({ id }))
const slot = requests => ({ id: 's', requests })

describe('suggestScouts: the role board first, else everyone but the drive team', () => {
  it('uses the scouts ASSIGNED on the board, never asks or backups', () => {
    const board = { slots: [slot([{ member_id: 'a', role: 'scout', status: 'assigned' }, { member_id: 'b', role: 'scout', status: 'assigned' }, { member_id: 'c', role: 'scout', status: 'asked' }, { member_id: 'd', role: 'scout', status: 'backup' }])] }
    expect(suggestScouts(members, board)).toEqual({ ids: ['a', 'b'], reason: 'board' })
  })
  it('without board scouts, takes everyone eligible except the drive team (both directions counted)', () => {
    const board = { slots: [slot([{ member_id: 'a', role: 'driver', status: 'assigned' }, { member_id: 'b', role: 'operator', status: 'assigned' }, { member_id: 'c', role: 'driver', status: 'asked' }])], assigned: [{ member_id: 'd', role: 'drive_coach' }] }
    const r = suggestScouts(members, board)
    expect(r.reason).toBe('all-but-drive')
    expect(r.ids.filter(id => ['a', 'b', 'd'].includes(id))).toHaveLength(0) // drive team absent
    expect(r.ids).toEqual(['c', 'e', 'f', 'g', 'h']) // everyone else present, including an unassigned ask
  })
  it('a drive team member assigned as a scout is still left out', () => {
    const board = { slots: [slot([{ member_id: 'a', role: 'scout', status: 'assigned' }, { member_id: 'a', role: 'driver', status: 'assigned' }, { member_id: 'b', role: 'scout', status: 'assigned' }])] }
    expect(suggestScouts(members, board).ids).toEqual(['b'])
  })
  it('never suggests someone who is not an eligible scout', () => {
    const board = { slots: [slot([{ member_id: 'zz', role: 'scout', status: 'assigned' }])] }
    expect(suggestScouts(members, board)).toEqual({ ids: members.map(m => m.id), reason: 'all' })
  })
  it('with no board at all, everyone eligible', () => {
    expect(suggestScouts(members, null)).toEqual({ ids: members.map(m => m.id), reason: 'all' })
  })
})

const empty = { text: '', matches: [], scouts: [], unavailable: {}, targets: '', start: '0', end: '', mode: 'live', source: 'manual', fetchedAt: null, coverage: 'auto', supers: [], superPer: '0' }

describe('autoPlanConfig: one tap to a full plan, the lead keeps control', () => {
  it('fills schedule, range from the first unscored match, and scouts, and the plan it makes is valid', () => {
    const r = autoPlanConfig({ config: empty, schedule: sched(12, 5), members, board: null })
    expect(r.error).toBe(null)
    expect(r.config.matches).toHaveLength(12)
    expect(r.config.start).toBe('5')
    expect(r.config.scouts).toEqual(members.map(m => m.id))
    const scouts = r.config.scouts.map(id => ({ id, unavailable: [] }))
    const plan = planAssignments({ matches: r.config.matches, scouts, start: Number(r.config.start), coverage: 'auto' })
    expect(plan.proposals.length).toBe(7 * 6) // matches 6 to 12, one scout per robot with 8 scouts
    expect(plan.proposals.some(p => ['qm1', 'qm5'].includes(p.match_key))).toBe(false) // played matches never assigned
    expect(plan.proposals.some(p => p.match_key === 'qm6')).toBe(true)
  })
  it('keeps scouts a lead already chose', () => {
    const r = autoPlanConfig({ config: { ...empty, scouts: ['c', 'd'] }, schedule: sched(6, 0), members, board: null })
    expect(r.config.scouts).toEqual(['c', 'd'])
  })
  it('keeps a pasted schedule when The Blue Alliance has none, and refuses with neither', () => {
    const pasted = { ...empty, text: 'qm1, 1, 2, 3, 4, 5, 6' }
    expect(autoPlanConfig({ config: pasted, schedule: [], members, board: null }).config.text).toBe(pasted.text)
    expect(autoPlanConfig({ config: empty, schedule: [], members, board: null }).error).toMatch(/not posted/)
  })
  it('refuses when every match is already scored', () => {
    expect(autoPlanConfig({ config: empty, schedule: sched(6, 6), members, board: null }).error).toMatch(/already has a score/)
  })
  it('keeps super scouts out of the robot scout list', () => {
    const r = autoPlanConfig({ config: { ...empty, supers: ['a'] }, schedule: sched(6, 0), members, board: null })
    expect(r.config.scouts).not.toContain('a')
    expect(r.config.scouts).toHaveLength(7)
  })
})
