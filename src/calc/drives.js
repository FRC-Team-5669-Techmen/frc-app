// Belts, chain and gears for /robot/calc (ledger 0041). Pure, inches in and out.
//
// Belt and chain center distance is solved EXACTLY from the wrap geometry,
// not from the textbook approximation:
//   L = 2 C cos(a) + pi (R + r) + 2 a (R - r),   sin(a) = (R - r) / C
// with R, r the pitch radii (teeth * pitch / 2 pi). Chain is the same
// geometry counted in links (see wrapRadius). The sprocket's true pitch radius,
// p / (2 sin(pi / N)), is what pitchRadius reports for clearance.
// The equal-pulley case reduces to WCP's own formula,
// C = (belt teeth - pulley teeth) / 2 * pitch, which the tests check.

export const MM = 1 / 25.4

export const BELTS = Object.freeze([
  { id: 'htd5', label: 'HTD 5 mm', pitch: 5 * MM, kind: 'belt' },
  { id: 'gt2', label: 'GT2 3 mm', pitch: 3 * MM, kind: 'belt' },
  { id: 'chain25', label: '#25 chain', pitch: 0.25, kind: 'chain' },
  { id: 'chain35', label: '#35 chain', pitch: 0.375, kind: 'chain' },
])
export const beltById = (id) => BELTS.find((b) => b.id === id) ?? BELTS[0]

export function pitchRadius(kind, pitch, teeth) {
  return kind === 'chain' ? pitch / (2 * Math.sin(Math.PI / teeth)) : (teeth * pitch) / (2 * Math.PI)
}

// The wrap uses teeth * pitch / 2 pi for chain too: a link-counted loop puts
// N / 2 links on a half wrap, which is what the standard chain formula assumes.
const wrapRadius = (pitch, teeth) => (teeth * pitch) / (2 * Math.PI)
const clearance = (b, a, c) => pitchRadius(b.kind, b.pitch, a) + pitchRadius(b.kind, b.pitch, c)
const wrapLength = (C, R, r) => {
  const a = Math.asin((R - r) / C)
  return 2 * C * Math.cos(a) + Math.PI * (R + r) + 2 * a * (R - r)
}

/** Exact center distance (in) for a loop of `loopTeeth` (links for chain) on two pulleys. null when the loop is too short. */
export function centerDistance({ type = 'htd5', teeth1, teeth2, loopTeeth }) {
  const b = beltById(type)
  const R = wrapRadius(b.pitch, Math.max(teeth1, teeth2))
  const r = wrapRadius(b.pitch, Math.min(teeth1, teeth2))
  const L = loopTeeth * b.pitch
  let lo = R - r + 1e-9, hi = L / 2
  if (lo >= hi || wrapLength(lo, R, r) > L) return null
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2
    if (wrapLength(mid, R, r) < L) lo = mid; else hi = mid
  }
  const C = (lo + hi) / 2
  return C > clearance(b, teeth1, teeth2) ? C : null // pulleys must not overlap
}

/** Loop length in teeth (links) for a wanted center distance; not an integer. */
export function loopFor({ type = 'htd5', teeth1, teeth2, center }) {
  const b = beltById(type)
  const R = wrapRadius(b.pitch, Math.max(teeth1, teeth2))
  const r = wrapRadius(b.pitch, Math.min(teeth1, teeth2))
  if (center <= clearance(b, teeth1, teeth2)) return null
  return wrapLength(center, R, r) / b.pitch
}

/** The loops on either side of a wanted center distance, with their exact centers. Belts in 5-tooth steps, chain in even links. */
export function nearestLoops({ type = 'htd5', teeth1, teeth2, center, step }) {
  const b = beltById(type)
  const inc = step ?? (b.kind === 'chain' ? 2 : 5)
  const exact = loopFor({ type, teeth1, teeth2, center })
  if (exact === null) return { exact, options: [] }
  const below = Math.floor(exact / inc) * inc
  const out = []
  for (const n of [below - inc, below, below + inc, below + 2 * inc]) {
    if (n <= 0) continue
    const c = centerDistance({ type, teeth1, teeth2, loopTeeth: n })
    if (c !== null) out.push({ loop: n, center: c, off: c - center })
  }
  return { exact, options: out }
}

/** Gear center distance (in) for diametral pitch DP: the sum of pitch diameters over two. */
export const gearCenter = ({ dp = 20, teeth1, teeth2 }) => (teeth1 + teeth2) / (2 * dp)

/** Total reduction of a list of [driving, driven] stages. */
export const stackRatio = (stages) => stages.reduce((r, [a, b]) => (a > 0 && b > 0 ? (r * b) / a : r), 1)
