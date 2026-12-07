// The match simulator's live scoring (ledger 0039), held to the 2026 REBUILT
// manual: 1 point per FUEL in an active HUB, 0 in an inactive one, the 3 s of
// assessment after a HUB deactivates (6.5), the 3 s warning pulse (5.4), AUTO
// LEVEL 1 15, fouls 5 and 15 to the other alliance, and the RP thresholds.
// Every "does not count" assertion is paired with the same tap counting on the
// other alliance or a moment earlier, so a function that counts nothing fails.
import { describe, expect, it } from 'vitest'
import { hubCounts, hubCountdown, phaseKeyAt, summarize, pointsFrom, rpProgress, rowPoints, simTrend, tallyColumns, SCORE_RULES, SCORED_PHASES, MATCH_SECONDS, START_FROM, matchState } from '../src/matchSim.js'

// Elapsed seconds at the start of each phase: AUTO 0, pause 20, TRANSITION 23,
// SHIFT 1 33, SHIFT 2 58, SHIFT 3 83, SHIFT 4 108, END GAME 133, end 163.
describe('which FUEL scores', () => {
  it('red inactive first: a ball in SHIFT 1 is wasted for red and scores for blue', () => {
    expect(hubCounts(45, 'red', 'red')).toBe(false)
    expect(hubCounts(45, 'blue', 'red')).toBe(true)
  })
  it('the 3 s after the HUB goes inactive still count (6.5), the 4th second does not', () => {
    expect(hubCounts(35.9, 'red', 'red')).toBe(true) // TRANSITION ended at 33
    expect(hubCounts(36.1, 'red', 'red')).toBe(false)
  })
  it('FUEL in the field pause after AUTO is AUTO FUEL and scores for both', () => {
    expect(phaseKeyAt(21)).toBe('auto')
    expect(hubCounts(21, 'red', 'red')).toBe(true)
    expect(hubCounts(21, 'blue', 'red')).toBe(true)
  })
  it('END GAME scores for both; nothing after the 3 s past the end', () => {
    expect(hubCounts(150, 'red', 'blue')).toBe(true)
    expect(hubCounts(MATCH_SECONDS + 4, 'red', 'blue')).toBe(false)
  })
})

describe('the HUB countdown', () => {
  it('in AUTO with our HUB inactive first, it closes at the end of TRANSITION (33 s in)', () => {
    const c = hubCountdown(10, 'red', 'red')
    expect(c).toMatchObject({ active: true, warn: false })
    expect(c.changeIn).toBeCloseTo(23)
  })
  it('the warning pulse runs the last 3 s before it closes, not before', () => {
    expect(hubCountdown(30.5, 'red', 'red').warn).toBe(true)
    expect(hubCountdown(29.5, 'red', 'red').warn).toBe(false)
  })
  it('an inactive HUB counts down to opening, with no warning', () => {
    const c = hubCountdown(50, 'red', 'red')
    expect(c.active).toBe(false)
    expect(c.changeIn).toBeCloseTo(8)
    expect(c.warn).toBe(false)
  })
  it('from SHIFT 4 into END GAME: an inactive HUB opens; an active one never closes again', () => {
    expect(hubCountdown(120, 'blue', 'red').active).toBe(false) // red first: blue inactive in 2 and 4
    expect(hubCountdown(120, 'blue', 'red').changeIn).toBeCloseTo(13)
    expect(hubCountdown(120, 'red', 'red')).toMatchObject({ active: true, changeIn: null, warn: false })
  })
})

