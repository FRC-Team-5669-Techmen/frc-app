// Units for /robot/calc (ledger 0041). Every calculator stores and computes SI;
// these turn a value of a KIND into what the person chose to see, and back.

export const KINDS = Object.freeze({
  length: { metric: { u: 'm', f: 1, d: 2 }, imperial: { u: 'ft', f: 3.28084, d: 2 } },
  small: { metric: { u: 'mm', f: 1000, d: 0 }, imperial: { u: 'in', f: 39.3701, d: 2 } },
  mass: { metric: { u: 'kg', f: 1, d: 1 }, imperial: { u: 'lb', f: 2.20462, d: 1 } },
  speed: { metric: { u: 'm/s', f: 1, d: 2 }, imperial: { u: 'ft/s', f: 3.28084, d: 1 } },
  force: { metric: { u: 'N', f: 1, d: 0 }, imperial: { u: 'lbf', f: 0.224809, d: 0 } },
  torque: { metric: { u: 'N·m', f: 1, d: 2 }, imperial: { u: 'in·lbf', f: 8.85075, d: 1 } },
  inertia: { metric: { u: 'kg·m²', f: 1, d: 5 }, imperial: { u: 'lb·in²', f: 3417.17, d: 2 } },
  angle: { metric: { u: '°', f: 180 / Math.PI, d: 0 }, imperial: { u: '°', f: 180 / Math.PI, d: 0 } },
})

export const unitOf = (kind, system) => (KINDS[kind] ? KINDS[kind][system === 'imperial' ? 'imperial' : 'metric'] : { u: '', f: 1, d: 2 })
export const toShown = (si, kind, system) => si * unitOf(kind, system).f
export const fromShown = (v, kind, system) => v / unitOf(kind, system).f

/** "4.54 m/s". null or non-finite reads as a dash. */
export function fmt(si, kind, system, digits) {
  if (si === null || si === undefined || !Number.isFinite(si)) return '--'
  const u = unitOf(kind, system)
  const d = digits ?? u.d
  return `${(si * u.f).toFixed(d)} ${u.u}`
}
export const num = (v, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '--' : v.toFixed(d))
