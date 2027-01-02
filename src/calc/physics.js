// The mechanism math behind /robot/calc (ledger 0041). Pure: no React, no
// DOM, no clock. SI units in and out (m, kg, s, N, N*m, rad/s, A, V).
//
// The motor model is the standard linear brushed/brushless DC model that
// ReCalc, the JVN calculator and WPILib's DCMotor all use:
//   R  = V_nominal / I_stall
//   kT = tau_stall / (I_stall - I_free)            (N*m per A)
//   kV = omega_free / (V_nominal - R * I_free)     (rad/s per V)
//   I(omega, V) = (V - omega / kV) / R             (stator current)
//   tau = kT * (I - I_free)                        (free current is friction)
// A stator current limit caps I. Every simulation steps at DT with explicit
// Euler, which at 1 ms is within 0.1 percent of the analytic answer for the
// cases tests/calc-physics.test.js checks against closed forms.

import { motorSpec } from './motors.js'

export const G = 9.80665
export const V_NOMINAL = 12
export const RPM = Math.PI / 30 // rad/s per RPM
const DT = 0.001

export function motorModel(id, opts = {}) {
  const s = motorSpec(id, opts)
  const R = V_NOMINAL / s.stallCurrent
  const kT = s.stallTorque / (s.stallCurrent - s.freeCurrent)
  const freeRad = s.freeRpm * RPM
  const kV = freeRad / (V_NOMINAL - R * s.freeCurrent)
  return { ...s, R, kT, kV, freeRad }
}

/** Stator current and shaft torque of ONE motor at speed omega (rad/s) and voltage V, with an optional stator limit. */
export function motorAt(m, omega, V = V_NOMINAL, limit = 0) {
  let I = (V - omega / m.kV) / m.R
  if (limit > 0) I = Math.max(-limit, Math.min(limit, I))
  const torque = m.kT * (I - Math.sign(I || 1) * Math.min(Math.abs(I), m.freeCurrent))
  return { current: I, torque }
}

/** Free speed of the motor at voltage V (rad/s): the speed where current falls to free current. */
export const freeSpeedAt = (m, V) => m.kV * (V - m.R * m.freeCurrent)

/** Points of the motor curve at voltage V for the motor chart: speed RPM against torque, current, power, efficiency. */
export function motorCurve(m, V = V_NOMINAL, n = 41) {
  const top = freeSpeedAt(m, V)
  return Array.from({ length: n }, (_, i) => {
    const w = (top * i) / (n - 1)
    const { current, torque } = motorAt(m, w, V)
    const out = torque * w
    const inP = current * V
    return { rpm: w / RPM, torque, current, power: out, efficiency: inP > 0 ? Math.max(0, out / inP) : 0 }
  })
}

export function motorSummary(m, V = V_NOMINAL) {
  const curve = motorCurve(m, V, 401)
  const peak = curve.reduce((a, b) => (b.power > a.power ? b : a))
  const eff = curve.reduce((a, b) => (b.efficiency > a.efficiency ? b : a))
  return { freeRpm: freeSpeedAt(m, V) / RPM, stallTorque: motorAt(m, 0, V).torque, stallCurrent: V / m.R, peakPower: peak.power, peakPowerRpm: peak.rpm, peakEfficiency: eff.efficiency, peakEfficiencyRpm: eff.rpm, kT: m.kT, kVrpm: m.kV / RPM, R: m.R }
}

// ── Drivetrain ─────────────────────────────────────────────────────────────
// A straight-line sprint from rest: n motors through ratio G to wheels of
// radius r, mass m, traction mu * m * g. Efficiency multiplies the wheel force.
export function drivetrain(p) {
  const m = motorModel(p.motor, p)
  const wheelR = p.wheelDiameter / 2
  const eff = p.efficiency ?? 1
  const traction = p.mu * p.mass * G
  const freeV = (freeSpeedAt(m, p.voltage) / p.ratio) * wheelR
  // The current where the wheels break loose: the torque that equals traction.
  const slipTorque = (traction * wheelR) / (p.motors * p.ratio * eff)
  const slipCurrent = slipTorque / m.kT + m.freeCurrent
  let v = 0, x = 0, t = 0, peakI = 0, slipping = false, tDist = null, t95 = null
  const pts = []
  const tMax = p.tMax ?? 4
  while (t <= tMax + 1e-9) {
    const w = (v / wheelR) * p.ratio
    const { current, torque } = motorAt(m, w, p.voltage, p.currentLimit)
    let F = (p.motors * torque * p.ratio * eff) / wheelR
    slipping = F > traction
    if (slipping) F = traction
    const usedI = slipping ? Math.min(current, slipCurrent) : current
    peakI = Math.max(peakI, usedI)
    if (pts.length === 0 || t - pts[pts.length - 1].t >= 0.02 - 1e-9) pts.push({ t, v, x, current: usedI })
    if (tDist === null && x >= p.distance) tDist = t
    if (t95 === null && v >= 0.95 * freeV) t95 = t
    if (p.stopAtDistance && tDist !== null) break
    v += (F / p.mass) * DT
    x += v * DT
    t += DT
  }
  return { freeSpeed: freeV, adjustedSpeed: freeV * (p.efficiency ?? 1), slipCurrent, tractionForce: traction, peakCurrent: peakI, timeToDistance: tDist, timeTo95: t95, points: pts, motor: m }
}

