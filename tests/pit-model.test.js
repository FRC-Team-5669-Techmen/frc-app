// The pit display's numbers (src/pit/model.js, ledger 0045). Each rule is
// driven both ways on the same fixture: what must show beside what must not.
import { describe, it, expect } from 'vitest'
import {
  alliancePrediction, cardTags, clockText, countdown, freshness, marginSpread, matchLabel, matchSort, nextBattery, nextMatch,
  normalCdf, ourSchedule, pickPitEvent, rankings, record, schedulePace, teamCard, winChance, CYCLE_MINUTES, QUEUE_LEAD_MATCHES,
} from '../src/pit/model.js'
import { compactMatches } from '../src/scouting/pickRank.js'

const m = (key, red, blue, rs = null, bs = null) => ({ key, level: /qm/.test(key) ? 'qm' : 'po', red: { teams: red, score: rs, rp: null }, blue: { teams: blue, score: bs, rp: null } })
const MATCHES = [
  m('2026x_qm1', [5669, 1, 2], [3, 4, 5], 100, 80),
  m('2026x_qm2', [3, 4, 6], [5669, 7, 8], 90, 90),
  m('2026x_qm3', [1, 2, 3], [4, 5, 6], 70, 60),
  m('2026x_qm4', [9, 10, 11], [5669, 12, 13], 50, 120),
  m('2026x_qm5', [5669, 3, 9], [1, 4, 10]),
  m('2026x_qm9', [2, 5, 6], [5669, 11, 1]),
  m('2026x_sf1m1', [5669, 3, 4], [1, 2, 6]),
]
const MIN = 60e3

describe('labels and order', () => {
  it('labels every key form, sorts quals before playoffs before finals', () => {
    expect(['qm12', '2026cabl_qm7', 'sf3m1', 'f1m2', 'pm4'].map(matchLabel)).toEqual(['Q12', 'Q7', 'Playoff 3', 'Final 2', 'Practice 4'])
    expect(['f1m1', 'sf2m1', 'qm10', 'qm2'].sort((a, b) => matchSort(a) - matchSort(b))).toEqual(['qm2', 'qm10', 'sf2m1', 'f1m1'])
  })
})

describe('our schedule, next match and record', () => {
  const ours = ourSchedule(MATCHES, 5669)
  it('lists only our matches, with alliance, station, partners and opponents', () => {
    expect(ours.map(x => x.label)).toEqual(['Q1', 'Q2', 'Q4', 'Q5', 'Q9', 'Playoff 1'])
    expect(ours.find(x => x.label === 'Q2')).toMatchObject({ alliance: 'blue', station: 1, partners: [7, 8], opponents: [3, 4, 6], result: 'T' })
    // Negative control: a match we are not in never appears.
    expect(ours.some(x => x.label === 'Q3')).toBe(false)
    expect(ourSchedule(MATCHES, 4242)).toEqual([])
  })
  it('the next match is the first unplayed one; with all played there is none', () => {
    expect(nextMatch(ours).label).toBe('Q5')
    expect(nextMatch(ours.filter(x => x.played))).toBe(null)
  })
  it('record counts played qualifications only', () => {
    expect(record(ours)).toEqual({ w: 2, l: 0, t: 1, played: 3 })
  })
  it('rankings rank by average RP and carry us', () => {
    const r = rankings(MATCHES)
    expect(r[0].rank).toBe(1)
    expect(r.find(x => x.team === 5669)).toMatchObject({ n: 3 })
    expect(r.map(x => x.rank)).toEqual(r.map((_, i) => i + 1))
  })
  it('reads the app feed shape through compactMatches', () => {
    const feed = [{ key: '2026x_qm1', alliances: { red: { teams: [5669, 1, 2], score: 10 }, blue: { teams: [3, 4, 5], score: -1 } } }]
    const o = ourSchedule(compactMatches(feed))
    expect(o[0]).toMatchObject({ label: 'Q1', alliance: 'red', played: false })
  })
})

