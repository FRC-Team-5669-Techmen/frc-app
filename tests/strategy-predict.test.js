// Match strategy predictions (ledger 0046): src/strategy/predict.js.
// Hand-built events whose answers are known without the module, each with a
// positive control (the same fixture turned around must change the answer).
import { describe, it, expect } from 'vitest'
import {
  bonusOutlook, bonusSamples, expectedPoints, matchKeyOf, matchLabel, ourMatches, predictAlliance, predictMatch,
  projectRanking, qualNumber, ratingMap, scoreSpread, strategyOutlook, winChance,
} from '../src/strategy/predict.js'

const row = (id, points, reliability = 100, extra = {}) => ({ id, points, reliability, fuel: points * 0.8, ...extra })
const qm = (n, red, blue, rs = null, bs = null, rrp = null, brp = null) => ({
  key: `2026test_qm${n}`, level: 'qm', red: { teams: red, score: rs, rp: rrp }, blue: { teams: blue, score: bs, rp: brp },
})

describe('match keys', () => {
  it('reads TBA keys for people', () => {
    expect(matchKeyOf('2026cabl_qm12')).toBe('qm12')
    expect(matchKeyOf('qm7')).toBe('qm7')
    expect(matchLabel('2026cabl_qm12')).toBe('Q12')
    expect(matchLabel('sf1m2')).toBe('SF1-2')
    expect(qualNumber('2026cabl_qm33')).toBe(33)
    expect(qualNumber('f1m1')).toBe(null)
  })
})

describe('expected points and alliances', () => {
  it('a robot is its pick board points times reliability', () => {
    expect(expectedPoints(row(1, 40, 75))).toBe(30)
    expect(expectedPoints(row(1, 40))).toBe(40)
    expect(expectedPoints({ id: 1 })).toBe(null)
  })
  it('an alliance is the sum of its three; an unknown robot counts as the event average', () => {
    const r = ratingMap([row(1, 10), row(2, 20), row(3, 30), row(4, 40)])
    expect(predictAlliance([1, 2, 3], r)).toMatchObject({ score: 60, unknown: 0 })
    // 99 has no row: average of the known four is 25.
    expect(predictAlliance([1, 2, 99], r)).toMatchObject({ score: 55, unknown: 1 })
  })
})

describe('win chance', () => {
  it('is half at a tie, rises with the lead, and is symmetric', () => {
    expect(winChance(0, 20)).toBeCloseTo(0.5, 6)
    expect(winChance(20, 20)).toBeGreaterThan(0.7)
    expect(winChance(20, 20) + winChance(-20, 20)).toBeCloseTo(1, 6)
    // One alliance spread of lead, spread sqrt(2)*sd: Phi(1/sqrt2) = 0.7602.
    expect(winChance(20, 20)).toBeCloseTo(0.7602, 3)
  })
  it('is clamped to 2 and 98 percent', () => {
    expect(winChance(1000, 10)).toBe(0.98)
    expect(winChance(-1000, 10)).toBe(0.02)
    expect(winChance(NaN, 10)).toBe(null)
  })
  it('predictMatch: the stronger alliance is favored, and swapping sides swaps the chance', () => {
    const r = ratingMap([row(1, 50), row(2, 50), row(3, 50), row(4, 10), row(5, 10), row(6, 10)])
    const a = predictMatch(qm(1, [1, 2, 3], [4, 5, 6]), r, { sd: 20 })
    const b = predictMatch(qm(1, [4, 5, 6], [1, 2, 3]), r, { sd: 20 })
    expect(a.redWins).toBeGreaterThan(0.9)
    expect(b.redWins).toBeCloseTo(1 - a.redWins, 6)
  })
})

