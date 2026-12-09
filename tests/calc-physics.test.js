// The robot calculators' math (ledger 0041) against published numbers and
// closed forms. Every "matches" assertion has a positive control beside it: a
// changed input that must move the answer, so a function that has stopped
// working (returns a constant, ignores its input) cannot pass.
import { describe, it, expect } from 'vitest'
import { MOTORS, SOURCES, motorSpec, hasFoc } from '../src/calc/motors.js'
import { motorModel, motorAt, motorSummary, motorCurve, drivetrain, arm, elevator, flywheel, flywheelShot, roller, RPM, G } from '../src/calc/physics.js'
import { centerDistance, nearestLoops, loopFor, gearCenter, stackRatio, pitchRadius, MM } from '../src/calc/drives.js'

const IN = 0.0254
const near = (a, b, rel) => Math.abs(a - b) <= Math.abs(b) * rel

describe('motor database', () => {
  it('every value set names a source that exists, and every number is positive', () => {
    let sets = 0
    for (const m of MOTORS) for (const pool of [m.sheet, m.dyno]) for (const s of Object.values(pool)) {
      sets++
      expect(SOURCES[s.src], `${m.id} ${s.src}`).toBeTruthy()
      for (const k of ['freeRpm', 'stallTorque', 'stallCurrent', 'freeCurrent']) expect(s[k]).toBeGreaterThan(0)
      expect(s.stallCurrent).toBeGreaterThan(s.freeCurrent)
    }
    expect(sets).toBeGreaterThanOrEqual(20)
    for (const s of Object.values(SOURCES)) expect(s.url).toMatch(/^https:\/\//)
  })

  it('carries the WCP Kraken X60 sheet exactly (docs.wcproducts.com, read 2026-12-07)', () => {
    const t = motorSpec('x60'), f = motorSpec('x60', { foc: true })
    expect([t.freeRpm, t.stallTorque, t.stallCurrent, t.freeCurrent]).toEqual([6000, 7.09, 366, 2])
    expect([f.freeRpm, f.stallTorque, f.stallCurrent, f.freeCurrent]).toEqual([5800, 9.37, 483, 2])
    expect(f.foc).toBe(true)
  })

  it('carries the REV comparison page for NEO and Vortex', () => {
    const n = motorSpec('neo'), v = motorSpec('vortex')
    expect([n.freeRpm, n.stallTorque, n.stallCurrent, n.freeCurrent]).toEqual([5820, 3, 160, 2.065])
    expect([v.freeRpm, v.stallTorque, v.stallCurrent]).toEqual([6784, 3.6, 211])
  })

  it('FOC falls back to standard on a motor without it, and the dyno set differs from the sheet', () => {
    expect(hasFoc('neo')).toBe(false)
    expect(motorSpec('neo', { foc: true }).foc).toBe(false)
    expect(hasFoc('x60')).toBe(true)
    expect(motorSpec('neo', { data: 'dyno' }).stallTorque).toBeCloseTo(4.201, 3)
    expect(motorSpec('x60', { data: 'dyno' }).freeRpm).toBe(6065)
  })
})

describe('motor model', () => {
  it('reproduces WCP’s published Kraken X60 peak power (1,108 W standard, 1,405 W FOC) within 2 percent', () => {
    expect(near(motorSummary(motorModel('x60')).peakPower, 1108, 0.02)).toBe(true)
    expect(near(motorSummary(motorModel('x60', { foc: true })).peakPower, 1405, 0.02)).toBe(true)
    // positive control: the NEO is a smaller motor
    expect(motorSummary(motorModel('neo')).peakPower).toBeLessThan(800)
  })

  it('stall and free points land on the sheet, and lower voltage slows the motor in proportion', () => {
    const m = motorModel('x60')
    const s = motorSummary(m)
    expect(s.freeRpm).toBeCloseTo(6000, 3)
    expect(s.stallTorque).toBeCloseTo(7.09, 3)
    expect(s.stallCurrent).toBeCloseTo(366, 6)
    expect(motorSummary(m, 6).freeRpm).toBeLessThan(3100)
    expect(motorSummary(m, 6).freeRpm).toBeGreaterThan(2900)
  })

  it('the kT the robot repo quotes (about 0.0194 N*m per A for the X60) comes out of the sheet', () => {
    expect(motorModel('x60').kT).toBeCloseTo(0.0194, 3)
  })

  it('a stator limit caps the current and the torque', () => {
    const m = motorModel('x60')
    expect(motorAt(m, 0, 12, 60).current).toBe(60)
    expect(motorAt(m, 0, 12, 0).current).toBeCloseTo(366, 6)
    expect(motorAt(m, 0, 12, 60).torque).toBeLessThan(motorAt(m, 0, 12, 0).torque)
  })

  it('the curve runs from stall to free with efficiency between 0 and 1', () => {
    const c = motorCurve(motorModel('x60'))
    expect(c[0].rpm).toBe(0)
    expect(c[c.length - 1].torque).toBeCloseTo(0, 6)
    for (const p of c) { expect(p.efficiency).toBeGreaterThanOrEqual(0); expect(p.efficiency).toBeLessThan(1) }
  })
})

const ROBOT = { motor: 'x60', motors: 4, ratio: 7.03125, wheelDiameter: 4 * IN, mass: 63.2, mu: 1.1, currentLimit: 0, efficiency: 1, voltage: 12, distance: 5 }

describe('drivetrain', () => {
  it('Kraken X60 FOC, 7.03125:1, 4 in wheels: 4.39 m/s, the robot repo’s stated top speed at 12 V', () => {
    expect(drivetrain({ ...ROBOT, foc: true, tMax: 0.1 }).freeSpeed).toBeCloseTo(4.39, 2)
    // positive control: standard commutation is faster at free speed
    expect(drivetrain({ ...ROBOT, tMax: 0.1 }).freeSpeed).toBeCloseTo(4.54, 2)
  })

  it('slip current: a 60 kg robot at mu 1.1 slips near 60 A per motor (robot repo, Traction section)', () => {
    const d = drivetrain({ ...ROBOT, mass: 60, tMax: 0.1 })
    expect(d.slipCurrent).toBeGreaterThan(58)
    expect(d.slipCurrent).toBeLessThan(65)
    expect(drivetrain({ ...ROBOT, mass: 60, mu: 0.8, tMax: 0.1 }).slipCurrent).toBeLessThan(d.slipCurrent)
  })

  it('a sprint is slower with a current limit and finishes the distance', () => {
    const free = drivetrain(ROBOT), lim = drivetrain({ ...ROBOT, currentLimit: 40 })
    expect(free.timeToDistance).toBeGreaterThan(1)
    expect(free.timeToDistance).toBeLessThan(2.5)
    expect(lim.timeToDistance).toBeGreaterThan(free.timeToDistance)
    expect(free.peakCurrent).toBeLessThanOrEqual(free.slipCurrent + 1e-6)
  })
})

describe('arm and elevator', () => {
  it('hold current equals the analytic gravity torque over the gearing', () => {
    const p = { motor: 'x60', motors: 1, ratio: 100, mass: 5, length: 0.5, start: 0, end: Math.PI / 2, currentLimit: 0, efficiency: 1, voltage: 12 }
    const a = arm(p)
    const m = motorModel('x60')
    expect(a.holdCurrent).toBeCloseTo((5 * G * 0.5) / (100 * m.kT) + m.freeCurrent, 6)
    expect(a.time).toBeGreaterThan(0)
    expect(arm({ ...p, ratio: 200 }).holdCurrent).toBeLessThan(a.holdCurrent)
  })

  it('an arm too heavy for its motors stalls and says so', () => {
    const a = arm({ motor: 'neo550', motors: 1, ratio: 5, mass: 20, length: 1, start: 0, end: 1, currentLimit: 20, efficiency: 1, voltage: 12, tMax: 2 })
    expect(a.stalled).toBe(true)
    expect(a.time).toBeNull()
  })

  it('elevator: cascade stages divide the lift, and a light load travels', () => {
    const p = { motor: 'x60', motors: 2, ratio: 10, spoolDiameter: 1.5 * IN, stages: 1, mass: 8, travel: 1, currentLimit: 0, efficiency: 1, voltage: 12 }
    const one = elevator(p), two = elevator({ ...p, stages: 2 })
    expect(one.time).toBeGreaterThan(0)
    expect(two.maxLoad).toBeCloseTo(one.maxLoad / 2, 6)
    expect(two.freeSpeed).toBeCloseTo(one.freeSpeed * 2, 6)
  })
})

describe('flywheel', () => {
  it('the shot equals the corrected momentum model (MBHS 2026): v = 2 Iw Vs / (4 Iw + Ib rw²/rb² + mb rw²)', () => {
    const Iw = 0.002, rw = 2 * IN, mb = 0.215, rb = 2.95 * IN, w = 3500 * RPM
    const Ib = 0.4 * mb * rb * rb
    const s = flywheelShot({ wheelInertia: Iw, wheelRadius: rw, ballMass: mb, ballRadius: rb, omega: w })
    expect(s.exitVelocity).toBeCloseTo((2 * Iw * rw * w) / (4 * Iw + (Ib * rw * rw) / (rb * rb) + mb * rw * rw), 9)
    // a huge wheel throws at half its surface speed, never more
    const big = flywheelShot({ wheelInertia: 1e6, wheelRadius: rw, ballMass: mb, ballRadius: rb, omega: w })
    expect(big.exitVelocity).toBeCloseTo((rw * w) / 2, 4)
    expect(s.exitVelocity).toBeLessThan(big.exitVelocity)
  })

  it('energy given to the ball is at most half what the wheel lost (MBHS 2026, single wheel)', () => {
    const Iw = 0.002, rw = 2 * IN, mb = 0.215, rb = 2.95 * IN, w = 3500 * RPM
    const s = flywheelShot({ wheelInertia: Iw, wheelRadius: rw, ballMass: mb, ballRadius: rb, omega: w })
    const lost = 0.5 * Iw * (w * w - s.omegaAfter ** 2)
    const ball = 0.5 * mb * s.exitVelocity ** 2 + 0.5 * 0.4 * mb * rb * rb * s.ballSpin ** 2
    expect(ball / lost).toBeLessThanOrEqual(0.5 + 1e-9)
    expect(ball / lost).toBeGreaterThan(0.3)
  })

  it('spin-up matches the closed form ω(t) = ωf (1 - e^(-t/τ)) within 1 percent', () => {
    const J = 0.003
    const f = flywheel({ motor: 'x60', motors: 1, ratio: 1, inertia: J, targetRpm: 4000, readyBandRpm: 0, currentLimit: 0, efficiency: 1, voltage: 12, wheelDiameter: 4 * IN, ballMass: 0.215, ballDiameter: 5.91 * IN, mode: 'hooded' })
    const m = motorModel('x60')
    const net = motorAt(m, 0).torque
    const tau = (J * m.freeRad) / net
    const want = -tau * Math.log(1 - (4000 * RPM) / m.freeRad)
    expect(near(f.spinUpTime, want, 0.01)).toBe(true)
    // positive control: two motors spin it up faster
    const two = flywheel({ motor: 'x60', motors: 2, ratio: 1, inertia: J, targetRpm: 4000, readyBandRpm: 0, currentLimit: 0, efficiency: 1, voltage: 12, wheelDiameter: 4 * IN, ballMass: 0.215, ballDiameter: 5.91 * IN, mode: 'hooded' })
    expect(two.spinUpTime).toBeLessThan(f.spinUpTime * 0.6)
  })

  it('the robot’s measured kV 0.15 and kS 0.2 hold about 4,720 RPM at 12 V (robot repo, Shooter speed)', () => {
    const f = flywheel({ motor: 'x60', motors: 2, ratio: 1, inertia: 0.002, targetRpm: 3500, currentLimit: 0, efficiency: 1, voltage: 12, wheelDiameter: 4 * IN, ballMass: 0.215, ballDiameter: 5.91 * IN, kV: 0.15, kS: 0.2 })
    expect(f.measuredTopRpm).toBeCloseTo(4720, -1)
    expect(flywheel({ motor: 'x60', motors: 2, ratio: 1, inertia: 0.002, targetRpm: 3500, currentLimit: 0, efficiency: 1, voltage: 12, wheelDiameter: 4 * IN, ballMass: 0.215, ballDiameter: 5.91 * IN, kV: 0 }).measuredTopRpm).toBeNull()
  })
})

describe('roller', () => {
  it('surface speed is free speed over the ratio times the radius', () => {
    const r = roller({ motor: 'x60', motors: 1, ratio: 3, rollerDiameter: 2 * IN, currentLimit: 0, efficiency: 1, voltage: 12, driveSpeed: 4 })
    expect(r.freeSurface).toBeCloseTo(((6000 * RPM) / 3) * IN, 6)
    expect(r.ratioToDrive).toBeCloseTo(r.freeSurface / 4, 9)
    expect(roller({ motor: 'x60', motors: 1, ratio: 3, rollerDiameter: 2 * IN, currentLimit: 30, efficiency: 1, voltage: 12, driveSpeed: 4 }).jamForce).toBeLessThan(r.jamForce)
  })
})

describe('belts, chain and gears', () => {
  it('equal pulleys reduce to WCP’s formula C = (belt teeth - pulley teeth) / 2 x pitch', () => {
    const c = centerDistance({ type: 'htd5', teeth1: 24, teeth2: 24, loopTeeth: 100 })
    expect(c).toBeCloseTo(((100 - 24) / 2) * 5 * MM, 6)
  })

  it('unequal pulleys: solving back gives the same loop, and a longer loop spreads them', () => {
    const c = centerDistance({ type: 'htd5', teeth1: 18, teeth2: 36, loopTeeth: 80 })
    expect(loopFor({ type: 'htd5', teeth1: 18, teeth2: 36, center: c })).toBeCloseTo(80, 6)
    expect(centerDistance({ type: 'htd5', teeth1: 18, teeth2: 36, loopTeeth: 85 })).toBeGreaterThan(c)
    expect(centerDistance({ type: 'htd5', teeth1: 18, teeth2: 36, loopTeeth: 20 })).toBeNull()
  })

  it('nearest loops bracket the wanted spacing; chain steps in even links', () => {
    const n = nearestLoops({ type: 'chain35', teeth1: 16, teeth2: 32, center: 6 })
    expect(n.options.every((o) => o.loop % 2 === 0)).toBe(true)
    expect(n.options.some((o) => o.off <= 0)).toBe(true)
    expect(n.options.some((o) => o.off >= 0)).toBe(true)
  })

  it('gear centers and stacked ratios', () => {
    expect(gearCenter({ dp: 20, teeth1: 12, teeth2: 60 })).toBeCloseTo(1.8, 9)
    expect(stackRatio([[12, 60], [18, 36]])).toBeCloseTo(10, 9)
    expect(pitchRadius('chain', 0.25, 6)).toBeCloseTo(0.25, 9) // a hexagon: radius equals side
  })
})