describe('countdown', () => {
  const now = Date.parse('2026-10-13T10:00:00Z')
  const next = nextMatch(ourSchedule(MATCHES))
  it('uses the Nexus estimated queue time when there is one', () => {
    const c = countdown(next, { nexusMatches: [{ label: 'Qualification 5', status: 'Queuing soon', times: { estimatedQueueTime: now + 12 * MIN } }], fieldMatch: 3, now })
    expect(c).toMatchObject({ phase: 'queue_in', ms: 12 * MIN, away: 2, source: 'nexus' })
    expect(clockText(c.ms)).toBe('12:00')
  })
  it('without Nexus times estimates from matches away, and says it is an estimate', () => {
    const c = countdown(next, { fieldMatch: 1, now })
    expect(c).toMatchObject({ phase: 'estimate', away: 4, source: 'estimate', ms: (4 - QUEUE_LEAD_MATCHES) * CYCLE_MINUTES * MIN })
  })
  it('says queue now, on deck and on the field from the queue', () => {
    expect(countdown(next, { nexusMatches: [{ label: 'Qualification 5', status: 'Now queuing', times: {} }], fieldMatch: 3, now }).phase).toBe('queuing')
    expect(countdown(next, { nexusMatches: [{ label: 'Qualification 5', status: 'On deck', times: {} }], fieldMatch: 4, now }).phase).toBe('on_deck')
    expect(countdown(next, { fieldMatch: 5, now }).phase).toBe('on_field')
    expect(countdown(next, { fieldMatch: 2, nowQueuing: 5, now }).phase).toBe('queuing')
    // Negative control: a different match queuing is not ours.
    expect(countdown(next, { nexusMatches: [{ label: 'Qualification 4', status: 'Now queuing', times: {} }], fieldMatch: 3, now }).phase).toBe('estimate')
  })
  it('with no match and no field says nothing', () => {
    expect(countdown(null, { now }).phase).toBe('none')
    expect(countdown(next, { now })).toMatchObject({ phase: 'none', ms: null })
    expect(clockText(null)).toBe('--')
    expect(clockText(3_720_000)).toBe('1:02:00')
  })
  it('schedule pace: minutes behind or ahead, from Nexus, null without times', () => {
    const at = t => ({ scheduledStartTime: t, estimatedStartTime: t + 6 * MIN })
    expect(schedulePace([{ label: 'Qualification 3', status: 'Completed', times: at(0) }, { label: 'Qualification 4', status: 'Queuing soon', times: at(MIN) }])).toBe(6)
    expect(schedulePace([{ label: 'Qualification 4', status: 'Queuing soon', times: { scheduledStartTime: 10 * MIN, estimatedStartTime: 7 * MIN } }])).toBe(-3)
    expect(schedulePace([{ label: 'Qualification 4', times: {} }])).toBe(null)
  })
})

describe('prediction and win chance', () => {
  const values = new Map([[5669, 40], [3, 30], [9, 20], [1, 25], [4, 25], [10, 10]])
  const valueOf = t => values.get(t) ?? null
  it('sums known robots; one unknown robot counts as the known average; one known is no prediction', () => {
    expect(alliancePrediction([5669, 3, 9], valueOf)).toMatchObject({ points: 90, known: 3, unknown: [] })
    expect(alliancePrediction([5669, 3, 77], valueOf)).toMatchObject({ points: 105, known: 2, unknown: [77] })
    expect(alliancePrediction([5669, 77, 78], valueOf).points).toBe(null)
  })
  it('normal CDF and win chance are symmetric and ordered', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6)
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3)
    const a = winChance(90, 60, 25), b = winChance(60, 90, 25)
    expect(a).toBeGreaterThan(0.8)
    expect(a + b).toBeCloseTo(1, 6)
    expect(winChance(90, null, 25)).toBe(null)
    expect(winChance(90, 60, 0)).toBe(null)
  })
  it('margin spread falls back with few rated matches and learns from the event with enough', () => {
    const few = marginSpread(MATCHES, valueOf)
    expect(few.source).toBe('fallback')
    expect(few.sigma).toBeGreaterThanOrEqual(10)
    const many = Array.from({ length: 10 }, (_, i) => m(`2026x_qm${i + 1}`, [5669, 3, 9], [1, 4, 10], 90 + (i % 2 ? 20 : -20), 60))
    const s = marginSpread(many, valueOf)
    expect(s).toMatchObject({ source: 'event', n: 10 })
    expect(s.sigma).toBeCloseTo(20, 6)
  })
})