// ── Arm ────────────────────────────────────────────────────────────────────
// A rigid arm, center of mass at length L, angle measured up from horizontal.
// Point-mass inertia m*L^2 plus an optional extra inertia.
export function arm(p) {
  const m = motorModel(p.motor, p)
  const eff = p.efficiency ?? 1
  const J = p.mass * p.length * p.length + (p.extraInertia ?? 0)
  const gravity = (th) => p.mass * G * p.length * Math.cos(th)
  const holdTorque = p.mass * G * p.length // worst case, horizontal
  const holdCurrent = holdTorque / (p.motors * p.ratio * eff * m.kT) + m.freeCurrent
  const maxLoadTorque = p.motors * p.ratio * eff * motorAt(m, 0, p.voltage, p.currentLimit).torque
  const dir = Math.sign(p.end - p.start) || 1
  let th = p.start, w = 0, t = 0, peakI = 0, done = null
  const pts = []
  const tMax = p.tMax ?? 5
  while (t <= tMax + 1e-9) {
    const wm = w * p.ratio
    const { current, torque } = motorAt(m, wm, dir * p.voltage, p.currentLimit)
    const tq = p.motors * torque * p.ratio * eff - gravity(th)
    peakI = Math.max(peakI, Math.abs(current))
    if (pts.length === 0 || t - pts[pts.length - 1].t >= 0.02 - 1e-9) pts.push({ t, angle: th, speed: w, current: Math.abs(current) })
    if ((dir > 0 && th >= p.end) || (dir < 0 && th <= p.end)) { done = t; break }
    // At high reduction the mechanical time constant can be shorter than
    // one step. Stop at torque balance instead of jumping through it.
    const load = gravity(th) / (p.motors * p.ratio * eff * m.kT)
    const balance = load + Math.sign(load) * m.freeCurrent
    const speed = m.kV * (dir * p.voltage - balance * m.R) / p.ratio
    const next = w + (tq / J) * DT
    w = (!p.currentLimit || Math.abs(balance) <= p.currentLimit) && (next - speed) * (w - speed) < 0 ? speed : next
    th += w * DT
    if ((th - p.start) * dir < -0.05) break // falling backwards: the motors cannot hold it
    t += DT
  }
  return { time: done, stalled: done === null, stallAngle: done === null ? th : null, peakCurrent: peakI, holdCurrent, maxLoadMassAtLength: maxLoadTorque / (G * p.length), points: pts, motor: m, inertia: J }
}

// ── Elevator ───────────────────────────────────────────────────────────────
// A spool of diameter d through ratio G, rigged so the carriage moves `stages`
// times the cable (continuous rigging 1, cascade 2 or 3): force divides by it.
export function elevator(p) {
  const m = motorModel(p.motor, p)
  const eff = p.efficiency ?? 1
  const r = p.spoolDiameter / 2
  const k = p.stages ?? 1
  const toForce = (torque) => (p.motors * torque * p.ratio * eff) / (r * k)
  const holdCurrent = (p.mass * G * r * k) / (p.motors * p.ratio * eff * m.kT) + m.freeCurrent
  const maxLoad = toForce(motorAt(m, 0, p.voltage, p.currentLimit).torque) / G
  const freeSpeed = (freeSpeedAt(m, p.voltage) / p.ratio) * r * k
  const loaded = Math.max(0, m.kV * (p.voltage - holdCurrent * m.R) * r * k / p.ratio)
  let x = 0, v = 0, t = 0, peakI = 0, done = null
  const pts = []
  const tMax = p.tMax ?? 5
  while (t <= tMax + 1e-9) {
    const wm = (v / (r * k)) * p.ratio
    const { current, torque } = motorAt(m, wm, p.voltage, p.currentLimit)
    const F = toForce(torque) - p.mass * G
    peakI = Math.max(peakI, current)
    if (pts.length === 0 || t - pts[pts.length - 1].t >= 0.02 - 1e-9) pts.push({ t, x, v, current })
    if (x >= p.travel) { done = t; break }
    const a = F / p.mass
    v = Math.min(loaded, Math.max(0, v + a * DT))
    x += v * DT
    t += DT
  }
  return { time: done, stalled: done === null && maxLoad <= p.mass, peakCurrent: peakI, holdCurrent, maxLoad, freeSpeed, points: pts, motor: m }
}

