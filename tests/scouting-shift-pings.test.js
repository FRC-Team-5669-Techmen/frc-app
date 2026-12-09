// Ledger 0037, migration 0053: scouts hear when their scouting shift is about
// to start and when it ends, counted in matches. Every "no ping" below is
// paired with a ping on the same fixture, and the webhook's refusals with an
// accepted push.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  PING_LEAD, PING_LEAD_MIN, PING_LEAD_MAX, END_WINDOW, shiftGap, leadOf,
  memberShifts, shiftPing, duePings, fieldReport, stationFor, firstJob, pingText,
} from '../src/scouting/shiftPings.js'
import handler, { pushTarget } from '../api/nexus-webhook.js'

let seq = 0
const asg = (assignee, team, match, payload = {}) => ({ id: `a${++seq}`, kind: 'assignment', team_number: team, match_key: match, payload: { assignee, status: 'assigned', ...payload } })
// The same fixture as 0053_scout_shift_pings_rls_test.sql: S scouts Q5 to Q8
// (four key spellings), Q13 and Q21; T super scouts Q6's red alliance and has
// a cancelled robot in Q20.
const records = [
  asg('S', 254, '2026cabl_qm5'), asg('S', 1678, 'qm6'), asg('S', 973, 'Q7'), asg('S', 118, '8'),
  asg('S', 2056, 'qm13'), asg('S', 4414, 'qm21'),
  asg('T', 4414, 'qm6', { role: 'super', alliance: 'red', teams: [4414, 1538, 5669] }),
  asg('T', 604, 'qm20', { status: 'cancelled' }),
  { id: 'o1', kind: 'observation', team_number: 254, match_key: 'qm9', payload: { assignee: 'S' } },
]

describe('the rule matches the SQL in 0053', () => {
  const sql = readFileSync('supabase/migrations/0053_scout_shift_pings.sql', 'utf8')
  it('lead 2 by default, 1 to 4 allowed, an end window of 2 and a gap of lead + 2', () => {
    expect([PING_LEAD, PING_LEAD_MIN, PING_LEAD_MAX, END_WINDOW]).toEqual([2, 1, 4, 2])
    expect(sql).toContain('ping_lead integer not null default 2 check (ping_lead between 1 and 4)')
    expect(sql).toContain(`<= ev.lead + ${END_WINDOW} then 0 else 1 end`)
    expect(sql).toContain('ev.cur between sh.st - ev.lead and sh.st')
    expect(sql).toContain(`ev.cur between sh.en + 1 and sh.en + ${END_WINDOW}`)
    expect(shiftGap(2)).toBe(4)
  })
  it('a lead outside 1 to 4 falls back to 2 (positive control: 3 stays 3)', () => {
    expect([leadOf(3), leadOf(0), leadOf(5), leadOf(null), leadOf(2.5)]).toEqual([3, 2, 2, 2, 2])
  })
})

describe('shifts', () => {
  it('splits a scout\'s matches where the gap is wider than lead + 2', () => {
    expect(memberShifts(records, 'S', 2).map(s => [s.start, s.end])).toEqual([[5, 8], [13, 13], [21, 21]])
    // A wider lead joins Q8 and Q13 (gap 5 <= 4 + 2): the gap follows the lead.
    expect(memberShifts(records, 'S', 4).map(s => [s.start, s.end])).toEqual([[5, 13], [21, 21]])
  })
  it('a cancelled assignment and an observation are never part of a shift', () => {
    expect(memberShifts(records, 'T', 2).map(s => [s.start, s.end])).toEqual([[6, 6]])
    expect(memberShifts(records, 'nobody', 2)).toEqual([])
  })
  it('practice and playoff keys are not shifts (positive control: qm keys are)', () => {
    const rows = [asg('P', 1, 'pm3'), asg('P', 2, 'sf1m1'), asg('P', 3, 'qm4')]
    expect(memberShifts(rows, 'P', 2).map(s => s.start)).toEqual([4])
  })
})

