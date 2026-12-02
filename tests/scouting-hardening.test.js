// Hardening pass over scouting, the event feed and hours (2026-12-02).
// Each block reproduces a bug that passed the existing suite, with the
// positive control beside it so an assertion of absence cannot pass on a
// function that stopped working.
import { describe, it, expect } from 'vitest'
import { matchIdentity } from '../src/scouting/provenance.js'
import { planAssignments, validateSchedule, matchOrder } from '../src/scouting/schedule.js'
import { covered } from '../src/scouting/eventLink.js'
import { filterTeamRows } from '../src/scouting/teamTable.js'
import { buildBreakdown } from '../src/hoursUtils.js'

describe('one match, every spelling (matchIdentity)', () => {
  it('typed qualification and practice spellings meet the scheduled key', () => {
    for (const k of ['Q12', 'q12', '12', 'qm012', '2026cabb_qm12']) expect(matchIdentity({ match_key: k })).toBe('qm12')
    for (const k of ['P3', 'Practice 3', 'pm3']) expect(matchIdentity({ match_key: k })).toBe('pm3')
  })
  it('different matches stay different (negative control)', () => {
    const ids = ['qm12', 'qm13', 'pm12', 'sf1m1', 'f1m1', '2026cabb_sf1m1'].map(k => matchIdentity({ match_key: k }))
    expect(new Set(ids).size).toBe(5) // sf1m1 and its full key are one match
    expect(matchIdentity({ match_key: '2025casd_qm12', payload: { source_scope: 'external' } })).toBe('2025casd_qm12')
  })
})

describe('a lead\'s unavailable matches are honored however they are typed', () => {
  const matches = [{ key: 'qm3', teams: [5669] }, { key: 'qm4', teams: [5669] }]
  const assigned = (unavailable) => planAssignments({ matches, scouts: [{ id: 'a', unavailable }, { id: 'b', unavailable: [] }] })
    .proposals.filter(p => p.payload.assignee === 'a').map(p => p.match_key)
  it('"Q3" and "3" keep scout a off qm3', () => {
    expect(assigned(['Q3'])).not.toContain('qm3')
    expect(assigned(['3'])).not.toContain('qm3')
  })
  it('positive control: with nothing unavailable, a takes qm3', () => {
    expect(assigned([])).toContain('qm3')
  })
})

describe('schedule order is consistent when some matches have no time', () => {
  it('timed matches by time, untimed after them by label, whatever the input order', () => {
    const ms = [{ key: 'qm9', teams: [1], time: 1 }, { key: 'qm5', teams: [2] }, { key: 'qm1', teams: [3], time: 2 }, { key: 'qm2', teams: [4] }]
    const want = ['qm9', 'qm1', 'qm2', 'qm5']
    for (let i = 0; i < 4; i++) {
      const rotated = [...ms.slice(i), ...ms.slice(0, i)]
      expect(validateSchedule(rotated).map(m => m.key)).toEqual(want)
    }
  })
  it('two timed matches still sort by time, not label (positive control)', () => {
    expect(matchOrder({ key: 'qm1', time: 20 }, { key: 'qm2', time: 10 })).toBeGreaterThan(0)
  })
})

describe('the scout-form match picker sees coverage saved under the full key', () => {
  const match = { key: 'qm12' }
  it('an observation stored as 2026cabb_qm12 covers qm12', () => {
    const recs = [{ kind: 'observation', match_key: '2026cabb_qm12', team_number: 254 }, { kind: 'observation', match_key: 'qm12', team_number: 5669 }]
    expect([...covered(match, recs)].sort()).toEqual([254, 5669])
  })
  it('prior-event footage and other matches never cover it', () => {
    const recs = [{ kind: 'observation', match_key: '2025casd_qm12', team_number: 254, payload: { source_scope: 'external', source: 'video' } }, { kind: 'observation', match_key: 'qm13', team_number: 4 }, { kind: 'assignment', match_key: 'qm12', team_number: 9 }]
    expect(covered(match, recs).size).toBe(0)
  })
})

describe('team table filters', () => {
  const rows = [{ team: 1, values: { matches: 3, fuel: 10, tower: 2, trouble: 0.1 } }, { team: 2, values: { matches: null, fuel: null, tower: null, trouble: null } }]
  it('a filter box holding junk or null is no filter', () => {
    expect(filterTeamRows(rows, { minFuel: 'abc' })).toHaveLength(2)
    expect(filterTeamRows(rows, { minFuel: null })).toHaveLength(2)
  })
  it('a real number still filters, and unknown never passes (positive control)', () => {
    expect(filterTeamRows(rows, { minFuel: '5' }).map(r => r.team)).toEqual([1])
    expect(filterTeamRows(rows, { minFuel: '11' })).toHaveLength(0)
  })
})

describe('hours breakdown', () => {
  const seasons = [{ id: 's', start_date: '2026-05-01', end_date: null }]
  it('an open-ended season holds its hours, not "other"', () => {
    const b = buildBreakdown(seasons, [], [{ type: 'outreach', hours: '2', date: '2026-11-01' }])
    expect(b.s.total).toBe(2)
    expect(b.other).toBeUndefined()
  })
  it('one unreadable logged row never blanks the total', () => {
    const b = buildBreakdown([{ id: 's', start_date: '2026-05-01', end_date: '2027-01-06' }], [], [{ type: 'outreach', hours: '2', date: '2026-11-01' }, { type: 'outreach', hours: '', date: '2026-11-02' }])
    expect(b.s.total).toBe(2)
  })
})

describe('logged hours bounds match the form', async () => {
  const { validLoggedHours } = await import('../src/hoursUtils.js')
  it('refuses under a quarter hour, over a day, and junk', () => {
    for (const h of [0.1, 0, -1, 24.5, NaN]) expect(validLoggedHours(h)).toBe(false)
  })
  it('accepts the bounds themselves (positive control)', () => {
    for (const h of [0.25, 1.5, 24]) expect(validLoggedHours(h)).toBe(true)
  })
})