describe('spread and bonus RP', () => {
  it('before 8 alliances have played the spread is estimated, after it is measured', () => {
    const r = ratingMap([row(1, 30), row(2, 30), row(3, 30), row(4, 30), row(5, 30), row(6, 30)])
    const few = [qm(1, [1, 2, 3], [4, 5, 6], 90, 90)]
    expect(scoreSpread(few, r)).toMatchObject({ measured: false, sd: 22.5 })
    // Every alliance predicted 90; scores alternate 70 and 110: RMS miss 20.
    const many = Array.from({ length: 6 }, (_, i) => qm(i + 1, [1, 2, 3], [4, 5, 6], 70, 110))
    expect(scoreSpread(many, r)).toMatchObject({ measured: true, sd: 20, n: 12 })
  })
  it('bonus RP is total RP minus the win part, read near the predicted score', () => {
    const played = [
      qm(1, [1, 2, 3], [4, 5, 6], 200, 100, 4, 0), // red won and earned 1 bonus
      qm(2, [1, 2, 3], [4, 5, 6], 100, 210, 0, 5), // blue won and earned 2
    ]
    const s = bonusSamples(played)
    expect(s).toEqual(expect.arrayContaining([{ score: 200, bonus: 1 }, { score: 100, bonus: 0 }, { score: 210, bonus: 2 }]))
    // Twelve alliances: those near 200 earned 1 bonus, those near 100 none.
    const many = [...Array.from({ length: 6 }, (_, i) => ({ score: 195 + i, bonus: 1 })), ...Array.from({ length: 6 }, (_, i) => ({ score: 95 + i, bonus: 0 }))]
    expect(bonusOutlook(many, 200)).toMatchObject({ expected: 1, chance: 1, n: 6 })
    expect(bonusOutlook(many, 100)).toMatchObject({ expected: 0, chance: 0, n: 6 })
    expect(bonusOutlook([], 100)).toBe(null)
  })
})

describe('our matches and must win', () => {
  // Twelve teams, 5669 near the captain line. Strengths are known, so the
  // projected ranking is known without the module.
  const rows = [row(5669, 30), ...Array.from({ length: 11 }, (_, i) => row(100 + i, 10 + i * 4))]
  it('lists our matches in order with color, partners and the result once played', () => {
    const ms = [qm(3, [5669, 100, 101], [102, 103, 104]), qm(1, [105, 106, 107], [5669, 108, 109], 50, 80)]
    const list = ourMatches(ms, 5669)
    expect(list.map(o => o.key)).toEqual(['qm1', 'qm3'])
    expect(list[0]).toMatchObject({ color: 'blue', partners: [108, 109], played: true, result: { ours: 80, theirs: 50, won: 'W' } })
    expect(list[1]).toMatchObject({ color: 'red', opponents: [102, 103, 104], played: false, result: null })
  })
  it('a match whose result decides the captain line is Must win; the same match with a wide line is not', () => {
    // One unplayed match per team, 5669 against the field average.
    const teams = rows.map(r => r.id)
    const matches = [
      qm(1, [5669, 100, 101], [102, 103, 104]),
      qm(2, [105, 106, 107], [108, 109, 110]),
    ]
    const tight = strategyOutlook({ matches, rows, ourTeam: 5669, captains: 3 })
    const o = tight.list[0]
    expect(o.rankIfWin).toBeLessThanOrEqual(3)
    expect(o.rankIfLoss).toBeGreaterThan(3)
    expect(o.flag).toBe('must')
    // Positive control: with every team a captain, nothing is must win.
    const wide = strategyOutlook({ matches, rows, ourTeam: 5669, captains: teams.length })
    expect(wide.list[0].flag).not.toBe('must')
  })
  it('a played match carries no flag, and swing is a close call', () => {
    const even = [row(5669, 30), row(1, 30), row(2, 30), row(3, 30), row(4, 30), row(5, 30)]
    const out = strategyOutlook({ matches: [qm(1, [5669, 1, 2], [3, 4, 5], 90, 80), qm(2, [5669, 1, 2], [3, 4, 5])], rows: even, ourTeam: 5669, captains: 0 })
    expect(out.list[0].flag).toBe(null)
    expect(out.list[1].chance).toBeCloseTo(0.5, 6)
    expect(out.list[1].flag).toBe('swing')
  })
  it('projectRanking: forcing a winner moves its teams up', () => {
    const r = ratingMap(rows)
    const m = [qm(1, [5669, 100, 101], [108, 109, 110])]
    const win = projectRanking(m, r, { sd: 20 }, [], new Map([['qm1', 'red']]))
    const loss = projectRanking(m, r, { sd: 20 }, [], new Map([['qm1', 'blue']]))
    expect(win.find(x => x.team === 5669).avgRp).toBe(3)
    expect(loss.find(x => x.team === 5669).avgRp).toBe(0)
  })
})