describe('when a ping is due (the SQL test\'s cases)', () => {
  const due = now => duePings(records, 'S', now, 2).map(d => d.key)
  it('start: from 2 matches ahead through the first match, never earlier', () => {
    expect(due(2)).toEqual([])
    expect(due(3)).toEqual(['s:5'])
    expect(due(5)).toEqual(['s:5'])
    expect(due(6)).toEqual([])
  })
  it('end: the 2 matches after the last one, and nothing staler', () => {
    expect(due(9)).toEqual(['e:8'])
    expect(due(10)).toEqual(['e:8'])
    expect(due(11)).toEqual(['s:13'])
    expect(due(12)).toEqual(['s:13'])
    expect(duePings(records, 'T', 9, 2)).toEqual([])
    expect(duePings(records, 'T', 7, 2).map(d => d.key)).toEqual(['e:6'])
  })
  it('at Q19 S is pinged for Q21 and T\'s cancelled Q20 counts for nothing', () => {
    expect(due(19)).toEqual(['s:21'])
    expect(duePings(records, 'T', 19, 2)).toEqual([])
  })
  it('nothing before the field starts (positive control: Q3 pings)', () => {
    expect(shiftPing({ start: 5, end: 8 }, null, 2)).toBe(null)
    expect(shiftPing({ start: 5, end: 8 }, 0, 2)).toBe(null)
    expect(shiftPing({ start: 5, end: 8 }, 3, 2)).toBe('start')
  })
})

describe('what the field match is', () => {
  const sched = played => Array.from({ length: 6 }, (_, i) => ({ n: i + 1, red: [], blue: [], played: i < played }))
  it('the first unscored match, or one past the last so the last shift gets its done ping', () => {
    expect(fieldReport(sched(2), null)).toEqual({ match: 3, via: 'tba' })
    expect(fieldReport(sched(6), null)).toEqual({ match: 7, via: 'tba' })
  })
  it('nothing before the first score; the Nexus queue wins when it is ahead', () => {
    expect(fieldReport(sched(0), null).match).toBe(null)
    expect(fieldReport(sched(2), { onField: 4 })).toEqual({ match: 4, via: 'nexus' })
  })
})

describe('the words', () => {
  const schedule = [{ n: 5, red: [111, 254, 333], blue: [1, 2, 3], played: false }]
  const nameFor = t => (t === 254 ? 'Fixture Robotics' : '')
  const [s1, s2] = memberShifts(records, 'S', 2)
  it('names the team, its station, the shift and where to sit', () => {
    expect(stationFor(schedule, 5, 254)).toBe('Red 2')
    expect(stationFor(schedule, 5, 999)).toBe(null)
    const t = pingText('start', s1, { now: 3, lead: 2, meetAt: 'Section 104', schedule, nameFor })
    expect(t.title).toBe('Scouting in 2 matches: Q5')
    expect(t.body).toBe('First: team 254 Fixture Robotics, Red 2. Your shift is Q5 to Q8. Sit: Section 104.')
  })
  it('says now once the first match is on, and match for one', () => {
    expect(pingText('start', s1, { now: 5 }).title).toBe('Scouting now: Q5')
    expect(pingText('start', s1, { now: 4 }).title).toBe('Scouting in 1 match: Q5')
  })
  it('a super scout hears the alliance, not a team', () => {
    expect(firstJob(memberShifts(records, 'T', 2)[0])).toBe('super scout, red alliance')
  })
  it('the end ping names the next shift, or says there is none', () => {
    expect(pingText('end', s1, { next: s2 }).body).toBe('You finished Q5 to Q8. Next shift: Q13.')
    expect(pingText('end', s2, { next: null }).body).toBe('You finished Q13. No more shifts for you yet.')
  })
  it('the push text the SQL writes says the same thing', () => {
    const sql = readFileSync('supabase/migrations/0053_scout_shift_pings.sql', 'utf8')
    for (const words of ["'Scouting now: Q'", "'Scouting in '", "' Sit: '", "'Scouting shift done'", "'You finished '", "'Next shift: Q'", "'No more shifts for you yet.'"]) expect(sql).toContain(words)
    expect(sql).not.toMatch(/[\u2013\u2014]/)
  })
})

