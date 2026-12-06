// Scouting that runs itself, with a lead's override (2026-12-06):
// the current match follows The Blue Alliance (fieldMatch, effectiveNow) and
// "Plan it for me" fills the planner (autoPlan.js). Both directions of every
// rule are pinned: what the automation fills AND what it must leave alone.
import { describe, it, expect } from 'vitest'
import { fieldMatch, effectiveNow, liveField } from '../src/scouting/shifts.js'
import { plannerMatches, firstOpenIndex, suggestScouts, autoPlanConfig, crewPlan, crewFor, crewUnavailable, SHIFT_MATCHES } from '../src/scouting/autoPlan.js'
import { qualNumber, fieldQueue } from '../api/nexus.js'
import nexusHandler from '../api/nexus.js'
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

const many = n => Array.from({ length: n }, (_, i) => ({ id: `s${String(i).padStart(2, '0')}`, full_name: `Scout ${i}` }))

describe('crews: scouts take 45-minute shifts with real breaks (1678, 2019 whitepaper)', () => {
  it('splits 18 scouts into 3 crews of 6, one scout per robot', () => {
    const c = crewPlan(many(18).map(m => m.id), 'auto')
    expect(c.groups.map(g => g.length)).toEqual([6, 6, 6])
    expect(c.perRobot).toBe(1)
    expect(c.coverage).toBe('single')
  })
  it('keeps one group (no breaks) under 12 scouts, and pairs only with two full crews of pairs', () => {
    expect(crewPlan(many(11).map(m => m.id), 'auto').groups).toHaveLength(1)
    expect(crewPlan(many(12).map(m => m.id), 'auto')).toMatchObject({ perRobot: 1, coverage: 'single' })
    expect(crewPlan(many(24).map(m => m.id), 'auto')).toMatchObject({ perRobot: 2, coverage: 'pairs' })
    expect(crewPlan(many(24).map(m => m.id), 'auto').groups).toHaveLength(2)
    expect(crewPlan(many(20).map(m => m.id), 'pairs').groups).toHaveLength(1) // a lead's explicit pairs choice is kept
  })
  it('crew shifts line up with the Now panel blocks: Q1-6 crew 1, Q7-12 crew 2, Q19 crew 1 again', () => {
    expect([1, 6, 7, 12, 13, 19].map(n => crewFor(n, 3))).toEqual([0, 0, 1, 1, 2, 0])
    expect(crewFor(null, 3)).toBe(null)
  })
  it('a planned event gives every scout a break, at most 6 matches in a row, and full coverage', () => {
    const members18 = many(18)
    const r = autoPlanConfig({ config: { ...empty }, schedule: sched(36, 0), members: members18, board: null })
    expect(r.config.crews.groups).toHaveLength(3)
    expect(r.config.blockSize).toBe(String(SHIFT_MATCHES))
    const off = crewUnavailable(r.config.crews, r.config.matches, r.config.scouts)
    const scouts = r.config.scouts.map(id => ({ id, unavailable: off[id] }))
    const plan = planAssignments({ matches: r.config.matches, scouts, start: 0, coverage: r.config.coverage })
    expect(plan.gaps).toEqual([])
    expect(plan.proposals).toHaveLength(36 * 6)
    for (const id of r.config.scouts) {
      const nums = plan.proposals.filter(p => p.payload.assignee === id).map(p => Number(p.match_key.slice(2))).sort((a, b) => a - b)
      let run = 1, longest = 1
      for (let i = 1; i < nums.length; i++) { run = nums[i] === nums[i - 1] + 1 ? run + 1 : 1; longest = Math.max(longest, run) }
      expect(longest, id).toBeLessThanOrEqual(SHIFT_MATCHES)
      expect(nums.length, id).toBe(12) // 2 of 6 shifts each
      const shifts = new Set(nums.map(n => Math.floor((n - 1) / SHIFT_MATCHES)))
      expect([...shifts].every(b => b % 3 === shifts.values().next().value % 3), id).toBe(true) // only their own crew's shifts
      expect(shifts.size, id).toBe(2) // then a real break: 12 matches off between shifts
    }
  })
  it('positive control: without crews the same scouts are spread over every shift', () => {
    const r = autoPlanConfig({ config: { ...empty }, schedule: sched(36, 0), members: many(18), board: null })
    const plan = planAssignments({ matches: r.config.matches, scouts: r.config.scouts.map(id => ({ id, unavailable: [] })), start: 0, coverage: 'single' })
    const shiftsOf = id => new Set(plan.proposals.filter(p => p.payload.assignee === id).map(p => Math.floor((Number(p.match_key.slice(2)) - 1) / 6)))
    expect(r.config.scouts.some(id => shiftsOf(id).size > 2)).toBe(true)
  })
  it('drops the crews when the scouts changed since, and says no breaks under 12 scouts', () => {
    const r = autoPlanConfig({ config: { ...empty }, schedule: sched(12, 0), members: many(12), board: null })
    expect(crewUnavailable(r.config.crews, r.config.matches, r.config.scouts)).not.toBe(null)
    expect(crewUnavailable(r.config.crews, r.config.matches, [...r.config.scouts, 'new'])).toBe(null)
    const small = autoPlanConfig({ config: { ...empty }, schedule: sched(12, 0), members: many(8), board: null })
    expect(small.config.crews).toBe(null)
    expect(small.notes.join(' ')).toMatch(/No breaks yet/)
  })
})