describe('freshness', () => {
  const now = Date.parse('2026-10-13T10:00:00Z')
  it('live, stale, old and none', () => {
    expect(freshness(new Date(now - 10e3).toISOString(), now)).toMatchObject({ level: 'live', text: 'just now' })
    expect(freshness(now - 5 * MIN, now)).toMatchObject({ level: 'stale', text: '5 min ago' })
    expect(freshness(now - 3 * 3600e3, now)).toMatchObject({ level: 'old', text: '3 h ago' })
    expect(freshness(null, now)).toMatchObject({ level: 'none', text: 'No data yet' })
  })
})

describe('next battery', () => {
  const b = (label, o = {}) => ({ id: label, label, status: 'competition', charge_state: 'charged', check: false, matchReady: true, good: false, reasons: [], ...o })
  it('takes the first match-ready battery (the board already puts Good first)', () => {
    const r = nextBattery([b('B07', { good: true }), b('B02')])
    expect(r).toMatchObject({ warn: false, ready: 2, why: 'Good and charged' })
    expect(r.pick.label).toBe('B07')
  })
  it('falls back to a charged practice battery, then a flagged one, with a warning; never a retired one', () => {
    expect(nextBattery([b('B01', { status: 'practice', matchReady: false })]).pick.label).toBe('B01')
    const flagged = nextBattery([b('B03', { check: true, matchReady: false, reasons: ['Brownout in the last 3 runs'] })])
    expect(flagged).toMatchObject({ warn: true })
    expect(flagged.why).toContain('Brownout')
    expect(nextBattery([b('B09', { status: 'retired' })]).pick).toBe(null)
    expect(nextBattery([b('B04', { charge_state: 'charging', matchReady: false }), b('B05', { charge_state: 'in_robot', matchReady: false })])).toMatchObject({ pick: null, charging: 1 })
  })
})

describe('team cards', () => {
  it('rounds the board row and keeps unknowns as null', () => {
    const c = teamCard({ id: 254, name: 'Cheesy', value: 41.6, fuel: 30.2, tower: 20.4, data: { source: 'event' }, reasons: ['41 pts a match over 6 matches', 'climbed 5 of 6', 'x'], signals: { troubleN: 3, troubleBad: 2, defense: 0.8, matches: 3 } })
    expect(c).toMatchObject({ team: 254, points: 42, fuel: 30, tower: 20, trouble: 67, defense: 4, scouted: 3 })
    expect(c.reasons).toHaveLength(2)
    expect(cardTags(c).map(t => t.text)).toEqual(['Broke down 67%', 'Defense 4/5'])
    const none = teamCard(undefined, 9999)
    expect(none).toMatchObject({ team: 9999, points: null, fuel: null, trouble: null, scouted: 0 })
    expect(cardTags(none).map(t => t.text)).toEqual(['Not scouted yet'])
  })
})

describe('which competition /pit opens', () => {
  const D = 864e5, now = Date.parse('2026-10-13T18:00:00Z')
  const e = (id, start, days = 1) => ({ id, starts_at: new Date(now + start * D).toISOString(), ends_at: new Date(now + (start + days) * D).toISOString() })
  it('running first, then the next, then the latest past', () => {
    expect(pickPitEvent([e('past', -30), e('now', -0.2), e('soon', 10)], now).id).toBe('now')
    expect(pickPitEvent([e('past', -30), e('soon', 10), e('later', 40)], now).id).toBe('soon')
    expect(pickPitEvent([e('old', -60), e('past', -30)], now).id).toBe('past')
    expect(pickPitEvent([], now)).toBe(null)
  })
})