function res() {
  const r = { code: 0, body: '', headers: {} }
  r.setHeader = (k, v) => { r.headers[k] = v }
  r.status = c => { r.code = c; return r }
  r.send = b => { r.body = JSON.parse(b); return r }
  return r
}
const nexusBody = { eventKey: '2026CABL', dataAsOfTime: 1, nowQueuing: 'Qualification 14', matches: [{ label: 'Qualification 12', status: 'On field' }, { label: 'Qualification 13', status: 'On deck' }] }
const env = { NEXUS_WEBHOOK_TOKEN: 'secret-token', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'srv' }

describe('the Nexus webhook (api/nexus-webhook.js)', () => {
  it('reads the event key and the qualification match on the field', () => {
    expect(pushTarget(nexusBody)).toEqual({ key: '2026cabl', match: 12 })
    expect(pushTarget({ ...nexusBody, matches: [{ label: 'Playoff 3', status: 'On field' }] })).toBe(null)
    expect(pushTarget({ ...nexusBody, eventKey: 'cabl' })).toBe(null)
  })
  it('moves the field with the right token, through the service-role function', async () => {
    const calls = []
    const makeClient = (url, key) => ({ rpc: async (fn, args) => { calls.push({ url, key, fn, args }); return { data: 1, error: null } } })
    const r = res()
    await handler({ method: 'POST', headers: { 'nexus-token': 'secret-token' }, body: JSON.stringify(nexusBody) }, r, { env, makeClient })
    expect(r.code).toBe(200)
    expect(r.body).toEqual({ ok: true, event_key: '2026cabl', on_field: 12, moved: 1 })
    expect(calls).toEqual([{ url: env.SUPABASE_URL, key: 'srv', fn: 'scouting_field_push', args: { p_key: '2026cabl', p_match: 12, p_via: 'nexus' } }])
  })
  it('refuses a wrong or missing token and never touches the database', async () => {
    let touched = 0
    const makeClient = () => { touched++; return { rpc: async () => ({ data: 1, error: null }) } }
    for (const headers of [{ 'nexus-token': 'secret-tokem' }, {}, { 'nexus-token': '' }]) {
      const r = res()
      await handler({ method: 'POST', headers, body: nexusBody }, r, { env, makeClient })
      expect(r.code).toBe(401)
    }
    expect(touched).toBe(0)
  })
  it('is off until the token is set, and POST only', async () => {
    const r1 = res(); await handler({ method: 'POST', headers: { 'nexus-token': 'x' }, body: nexusBody }, r1, { env: {} })
    expect(r1.code).toBe(503)
    const r2 = res(); await handler({ method: 'GET', headers: {} }, r2, { env })
    expect(r2.code).toBe(405)
  })
  it('answers 200 to an authenticated push even when the database fails, so Nexus keeps the webhook on', async () => {
    const makeClient = () => ({ rpc: async () => ({ data: null, error: { message: 'boom' } }) })
    const r = res()
    await handler({ method: 'POST', headers: { 'nexus-token': 'secret-token' }, body: nexusBody }, r, { env, makeClient })
    expect(r.code).toBe(200)
    expect(r.body.ok).toBe(false)
    const r2 = res()
    await handler({ method: 'POST', headers: { 'nexus-token': 'secret-token' }, body: { ...nexusBody, matches: [] } }, r2, { env, makeClient })
    expect(r2.code).toBe(200)
    expect(r2.body.moved).toBe(0)
  })
})
