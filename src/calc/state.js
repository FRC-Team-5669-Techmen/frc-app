// Every calculator's inputs, their defaults and their bounds, and the URL
// that carries them (ledger 0041). One schema per tool: the page renders from
// it, the address bar is it, and a copied link reopens the same numbers.
// Values are SI. Only values that differ from the default reach the URL, so
// /robot/calc?t=drive is the robot as built and a short link stays short.
//
// The defaults are the 2026 robot, from the robot repo's CLAUDE.md and
// Constants.java (FRC-Team-5669-Techmen/2026-5669-Official, read 2026-12-07).
// A default the robot repo does not state is marked `assumed` and the page
// says so beside the field.

import { MOTORS } from './motors.js'

const IN = 0.0254
const LB = 0.45359237
const motorIds = MOTORS.map((m) => m.id)

const n = (def, min, max, extra = {}) => ({ type: 'num', def, min, max, ...extra })
const o = (def, options, extra = {}) => ({ type: 'opt', def, options, ...extra })
const b = (def, extra = {}) => ({ type: 'bool', def, ...extra })

export const TOOLS = Object.freeze([
  { id: 'motors', title: 'Motors', short: 'Motors', blurb: 'Every motor’s curve side by side: speed, torque, current, power and efficiency.',
    fields: { m: o('x60', motorIds), c: o('x44', motorIds), foc: b(true), v: n(12, 6, 13) } },
  { id: 'drive', title: 'Drivetrain', short: 'Drive', blurb: 'Top speed, when the wheels slip, and how long a sprint takes.',
    fields: { m: o('x60', motorIds), foc: b(false), n: n(4, 1, 8), g: n(7.03125, 3, 15), wd: n(4 * IN, 2 * IN, 6 * IN), kg: n(63.2, 20, 80), mu: n(1.1, 0.5, 1.6), lim: n(70, 0, 200), eff: n(0.9, 0.5, 1), v: n(12, 8, 13), d: n(5, 1, 16) } },
  { id: 'arm', title: 'Arm', short: 'Arm', blurb: 'Time to swing, current, and the heaviest load the arm can hold out flat.',
    fields: { m: o('x60', motorIds), foc: b(false), n: n(2, 1, 4), g: n(60, 5, 300), kg: n(4, 0.2, 30), l: n(0.35, 0.05, 1.5), a0: n(0, -Math.PI / 2, Math.PI), a1: n(Math.PI / 2, -Math.PI / 2, Math.PI), lim: n(40, 0, 200), eff: n(0.9, 0.5, 1), v: n(12, 4, 13) } },
  { id: 'elevator', title: 'Elevator and climber', short: 'Elevator', blurb: 'Time to travel, current to hold, and whether it can lift the robot.',
    fields: { m: o('x60', motorIds), foc: b(false), n: n(1, 1, 4), g: n(20, 2, 100), sd: n(1.5 * IN, 0.25 * IN, 3 * IN), st: o('1', ['1', '2', '3']), kg: n(63.2, 1, 80), h: n(0.5, 0.05, 2), lim: n(40, 0, 200), eff: n(0.9, 0.5, 1), v: n(12, 4, 13) } },
  { id: 'flywheel', title: 'Flywheel shooter', short: 'Shooter', blurb: 'Spin-up, exit speed, the dip each ball takes, and how fast it recovers.',
    fields: { m: o('x60', motorIds), foc: b(true), n: n(2, 1, 4), g: n(1, 0.25, 4), wd: n(4 * IN, 2 * IN, 8 * IN), j: n(6 / 3417.17, 0.5 / 3417.17, 40 / 3417.17), rpm: n(3500, 500, 7000), band: n(150, 10, 500), lim: n(120, 0, 200), eff: n(0.95, 0.5, 1), v: n(12, 8, 13), mode: o('hooded', ['hooded', 'dual']), bm: n(0.215, 0.05, 1), bd: n(5.91 * IN, 2 * IN, 10 * IN), kv: n(0.15, 0, 0.5), ks: n(0.2, 0, 1) } },
  { id: 'roller', title: 'Intake roller', short: 'Roller', blurb: 'Surface speed against the drivetrain, and the push when a ball jams.',
    fields: { m: o('x60', motorIds), foc: b(true), n: n(1, 1, 3), g: n(3, 1, 20), rd: n(2 * IN, 1 * IN, 4 * IN), lim: n(60, 0, 200), eff: n(0.9, 0.5, 1), v: n(12, 4, 13), ds: n(4.39, 1, 6) } },
  { id: 'belt', title: 'Belts, chain and gears', short: 'Belts', blurb: 'Exact center distance for a belt or chain, the loops nearest a spacing you want, and gear centers.',
    fields: { bt: o('htd5', ['htd5', 'gt2', 'chain25', 'chain35']), t1: n(18, 8, 84), t2: n(36, 8, 84), lp: n(80, 10, 600), cc: n(4, 0.5, 30), g1: n(12, 8, 120), g2: n(60, 8, 120), dp: o('20', ['20', '32']) } },
  { id: 'reference', title: 'Reference tables', short: 'Tables', blurb: 'The robot’s CAN IDs, bolt and tap sizes, gear and belt pitch, and wire size for each breaker.',
    fields: { tab: o('can', ['can', 'bolts', 'pitch', 'wire', 'motors']) } },
])