// ── Flywheel ───────────────────────────────────────────────────────────────
// Spin-up from rest to the target, the shot by Team 449's energy model (the
// one ReCalc uses: app/lib/math/ballShot.ts), then the recovery back into
// the ready band. ratio = motor turns per wheel turn (below 1 is a step-up).
export function flywheelShot({ wheelInertia, wheelRadius, ballMass, ballRadius, ballInertiaFactor = 0.4, omega, mode = 'hooded' }) {
  const iB = ballInertiaFactor * ballMass * ballRadius * ballRadius
  if (mode === 'dual') {
    // Two equal wheels counter-rotating (449 dual form with G = 1, rW2 = rW1).
    const wf = (4 * wheelInertia * omega) / (4 * wheelInertia + 4 * wheelRadius * wheelRadius * ballMass)
    return { omegaAfter: wf, exitVelocity: wheelRadius * wf, ballSpin: 0 }
  }
  const D = 4 * wheelInertia * ballRadius * ballRadius + iB * wheelRadius * wheelRadius + ballMass * wheelRadius * wheelRadius * ballRadius * ballRadius
  const wf = (4 * wheelInertia * ballRadius * ballRadius * omega) / D
  const v = (wheelRadius / 2) * wf
  return { omegaAfter: wf, exitVelocity: v, ballSpin: v / ballRadius }
}

export function flywheel(p) {
  const m = motorModel(p.motor, p)
  const eff = p.efficiency ?? 1
  const wheelFree = freeSpeedAt(m, p.voltage) / p.ratio
  const target = Math.min(p.targetRpm * RPM, wheelFree * 0.999)
  const band = (p.readyBandRpm ?? 150) * RPM
  const step = (w0, wGoal) => {
    let w = w0, t = 0, peakI = 0
    const pts = []
    while (w < wGoal && t < (p.tMax ?? 8)) {
      const { current, torque } = motorAt(m, w * p.ratio, p.voltage, p.currentLimit)
      peakI = Math.max(peakI, current)
      if (pts.length === 0 || t - pts[pts.length - 1].t >= 0.02 - 1e-9) pts.push({ t, rpm: w / RPM, current })
      w = Math.min(wheelFree, w + ((p.motors * torque * p.ratio * eff) / p.inertia) * DT)
      t += DT
    }
    pts.push({ t, rpm: w / RPM, current: motorAt(m, w * p.ratio, p.voltage, p.currentLimit).current })
    return { time: w >= wGoal ? t : null, peakI, pts }
  }
  const spin = step(0, target - band)
  const shot = flywheelShot({ wheelInertia: p.inertia, wheelRadius: p.wheelDiameter / 2, ballMass: p.ballMass, ballRadius: p.ballDiameter / 2, omega: target, mode: p.mode })
  const rec = shot.omegaAfter >= target - band ? { time: 0, pts: [] } : step(shot.omegaAfter, target - band)
  // With the robot's measured velocity feedforward (V = kS + kV * rot/s at the
  // motor), the speed a voltage can actually hold, which a bare-motor model overstates.
  const measuredTop = p.kV > 0 ? ((p.voltage - (p.kS ?? 0)) / p.kV) * 60 / p.ratio : null
  return {
    target: target / RPM, wheelFreeRpm: wheelFree / RPM, spinUpTime: spin.time, peakCurrent: spin.peakI,
    surfaceSpeed: target * (p.wheelDiameter / 2), exitVelocity: shot.exitVelocity, rpmAfterShot: shot.omegaAfter / RPM,
    dropRpm: (target - shot.omegaAfter) / RPM, recoveryTime: rec.time, shotsPerSecond: rec.time ? 1 / rec.time : null,
    energyJ: 0.5 * p.inertia * target * target, measuredTopRpm: measuredTop, spinPoints: spin.pts, recoveryPoints: rec.pts, motor: m,
  }
}

// ── Roller ─────────────────────────────────────────────────────────────────
export function roller(p) {
  const m = motorModel(p.motor, p)
  const r = p.rollerDiameter / 2
  const freeSurface = (freeSpeedAt(m, p.voltage) / p.ratio) * r
  const jamTorque = p.motors * p.ratio * (p.efficiency ?? 1) * motorAt(m, 0, p.voltage, p.currentLimit).torque
  return { freeSurface, ratioToDrive: p.driveSpeed > 0 ? freeSurface / p.driveSpeed : null, jamTorque, jamForce: jamTorque / r, rollerRpm: freeSpeedAt(m, p.voltage) / p.ratio / RPM, motor: m }
}
