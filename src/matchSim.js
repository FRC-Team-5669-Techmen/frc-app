// The 2026 REBUILT match clock (ledger 0017, part D3). Pure: the simulator
// page renders it and tests/match-sim.test.js holds it to the manual.
//
// SOURCE, verified 2026-10-23 against the 2026 Game Manual (Table 6-2,
// firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf):
//   AUTO 20 s (0:20 to 0:00); TELEOP: TRANSITION SHIFT 10 s (2:20 to 2:10),
//   SHIFT 1 to 4 25 s each (2:10 to 1:45, 1:45 to 1:20, 1:20 to 0:55,
//   0:55 to 0:30), END GAME 30 s (0:30 to 0:00). Total 2:40.
// HUBS (6.4.1): both active in AUTO and the TRANSITION SHIFT. "The ALLIANCE
//   that scores the most FUEL during AUTO will have their HUB set to inactive
//   for SHIFT 1"; status alternates each shift; a tie is broken at random by
//   the FMS. Both active again in END GAME. The FMS sends that alliance's
//   letter ('R' or 'B') as game data about 3 s after AUTO (WPILib 2026 Game
//   Data). So the alliance inactive first is inactive in SHIFTS 1 and 3 and
//   active in 2 and 4.
// The real field pauses between AUTO and TELEOP while AUTO is scored; the
// simulator models it as AUTO_TO_TELEOP_GAP seconds (a proposed default).

export const AUTO_TO_TELEOP_GAP = 3

export const PHASES = Object.freeze([
  { key: 'auto', label: 'AUTO', period: 'auto', seconds: 20, hubs: 'both' },
  { key: 'gap', label: 'SCORING AUTO', period: 'pause', seconds: AUTO_TO_TELEOP_GAP, hubs: 'none' },
  { key: 'transition', label: 'TRANSITION SHIFT', period: 'teleop', seconds: 10, hubs: 'both' },
  { key: 'shift1', label: 'SHIFT 1', period: 'teleop', seconds: 25, hubs: 'first-active' },
  { key: 'shift2', label: 'SHIFT 2', period: 'teleop', seconds: 25, hubs: 'first-inactive' },
  { key: 'shift3', label: 'SHIFT 3', period: 'teleop', seconds: 25, hubs: 'first-active' },
  { key: 'shift4', label: 'SHIFT 4', period: 'teleop', seconds: 25, hubs: 'first-inactive' },
  { key: 'endgame', label: 'END GAME', period: 'teleop', seconds: 30, hubs: 'both' },
])
export const MATCH_SECONDS = PHASES.reduce((n, p) => n + p.seconds, 0)
export const TELEOP_SECONDS = PHASES.filter((p) => p.period === 'teleop').reduce((n, p) => n + p.seconds, 0)

const other = (a) => (a === 'red' ? 'blue' : 'red')

/**
 * Where the match is at `elapsed` seconds since the start.
 * inactiveFirst: 'red' | 'blue', the alliance whose HUB is inactive in SHIFT 1.
 * Answers { phase, index, remainingInPhase, periodClock, done, active: { red, blue } }.
 * periodClock is the official timer: counts 0:20 down in AUTO, 2:20 down in TELEOP.
 */
export function matchState(elapsed, inactiveFirst = 'red') {
  let t = Math.max(0, elapsed)
  for (let i = 0; i < PHASES.length; i++) {
    const p = PHASES[i]
    if (t < p.seconds) {
      const remainingInPhase = p.seconds - t
      const after = PHASES.slice(i + 1).filter((x) => x.period === p.period).reduce((n, x) => n + x.seconds, 0)
      const periodClock = p.period === 'pause' ? TELEOP_SECONDS : remainingInPhase + after
      return { phase: p, index: i, remainingInPhase, periodClock, done: false, active: hubActive(p, inactiveFirst) }
    }
    t -= p.seconds
  }
  const last = PHASES[PHASES.length - 1]
  return { phase: last, index: PHASES.length, remainingInPhase: 0, periodClock: 0, done: true, active: { red: false, blue: false } }
}

