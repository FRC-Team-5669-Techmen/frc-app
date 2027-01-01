import { test, expect, afterAll } from 'vitest'
import { MOTORS } from '../src/calc/motors.js'
import { motorModel, motorAt, motorCurve, motorSummary, arm, elevator, drivetrain, roller, flywheel, flywheelShot } from '../src/calc/physics.js'
import { centerDistance, nearestLoops, pitchRadius, loopFor, gearCenter, stackRatio } from '../src/calc/drives.js'
import { toShown, fromShown } from '../src/calc/units.js'
import { TOOLS, defaults, decode, encode } from '../src/calc/state.js'

// Independent reference: interpolate the two measured endpoints, then apply
// the stator bound in current space. Do not use production motor constants.
const turn = 2 * Math.PI, g = 9.80665
const stats = {}
function compare(key, got, want, tol = 1e-8) {
  const diff = Math.abs(got - want)
  const s = stats[key] ??= { n: 0, max: 0 }
  s.n++
  s.max = Math.max(s.max, diff)
  if (!Number.isFinite(got) || !(diff <= tol)) throw Error(key + ' ' + got + ' expected ' + want)
}
afterAll(() => console.log('Build calculator differences', stats))
const cases = MOTORS.flatMap(m => ['sheet', 'dyno'].flatMap(data => Object.entries(m[data]).map(([mode, s]) => ({
  motor: m.id, data, foc: mode === 'foc', s,
}))))
function reference({ s, voltage, currentLimit }) {
  const span = s.stallCurrent - s.freeCurrent
  const rpm = s.freeRpm * (s.stallCurrent * voltage / 12 - s.freeCurrent) / span
  const amps = speed => Math.min(currentLimit || Infinity, s.freeCurrent + (rpm - speed) * span / s.freeRpm)
  const torque = speed => Math.max(0, amps(speed) - s.freeCurrent) * s.stallTorque / span
  const hold = torque => torque * span / s.stallTorque + s.freeCurrent
  return { rpm, amps, torque, hold }
}

test('every motor set, 3 voltages and 41 samples, with analytic peak and efficiency', () => {
  for (const c of cases) for (const voltage of [6, 10.5, 12]) {
    const { rpm, amps, torque } = reference({ ...c, voltage })
    const m = motorModel(c.motor, c), summary = motorSummary(m, voltage)
    compare('motor', summary.freeRpm, rpm)
    compare('motor', summary.peakPower, torque(0) * rpm * turn / 240)
    compare('motor', summary.peakPowerRpm, rpm / 2)
    const best = rpm * (1 - Math.sqrt(c.s.freeCurrent / amps(0))) / (1 - c.s.freeCurrent / amps(0))
    compare('best efficiency', summary.peakEfficiency, best * turn / 60 * torque(best) / (voltage * amps(best)), 0.0001)
    motorCurve(m, voltage).forEach((pt, i) => {
      const speed = rpm * i / 40, power = torque(speed) * speed * turn / 60
      for (const [key, want] of Object.entries({ rpm: speed, torque: torque(speed), current: amps(speed), power, efficiency: power / (voltage * amps(speed)) })) compare('motor', pt[key], want)
      compare('motor', motorAt(m, speed * turn / 60, voltage, 40).current, Math.min(40, amps(speed)))
    })
  }
})

test('force at rest respects voltage, gearing, cascade and the friction floor', () => {
  for (const currentLimit of [40, 0, 1, 200]) for (const voltage of [12, 6, 13]) for (const c of cases) {
    const p = { ...c, voltage, currentLimit, motors: 2, efficiency: 0.87, ratio: 8, stages: 3, mass: 5, length: 0.32,
      spoolDiameter: 0.04, rollerDiameter: 0.08, driveSpeed: 3, start: 0, end: 1, travel: 1, tMax: 0 }
    const { rpm, torque, hold } = reference(p)
    const a = arm(p), e = elevator(p), r = roller(p)
    const gain = 2 * 8 * 0.87, load = gain * torque(0) / g
    compare('arm', a.holdCurrent, hold(5 * g * 0.32 / gain))
    compare('arm', a.maxLoadMassAtLength, load / 0.32)
    compare('elevator', e.holdCurrent, hold(5 * g * 0.06 / gain))
    compare('elevator', e.maxLoad, load / 0.06)
    compare('elevator', e.freeSpeed, rpm * turn / 60 * 0.06 / 8)
    compare('roller', r.ratioToDrive, rpm * 0.08 * Math.PI / 60 / 8 / 3)
    compare('roller', r.jamForce, gain * torque(0) / 0.04)
  }
})

test('a tiny limit cannot produce negative jam torque', () => {
  const p = { motor: 'neo', motors: 1, ratio: 3, voltage: 10, rollerDiameter: 0.05 }
  expect(roller({ ...p, currentLimit: 1 }).jamForce).toBe(0)
  expect(roller({ ...p, currentLimit: 30 }).jamForce).toBeGreaterThan(0)
})