// What the robot repo states versus what this page had to assume.
export const ASSUMED = Object.freeze({
  drive: { eff: 'Typical swerve efficiency, not measured on our robot.' },
  arm: { g: 'An example arm. Type your arm’s numbers.', kg: 'Example.', l: 'Example.' },
  elevator: { g: 'The climber’s gearbox and spool are not in the robot code. Measure them.', sd: 'Assumed spool.' },
  flywheel: { wd: 'Wheel size is not in the robot code. 4 in is the common choice.', j: 'Estimate. Read it from CAD (mass properties).', g: 'The kV of 0.15 V per motor turn per second suggests a direct drive.' },
  roller: { g: 'The roller gearbox and diameter are not in the robot code. Measure them.', rd: 'Assumed.' },
})

export const toolById = (id) => TOOLS.find((t) => t.id === id) ?? TOOLS[0]
export const defaults = (tool) => Object.fromEntries(Object.entries(toolById(tool).fields).map(([k, f]) => [k, f.def]))

function parse(f, raw, key) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return f.def
  if (f.type === 'bool') return raw === '1' || raw === 'true'
  if (f.type === 'opt') return f.options.includes(raw) ? raw : f.def
  const v = Number(raw)
  if (!Number.isFinite(v)) return f.def
  const count = ['n', 'g1', 'g2', 't1', 't2', 'lp'].includes(key)
  return Math.min(f.max, Math.max(f.min, count ? Math.round(v) : v))
}

/** The tool, units, data set and every value, from a URLSearchParams. Garbage falls back to the default; numbers clamp to bounds. */
export function decode(params) {
  const get = (k) => (typeof params.get === 'function' ? params.get(k) : params[k])
  const tool = toolById(get('t'))
  const values = Object.fromEntries(Object.entries(tool.fields).map(([k, f]) => [k, parse(f, k === 'd' ? get('distance') ?? get('d') : get(k), k)]))
  return { tool: tool.id, units: get('u') === 'imp' ? 'imperial' : 'metric', data: get('d') === 'dyno' ? 'dyno' : 'sheet', values }
}

const short = (v) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6))))

/** The query string for a state: only what differs from the defaults. */
export function encode({ tool, units = 'metric', data = 'sheet', values = {} }) {
  const t = toolById(tool)
  const p = new URLSearchParams()
  p.set('t', t.id)
  if (units === 'imperial') p.set('u', 'imp')
  if (data === 'dyno') p.set('d', 'dyno')
  for (const [k, f] of Object.entries(t.fields)) {
    const v = values[k]
    if (v === undefined || v === f.def) continue
    if (f.type === 'bool') p.set(k, v ? '1' : '0')
    else if (f.type === 'opt') p.set(k, v)
    else if (Number.isFinite(v) && Math.abs(v - f.def) > 1e-12) p.set(k === 'd' ? 'distance' : k, short(v))
  }
  return p.toString()
}

export const CONST = Object.freeze({ IN, LB })