export function hubActive(phase, inactiveFirst) {
  const first = inactiveFirst, second = other(inactiveFirst)
  if (phase.hubs === 'both') return { red: true, blue: true }
  if (phase.hubs === 'none') return { red: false, blue: false }
  // first-active: SHIFTS 1 and 3, where the alliance named first is INACTIVE.
  if (phase.hubs === 'first-active') return { [first]: false, [second]: true }
  return { [first]: true, [second]: false }
}

/** The alliance whose HUB goes inactive first, from AUTO FUEL; a tie is random, as the FMS does. */
export function inactiveFirstFrom(redAutoFuel, blueAutoFuel, random = Math.random) {
  if (redAutoFuel > blueAutoFuel) return 'red'
  if (blueAutoFuel > redAutoFuel) return 'blue'
  return random() < 0.5 ? 'red' : 'blue'
}

export const fmtClock = (s) => {
  const v = Math.max(0, Math.ceil(s))
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`
}

/** The cues to sound: at the start, at every phase change, 10 s before the end, and at the end. */
export function cueTimes() {
  const out = [{ at: 0, kind: 'start' }]
  let t = 0
  for (const p of PHASES.slice(0, -1)) { t += p.seconds; out.push({ at: t, kind: 'phase' }) }
  out.push({ at: MATCH_SECONDS - 10, kind: 'warning' })
  out.push({ at: MATCH_SECONDS, kind: 'end' })
  return out.sort((a, b) => a.at - b.at)
}

// TOWER points (2026 Game Manual 6.5): LEVEL 1 is 15 in AUTO and 10 in
// TELEOP; LEVEL 2 is 20 and LEVEL 3 is 30, TELEOP only.
export const TOWER_POINTS = Object.freeze({ none: 0, level1: 10, level2: 20, level3: 30, failed: 0 })

// ── Live scoring (ledger 0039) ──────────────────────────────────────────
// SOURCE, the same manual and the 2026 REBUILT cheat sheet
// (firstinspires.org/hubfs/web/volunteer/frc/2026-rebuilt-cheat-sheet.pdf):
//   FUEL in an active HUB 1 point in AUTO and TELEOP, 0 in an inactive HUB;
//   AUTO TOWER LEVEL 1 15 points (two robots at most); MINOR FOUL 5 and MAJOR
//   FOUL 15 points, credited to the OTHER alliance; RP: win 3, tie 1,
//   ENERGIZED 100 FUEL, SUPERCHARGED 360 FUEL, TRAVERSAL 50 TOWER points.
//   6.5: FUEL is still assessed for 3 s after a HUB deactivates and for up to
//   3 s after 0:00 of AUTO (processing time), so a ball that drops just after
//   the change still counts. 5.4: the HUB pulses its alliance color from 3 s
//   before it deactivates. 6.1: the HUMAN PLAYER delivers FUEL to robots or
//   scores it in the HUB from the OUTPOST.
// The page and the after-screen read only these; nothing else adds points.
export const SCORE_RULES = Object.freeze({
  fuel: 1, autoTowerLevel1: 15, minorFoul: 5, majorFoul: 15,
  graceSeconds: 3, warnSeconds: 3,
  rp: Object.freeze({ win: 3, tie: 1, energized: 100, supercharged: 360, traversal: 50 }),
})
export const AUTO_TOWER_POINTS = Object.freeze({ none: 0, level1: SCORE_RULES.autoTowerLevel1, failed: 0 })

/** The tap kinds the live pad records, each one event { t, k }. */
export const TAP_KINDS = Object.freeze({
  fuel: 'Robot FUEL into our HUB',
  hp: 'Human player FUEL into our HUB',
  feed: 'Human player FUEL to the robot',
  pass: 'Robot FUEL passed toward our alliance zone',
  minor: 'MINOR FOUL by us',
  major: 'MAJOR FOUL by us',
})

/** The phases a breakdown reports (the field pause is folded into AUTO). */
export const SCORED_PHASES = Object.freeze(PHASES.filter((p) => p.key !== 'gap'))

/** Does FUEL that drops into our HUB at `elapsed` score? Active now, or within the 3 s after it went inactive. */
export function hubCounts(elapsed, alliance, inactiveFirst) {
  if (elapsed >= MATCH_SECONDS + SCORE_RULES.graceSeconds) return false
  if (matchState(elapsed, inactiveFirst).active[alliance]) return true
  const back = elapsed - SCORE_RULES.graceSeconds
  return back >= 0 && matchState(back, inactiveFirst).active[alliance]
}

/** The phase a tap at `elapsed` belongs to: the field pause after AUTO is AUTO. */
export function phaseKeyAt(elapsed) {
  const st = matchState(Math.min(elapsed, MATCH_SECONDS - 0.001))
  return st.phase.key === 'gap' ? 'auto' : st.phase.key
}

/**
 * Our HUB right now and when it next changes (the field pause does not count
 * as a change). Answers { active, changeIn, warn } where changeIn is seconds or
 * null when nothing changes before the end, and warn is the field's 3 s pulse
 * before a deactivation.
 */
export function hubCountdown(elapsed, alliance, inactiveFirst) {
  const st = matchState(elapsed, inactiveFirst)
  if (st.done) return { active: false, changeIn: null, warn: false }
  const stateOf = (p) => hubActive(p, inactiveFirst)[alliance]
  const nowPhase = st.phase.key === 'gap' ? PHASES[0] : st.phase
  const active = stateOf(nowPhase)
  let t = st.remainingInPhase
  for (let i = st.index + 1; i < PHASES.length; i++) {
    const p = PHASES[i]
    if (p.key !== 'gap' && stateOf(p) !== active) return { active, changeIn: t, warn: active && t <= SCORE_RULES.warnSeconds }
    t += p.seconds
  }
  return { active, changeIn: null, warn: false }
}

const blankPhase = (p) => ({ key: p.key, label: p.label, fuel: 0, wasted: 0, hp: 0, hpWasted: 0, feed: 0, pass: 0, minor: 0, major: 0 })

/**
 * The whole match from the taps. events: [{ t, k }] with k one of TAP_KINDS.
 * Answers { phases, totals, points, rp } where points.ours is our alliance's
 * score from this robot and its human player, and points.toThem the foul
 * points handed to the other alliance.
 */
export function summarize(events, { alliance = 'red', inactiveFirst = 'red', autoTower = null, tower = null } = {}) {
  const phases = SCORED_PHASES.map(blankPhase)
  const byKey = Object.fromEntries(phases.map((p) => [p.key, p]))
  for (const e of events ?? []) {
    const row = byKey[phaseKeyAt(e.t)]
    if (!row) continue
    const counts = hubCounts(e.t, alliance, inactiveFirst)
    if (e.k === 'fuel') counts ? row.fuel++ : row.wasted++
    else if (e.k === 'hp') counts ? row.hp++ : row.hpWasted++
    else if (e.k === 'feed') row.feed++
    else if (e.k === 'pass') row.pass++
    else if (e.k === 'minor') row.minor++
    else if (e.k === 'major') row.major++
  }
  for (const p of phases) p.ourHub = p.key === 'auto' ? 'active' : hubActive(PHASES.find((x) => x.key === p.key), inactiveFirst)[alliance] ? 'active' : 'inactive'
  const sum = (k, f = () => true) => phases.filter(f).reduce((n, p) => n + p[k], 0)
  const isAuto = (p) => p.key === 'auto', isTele = (p) => p.key !== 'auto'
  const totals = {
    autoFuel: sum('fuel', isAuto), teleopFuel: sum('fuel', isTele), fuel: sum('fuel'), wasted: sum('wasted'),
    hp: sum('hp'), hpWasted: sum('hpWasted'), feed: sum('feed'), pass: sum('pass'), minor: sum('minor'), major: sum('major'),
  }
  const points = pointsFrom({ autoFuel: totals.autoFuel, teleopFuel: totals.teleopFuel, hp: totals.hp, autoTower, tower, minor: totals.minor, major: totals.major })
  return { phases, totals, points, rp: rpProgress(totals.fuel + totals.hp, points.tower + points.autoTower) }
}

/** Points from counts. Every number may be null (not counted), read as 0. */
export function pointsFrom({ autoFuel, teleopFuel, hp, autoTower, tower, minor, major }) {
  const n = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : 0)
  const autoPts = n(autoFuel) * SCORE_RULES.fuel, telePts = n(teleopFuel) * SCORE_RULES.fuel, hpPts = n(hp) * SCORE_RULES.fuel
  const at = AUTO_TOWER_POINTS[autoTower] ?? 0, tw = TOWER_POINTS[tower] ?? 0
  return { autoFuel: autoPts, teleopFuel: telePts, hp: hpPts, autoTower: at, tower: tw, ours: autoPts + telePts + hpPts + at + tw,
    toThem: n(minor) * SCORE_RULES.minorFoul + n(major) * SCORE_RULES.majorFoul }
}

/** How far this robot alone got toward the FUEL and TOWER ranking points. */
export function rpProgress(hubFuel, towerPoints) {
  const r = SCORE_RULES.rp
  return [
    { key: 'energized', label: 'ENERGIZED', have: hubFuel, need: r.energized, unit: 'FUEL' },
    { key: 'supercharged', label: 'SUPERCHARGED', have: hubFuel, need: r.supercharged, unit: 'FUEL' },
    { key: 'traversal', label: 'TRAVERSAL', have: towerPoints, need: r.traversal, unit: 'TOWER points' },
  ].map((x) => ({ ...x, met: x.have >= x.need, share: Math.min(1, x.need ? x.have / x.need : 0) }))
}

/** Points for a saved sim_matches row; the live columns may be missing before 0055. */
export function rowPoints(m) {
  return pointsFrom({ autoFuel: m.auto_fuel, teleopFuel: m.teleop_fuel, hp: m.hp_scored, autoTower: m.auto_tower, tower: m.tower, minor: m.fouls_minor, major: m.fouls_major })
}

/**
 * Saved matches, oldest first, as chart points. A number nobody counted is
 * null, never 0, so a chart leaves a gap instead of drawing a fake zero.
 */
export function simTrend(rows) {
  const has = (v) => v !== null && v !== undefined
  return [...(rows ?? [])].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at)).map((m) => {
    const fuel = has(m.auto_fuel) || has(m.teleop_fuel) ? (m.auto_fuel ?? 0) + (m.teleop_fuel ?? 0) : null
    const wasted = has(m.fuel_wasted) ? m.fuel_wasted : null
    const counted = fuel !== null || has(m.hp_scored) || has(m.tower)
    return {
      id: m.id, at: m.started_at, driver: m.driver_id ?? null, points: counted ? rowPoints(m).ours : null, fuel, wasted,
      accuracy: fuel !== null && wasted !== null && fuel + wasted > 0 ? fuel / (fuel + wasted) : null,
      hp: has(m.hp_scored) ? m.hp_scored : null, fouls: has(m.fouls_minor) || has(m.fouls_major) ? rowPoints(m).toThem : null,
      tower: m.tower ?? null,
    }
  })
}

/** The live tally as the columns 0055 stores, and the breakdown kept on the row. */
export function tallyColumns(summary) {
  return {
    auto_fuel: summary.totals.autoFuel, teleop_fuel: summary.totals.teleopFuel, fuel_wasted: summary.totals.wasted + summary.totals.hpWasted,
    hp_scored: summary.totals.hp, hp_fed: summary.totals.feed, fouls_minor: summary.totals.minor, fouls_major: summary.totals.major,
    phases: summary.phases.map((p) => ({ key: p.key, fuel: p.fuel, wasted: p.wasted, hp: p.hp, feed: p.feed, pass: p.pass, minor: p.minor, major: p.major })),
  }
}

/** Where a practice match can start, like the FTC practice timer: the whole match, TELEOP only, or END GAME only. */
export const START_FROM = Object.freeze({
  auto: 0,
  teleop: PHASES.slice(0, PHASES.findIndex((p) => p.key === 'transition')).reduce((n, p) => n + p.seconds, 0),
  endgame: PHASES.slice(0, PHASES.findIndex((p) => p.key === 'endgame')).reduce((n, p) => n + p.seconds, 0),
})