// Midpoint integration at 20 microseconds, vs the app's 1 ms step.
function elapsed(end, acc, start = 0, velocityOnly = false) {
  let x = 0, v = start
  const h = 0.00002
  for (let i = 0; i < 400000; i++) {
    if ((velocityOnly ? v : x) >= end) return i * h
    const mid = v + acc(x, v) * h / 2
    v += h * acc(x + v * h / 2, mid)
    x += h * mid
  }
  throw Error('reference timed out')
}
test('drive, swing, lift, spin and recovery over different ratio and current regimes', () => {
  for (const c of cases.filter(x => ['neo', 'x60'].includes(x.motor))) for (const voltage of [9, 12]) {
    const p = { ...c, motors: 2, voltage, currentLimit: voltage === 9 ? 50 : 0, efficiency: 0.9 }
    const { rpm, torque, hold } = reference(p)
    const force = (gain, v) => torque(v * gain * 60 / turn) * gain * 1.8
    const drive = drivetrain({ ...p, ratio: 6.75, wheelDiameter: 0.1, mass: 50, mu: 1.1, distance: 3 })
    compare('drive', drive.freeSpeed, rpm / 60 * Math.PI * 0.1 / 6.75)
    compare('drive', drive.slipCurrent, hold(55 * g / 135 / 1.8))
    const sprint = (_, v) => Math.min(1.1 * g, force(135, v) / 50)
    compare('sprint seconds', drive.timeToDistance, elapsed(3, sprint), 0.003)
    compare('sprint seconds', drive.timeTo95, elapsed(drive.freeSpeed * 0.95, sprint, 0, true), 0.004)
    const lift = elevator({ ...p, ratio: 10, mass: 12, stages: 2, spoolDiameter: 0.05, travel: 0.5 })
    compare('lift seconds', lift.time, elapsed(0.5, (_, v) => force(200, v) / 12 - g), 0.003)
    const swing = arm({ ...p, ratio: 25, mass: 3, length: 0.3, start: 0, end: 1 })
    compare('arm seconds', swing.time, elapsed(1, (x, w) => (force(25, w) - 0.9 * g * Math.cos(x)) / 0.27), 0.003)
    for (const ratio of [0.75, 1.25]) {
      const f = flywheel({ ...p, ratio, inertia: 0.004, targetRpm: 3000, readyBandRpm: 80, wheelDiameter: 0.12, ballDiameter: 0.14, ballMass: 0.3, kV: 0.14, kS: 0.22 })
      const spin = (_, w) => force(ratio, w) / 0.004
      compare('spin seconds', f.spinUpTime, elapsed(2920 * turn / 60, spin, 0, true), 0.004)
      compare('recovery seconds', f.recoveryTime, elapsed(2920 * turn / 60, spin, f.rpmAfterShot * turn / 60, true), 0.004)
      compare('flywheel', f.measuredTopRpm, 60 * (voltage - 0.22) / (0.14 * ratio))
      compare('flywheel', f.energyJ, 0.002 * (50 * turn) ** 2)
    }
  }
})

test('high reductions cannot outrun the unloaded motor or reverse a capable arm', () => {
  const p = { motor: 'x60', motors: 2, ratio: 100, mass: 2, voltage: 12, efficiency: 0.9, currentLimit: 0 }
  const lift = elevator({ ...p, spoolDiameter: 0.025, travel: 1, tMax: 15 })
  expect(lift.time).toBeGreaterThanOrEqual(1 / lift.freeSpeed)
  const swing = arm({ ...p, length: 0.2, start: 0, end: 1 })
  expect(swing.time).toBeGreaterThan(0.15)
  expect(swing.time).toBeLessThan(0.17)
})

test('a longer travel time is distinct from a stall', () => {
  const p = { motor: 'x60', motors: 1, ratio: 100, mass: 5, voltage: 10, spoolDiameter: 0.01, travel: 2 }
  const r = elevator(p)
  expect(r.time).toBeNull()
  expect(r.stalled).toBe(false)
  expect(elevator({ ...p, currentLimit: 1 }).stalled).toBe(true)
})

test('shot impulse shared by two contacts or a wheel and hood, total rotating inertia', () => {
  for (const mode of ['dual', 'hooded']) for (const wheelInertia of [0.0002, 0.003, 0.01]) for (const ballMass of [0.05, 0.21, 1]) {
    const s = flywheelShot({ mode, wheelInertia, ballMass, wheelRadius: 0.06, ballRadius: 0.08, omega: 300 })
    const impulse = (300 - s.omegaAfter) * wheelInertia / 0.06
    compare('shot', impulse, ballMass * s.exitVelocity * (mode === 'dual' ? 1 : 0.7))
    compare('shot', s.exitVelocity, (mode === 'dual' ? 1 : 0.5) * 0.06 * s.omegaAfter)
    compare('shot', s.ballSpin, mode === 'dual' ? 0 : s.exitVelocity / 0.08)
  }
})