describe('summarize', () => {
  const taps = [
    { t: 3, k: 'fuel' }, { t: 5, k: 'fuel' }, { t: 21, k: 'fuel' }, // AUTO 3
    { t: 40, k: 'fuel' }, { t: 41, k: 'hp' }, // SHIFT 1, red inactive: wasted
    { t: 59, k: 'fuel' }, { t: 60, k: 'fuel' }, { t: 62, k: 'hp' }, { t: 63, k: 'feed' }, // SHIFT 2 active
    { t: 70, k: 'minor' }, { t: 140, k: 'major' }, { t: 141, k: 'fuel' },
  ]
  it('files each tap in its phase and splits scored from wasted by the HUB state', () => {
    const s = summarize(taps, { alliance: 'red', inactiveFirst: 'red', autoTower: 'level1', tower: 'level2' })
    expect(s.phases.map((p) => p.key)).toEqual(SCORED_PHASES.map((p) => p.key))
    const by = Object.fromEntries(s.phases.map((p) => [p.key, p]))
    expect(by.auto).toMatchObject({ fuel: 3, wasted: 0, ourHub: 'active' })
    expect(by.shift1).toMatchObject({ fuel: 0, wasted: 1, hp: 0, hpWasted: 1, ourHub: 'inactive' })
    expect(by.shift2).toMatchObject({ fuel: 2, hp: 1, feed: 1, minor: 1, ourHub: 'active' })
    expect(by.endgame).toMatchObject({ fuel: 1, major: 1 })
    expect(s.totals).toMatchObject({ autoFuel: 3, teleopFuel: 3, fuel: 6, wasted: 1, hp: 1, hpWasted: 1, feed: 1, minor: 1, major: 1 })
    // 3 + 3 + 1 FUEL, AUTO LEVEL 1 15, LEVEL 2 20; fouls 5 + 15 to them
    expect(s.points).toMatchObject({ ours: 42, toThem: 20, autoTower: 15, tower: 20 })
  })
  it('the same taps on the other HUB order turn SHIFT 1 into scoring (positive control)', () => {
    const s = summarize(taps, { alliance: 'red', inactiveFirst: 'blue' })
    const by = Object.fromEntries(s.phases.map((p) => [p.key, p]))
    expect(by.shift1).toMatchObject({ fuel: 1, wasted: 0, hp: 1, ourHub: 'active' })
    // SHIFT 2 began at 58: the balls at 59 and 60 are inside the 3 s of assessment, the human player's at 62 is not
    expect(by.shift2).toMatchObject({ fuel: 2, wasted: 0, hp: 0, hpWasted: 1, ourHub: 'inactive' })
  })
  it('no taps is all zero, and the columns carry the breakdown for saving', () => {
    const s = summarize([], {})
    expect(s.points.ours).toBe(0)
    const c = tallyColumns(summarize(taps, { alliance: 'red', inactiveFirst: 'red' }))
    expect(c).toMatchObject({ auto_fuel: 3, teleop_fuel: 3, fuel_wasted: 2, hp_scored: 1, hp_fed: 1, fouls_minor: 1, fouls_major: 1 })
    expect(c.phases).toHaveLength(7)
  })
})

describe('points, RP and trends', () => {
  it('reads the manual values', () => {
    expect(SCORE_RULES).toMatchObject({ fuel: 1, autoTowerLevel1: 15, minorFoul: 5, majorFoul: 15 })
    expect(pointsFrom({ autoFuel: 10, teleopFuel: 40, hp: 5, autoTower: 'level1', tower: 'level3', minor: 2, major: 1 })).toMatchObject({ ours: 100, toThem: 25 })
    expect(pointsFrom({ autoFuel: null, teleopFuel: '', tower: 'failed' }).ours).toBe(0)
  })
  it('RP progress: met at the threshold, not one below', () => {
    expect(rpProgress(100, 49).map((r) => r.met)).toEqual([true, false, false])
    expect(rpProgress(99, 50).map((r) => r.met)).toEqual([false, false, true])
  })
  it('a saved row before 0055 still scores from its FUEL and TOWER', () => {
    expect(rowPoints({ auto_fuel: 4, teleop_fuel: 6, tower: 'level1' }).ours).toBe(20)
  })
  it('trend is oldest first and leaves gaps where nobody counted', () => {
    const t = simTrend([
      { id: 'b', started_at: '2026-11-02T10:00:00Z', auto_fuel: 5, teleop_fuel: 15, fuel_wasted: 5, hp_scored: 3, fouls_minor: 1, fouls_major: 0, tower: 'level1' },
      { id: 'a', started_at: '2026-11-01T10:00:00Z', auto_fuel: null, teleop_fuel: null, tower: null },
    ])
    expect(t.map((x) => x.id)).toEqual(['a', 'b'])
    expect(t[0]).toMatchObject({ points: null, fuel: null, accuracy: null, hp: null, fouls: null })
    expect(t[1]).toMatchObject({ points: 33, fuel: 20, wasted: 5, accuracy: 0.8, hp: 3, fouls: 5 })
  })
})

describe('passes and drills (ledger 0039)', () => {
  it('a pass is counted in its phase and scores nothing, against a FUEL at the same moment that scores 1', () => {
    const p = summarize([{ t: 60, k: 'pass' }], { alliance: 'red', inactiveFirst: 'red' })
    const f = summarize([{ t: 60, k: 'fuel' }], { alliance: 'red', inactiveFirst: 'red' })
    expect(p.totals.pass).toBe(1)
    expect(p.phases.find((x) => x.key === 'shift2').pass).toBe(1)
    expect(p.points.ours).toBe(0)
    expect(f.points.ours).toBe(1)
    expect(tallyColumns(p).phases.find((x) => x.key === 'shift2').pass).toBe(1)
  })
  it('the TELEOP drill starts at TRANSITION on 2:20, the END GAME drill on 0:30; the full match on AUTO 0:20', () => {
    expect(START_FROM.auto).toBe(0)
    expect(matchState(START_FROM.auto).phase.key).toBe('auto')
    expect(matchState(START_FROM.teleop)).toMatchObject({ phase: { key: 'transition' }, periodClock: 140 })
    expect(matchState(START_FROM.endgame)).toMatchObject({ phase: { key: 'endgame' }, periodClock: 30 })
  })
})