describe('Nexus: the match on the field from the event queue', () => {
  it('reads qualification numbers and ignores playoffs and practice', () => {
    expect(['Qualification 24', 'Quals 3', 'qm7', 'Q12'].map(qualNumber)).toEqual([24, 3, 7, 12])
    expect(['Playoff 3', 'Practice 2', 'Final 1', '', null].map(qualNumber)).toEqual([null, null, null, null, null])
  })
  it('on_field is the latest qualification marked On field; now_queuing is parsed', () => {
    const q = fieldQueue({ dataAsOfTime: 1765000000000, nowQueuing: 'Qualification 26', matches: [
      { label: 'Qualification 23', status: 'On field' }, { label: 'Qualification 24', status: 'On field' },
      { label: 'Qualification 25', status: 'On deck' }, { label: 'Qualification 26', status: 'Now queuing' }] })
    expect(q).toMatchObject({ on_field: 24, now_queuing: 26 })
    expect(fieldQueue({ matches: [{ label: 'Qualification 3', status: 'Queuing soon' }] })).toMatchObject({ on_field: null, now_queuing: null })
  })
  it('liveField: the queue wins when it is at or ahead of the scores, never when it is behind', () => {
    expect(liveField(sched(30, 20), { onField: 22 })).toEqual({ match: 22, via: 'nexus' })
    expect(liveField(sched(30, 20), { onField: 21 })).toEqual({ match: 21, via: 'nexus' })
    expect(liveField(sched(30, 20), { onField: 15 })).toEqual({ match: 21, via: 'tba' })
    expect(liveField(sched(30, 20), null)).toEqual({ match: 21, via: 'tba' })
    expect(liveField(sched(30, 0), { onField: 2 })).toEqual({ match: 2, via: 'nexus' }) // before any score posts
    expect(liveField(sched(30, 0), null)).toEqual({ match: null, via: null })
  })
  const call = async (query, opts) => {
    const res = { code: 0, body: '', headers: {}, setHeader(k, v) { this.headers[k] = v }, status(c) { this.code = c; return this }, send(b) { this.body = b } }
    await nexusHandler({ query }, res, opts)
    return res
  }
  it('refuses odd queries and answers not configured without a key, before any fetch', async () => {
    let fetched = 0
    const fetchImpl = async () => { fetched++; return new Response('{}') }
    for (const q of [{}, { event: '../x' }, { event: '2026cabl', x: '1' }]) expect((await call(q, { env: { NEXUS_API_KEY: 'k' }, fetchImpl })).code, JSON.stringify(q)).toBe(400)
    const r = await call({ event: '2026cabl' }, { env: {}, fetchImpl })
    expect(r.code).toBe(503)
    expect(JSON.parse(r.body).status).toBe('not_configured')
    expect(fetched).toBe(0)
  })
  it('positive control: with a key it asks Nexus with the key header and answers the field', async () => {
    let asked = null
    const fetchImpl = async (url, init) => { asked = { url, key: init.headers['Nexus-Api-Key'] }; return new Response(JSON.stringify({ nowQueuing: 'Qualification 9', matches: [{ label: 'Qualification 7', status: 'On field' }] }), { status: 200 }) }
    const r = await call({ event: '2026cabl' }, { env: { NEXUS_API_KEY: 'secret' }, fetchImpl })
    expect(r.code).toBe(200)
    expect(JSON.parse(r.body)).toMatchObject({ event_key: '2026cabl', on_field: 7, now_queuing: 9, source: 'nexus' })
    expect(asked).toEqual({ url: 'https://frc.nexus/api/v1/event/2026cabl', key: 'secret' })
    expect(r.body).not.toContain('secret')
  })
})