test('involute centers, reductions and loop path from tangent plus separate contact arcs', () => {
  for (const a of [9, 12, 22, 44]) for (const b of [14, 38, 60, 80]) {
    for (const dp of [20, 32]) compare('gear', gearCenter({ teeth1: a, teeth2: b, dp }), a / dp / 2 + b / dp / 2)
    compare('gear', stackRatio([[a, b], [18, 27]]), 1 / ((a / b) * (18 / 27)))
    for (const [type, pitch] of Object.entries({ chain25: 0.25, chain35: 0.375, htd5: 5 / 25.4, gt2: 3 / 25.4 })) {
      const opt = { type, teeth1: a, teeth2: b }
      const r = a * pitch / turn, R = b * pitch / turn
      const radius = pitchRadius(type.startsWith('chain') ? 'chain' : 'belt', pitch, a)
      compare('pitch', type.startsWith('chain') ? Math.sqrt(2 - 2 * Math.cos(turn / a)) * radius : turn * radius / a, pitch)
      for (const center of [10, 14, 25]) {
        const theta = Math.acos((R - r) / center)
        const teeth = (2 * Math.sqrt(center ** 2 - (R - r) ** 2) + r * 2 * theta + R * (turn - 2 * theta)) / pitch
        compare('loop teeth', loopFor({ ...opt, center }), teeth)
        compare('center inches', centerDistance({ ...opt, loopTeeth: teeth }), center)
        const near = nearestLoops({ ...opt, center })
        expect(near.options.some(x => x.off <= 0)).toBe(true)
        expect(near.options.some(x => x.off >= 0)).toBe(true)
      }
    }
  }
})

test('unit conversions and URL bounds across every numeric input', () => {
  for (const [kind, unit] of Object.entries({ length: 0.3048, speed: 0.3048, small: 0.0254, force: 0.45359237 * g, torque: 0.0254 * 0.45359237 * g, mass: 0.45359237, inertia: 0.45359237 * 0.0254 ** 2, angle: Math.PI / 180 })) {
    compare('unit relative', toShown(unit, kind, 'imperial'), 1, 3e-6)
    compare('unit relative', fromShown(1, kind, 'imperial') / unit, 1, 3e-6)
    compare('metric', toShown(unit, kind, 'metric'), kind === 'angle' ? 1 : kind === 'small' ? 25.4 : unit)
  }
  for (const t of TOOLS) for (const [k, f] of Object.entries(t.fields)) if (f.type === 'num') {
    for (const x of ['', '-999', '0', '1e90', '1e999']) {
      const want = !x || !isFinite(Number(x)) ? f.def : Math.max(f.min, Math.min(f.max, Number(x)))
      expect(decode({ t: t.id, [k]: x }).values[k]).toBe(want)
    }
  }
})
test('distance and motor dataset survive sharing together, counts are whole', () => {
  const q = encode({ tool: 'drive', values: { ...defaults('drive'), d: 9 }, data: 'dyno' })
  const r = decode(new URLSearchParams(q))
  expect(r.data).toBe('dyno')
  expect(r.values.d).toBe(9)
  expect(decode({ t: 'belt', t1: '8.9' }).values.t1).toBe(9)
  expect(decode({ t: 'drive', n: '1.9' }).values.n).toBe(2)
})
test('masses from the cited ReCalc source for its two exclusive motors', () => {
  for (const [id, pounds] of [['neo550', 0.313], ['minion', 0.65]]) {
    expect(MOTORS.find(m => m.id === id).massKg).toBeCloseTo(pounds * 0.45359237, 3)
  }
})
test('suggested loops fit the slider and the sprockets clear each other', () => {
  for (const center of [0.51, 30]) {
    const { options } = nearestLoops({ type: 'gt2', teeth1: 8, teeth2: 8, center })
    for (const { loop } of options) expect(decode({ t: 'belt', lp: loop }).values.lp).toBe(loop)
  }
  expect(nearestLoops({ type: 'chain35', teeth1: 84, teeth2: 8, center: 1 }).exact).toBeNull()
  expect(loopFor({ type: 'chain25', teeth1: 8, teeth2: 8, center: 0.645 })).toBeNull()
})
test('a light shooter never spins above free speed on its first step', () => {
  const r = flywheel({ motor: 'x60', motors: 4, voltage: 12, ratio: 4, inertia: 0.00015, targetRpm: 3500, wheelDiameter: 0.12, ballDiameter: 0.14, ballMass: 0.3 })
  expect(r.spinPoints.at(-1).rpm).toBeLessThanOrEqual(r.wheelFreeRpm)
})
