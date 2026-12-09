// The shared match plan (ledger 0046, migration 0060). Pure: shape, the
// compact stroke encoding, who may edit, and the suggested roles.
//
// The server checks the same shape (scouting_private.strategy_valid_plan in
// 0060_match_strategy.sql); tests/strategy-plan.test.js holds the limits here
// equal to the numbers in that file, so the two cannot drift.

export const LIMITS = Object.freeze({ strokes: 80, strokeChars: 800, note: 1000, auto: 60, teams: 6, plays: 10, playLabel: 24, playHint: 80 })
export const PHASES = Object.freeze([['auto', 'Auto'], ['teleop', 'Teleop'], ['end', 'Endgame']])
export const KINDS = Object.freeze([['path', 'Path'], ['arrow', 'Arrow']])

// FeDS 201 names its strategies before the event; these are the four the
// lead starts with and may rename or extend (match_strategy_plays_save).
export const DEFAULT_PLAYS = Object.freeze([
  { id: 'scorer', label: 'Scorer', hint: 'Cycle FUEL into the HUB' },
  { id: 'feeder', label: 'Feeder', hint: 'Bring FUEL to a scorer' },
  { id: 'defense', label: 'Defense', hint: 'Slow their best scorer, no pins' },
  { id: 'shuttle', label: 'Shuttle', hint: 'Pass FUEL home from the neutral zone' },
])

const SLUG = /^[a-z][a-z0-9_]{0,23}$/
const TEAM = /^[0-9]{1,5}$/
export const emptyPlan = () => ({ roles: {}, autos: {}, note: '', strokes: [] })

// ---- strokes: points as fractions of the field, 0..1, quantized to 1296
// steps and written as two base-36 characters each (4 per point).
const STEPS = 1295
const q = v => Math.max(0, Math.min(STEPS, Math.round(v * STEPS))).toString(36).padStart(2, '0')
export function encodePoints(points) {
  return (points ?? []).map(p => q(p.x) + q(p.y)).join('')
}
export function decodePoints(s) {
  const out = []
  if (typeof s !== 'string' || !/^[0-9a-z]*$/.test(s) || s.length % 4) return out
  for (let i = 0; i < s.length; i += 4) out.push({ x: parseInt(s.slice(i, i + 2), 36) / STEPS, y: parseInt(s.slice(i + 2, i + 4), 36) / STEPS })
  return out
}

/** Ramer-Douglas-Peucker: drop points within `tol` (field fractions) of the line. */
export function simplify(points, tol = 0.004) {
  if (!points || points.length < 3) return points ? [...points] : []
  const d = (p, a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy)
    return len ? Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len : Math.hypot(p.x - a.x, p.y - a.y)
  }
  let max = 0, at = 0
  for (let i = 1; i < points.length - 1; i++) { const v = d(points[i], points[0], points.at(-1)); if (v > max) { max = v; at = i } }
  if (max <= tol) return [points[0], points.at(-1)]
  return [...simplify(points.slice(0, at + 1), tol).slice(0, -1), ...simplify(points.slice(at), tol)]
}

/** A finished stroke for the plan, or null when it is too short to mean anything. */
export function makeStroke({ team, kind = 'path', phase = 'teleop', points }) {
  let pts = (points ?? []).filter(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))
  if (kind === 'arrow') pts = pts.length ? [pts[0], pts.at(-1)] : []
  else pts = simplify(pts)
  // Keep at most 200 points: thin evenly if a long scribble survives simplify.
  const cap = LIMITS.strokeChars / 4
  if (pts.length > cap) { const step = pts.length / cap; pts = Array.from({ length: cap }, (_, i) => pts[Math.floor(i * step)]); pts[cap - 1] = points.at(-1) }
  const p = encodePoints(pts)
  if (p.length < 8 || p.slice(0, 4) === p.slice(-4) && pts.length <= 2) return null
  return { r: Number(team) || 0, k: kind, ph: phase, p }
}

const isObj = v => v && typeof v === 'object' && !Array.isArray(v)

/** The first problem with a plan as a sentence, or null. The same rules as the server. */
export function planProblem(plan) {
  if (!isObj(plan)) return 'A plan is an object.'
  if (new TextEncoder().encode(JSON.stringify(plan)).length > 65536) return 'That plan is too big. Clear some drawing and save again.'
  if (Object.keys(plan).some(k => !['roles', 'autos', 'note', 'strokes'].includes(k))) return 'A plan has roles, autos, a note and strokes only.'
  if ('roles' in plan && (!isObj(plan.roles) || Object.keys(plan.roles).length > LIMITS.teams)) return 'Roles are up to six teams.'
  if ('roles' in plan && (Object.entries(plan.roles).some(([k, v]) => !TEAM.test(k) || typeof v !== 'string' || !SLUG.test(v)))) return 'Each role is a team number and a play.'
  if ('autos' in plan && (!isObj(plan.autos) || Object.keys(plan.autos).length > LIMITS.teams)) return 'Autos are up to six teams.'
  if ('autos' in plan && (Object.entries(plan.autos).some(([k, v]) => !TEAM.test(k) || typeof v !== 'string' || v.length > LIMITS.auto))) return 'Each auto is a team number and up to 60 characters.'
  if ('note' in plan && (typeof plan.note !== 'string' || plan.note.length > LIMITS.note)) return 'The note is up to 1000 characters.'
  if ('strokes' in plan) {
    if (!Array.isArray(plan.strokes) || plan.strokes.length > LIMITS.strokes) return 'A drawing is up to 80 strokes.'
    if (plan.strokes.some(s => !isObj(s) || Object.keys(s).some(k => !['r', 'k', 'ph', 'p'].includes(k)) || !Number.isInteger(s.r) || s.r < 0 || s.r > 99999
      || !['path', 'arrow'].includes(s.k) || !PHASES.some(([p]) => p === s.ph) || typeof s.p !== 'string' || !/^[0-9a-z]+$/.test(s.p) || s.p.length < 8 || s.p.length > LIMITS.strokeChars || s.p.length % 4)) return 'Each stroke is a robot, a path or arrow, a phase and its points.'
  }
  return null
}

/** What gets sent: only the four keys, empty values dropped from roles and autos. */
export function cleanPlan(plan) {
  const roles = Object.fromEntries(Object.entries(plan?.roles ?? {}).filter(([k, v]) => TEAM.test(k) && SLUG.test(v ?? '')))
  const autos = Object.fromEntries(Object.entries(plan?.autos ?? {}).map(([k, v]) => [k, String(v ?? '').trim().slice(0, LIMITS.auto)]).filter(([k, v]) => TEAM.test(k) && v))
  return { roles, autos, note: String(plan?.note ?? '').slice(0, LIMITS.note), strokes: (plan?.strokes ?? []).slice(0, LIMITS.strokes) }
}

/** A plan read from the server or a draft, with the stamps removed. */
export function restorePlan(value) {
  const p = cleanPlan(value ?? {})
  p.strokes = p.strokes.filter(s => isObj(s) && ['path', 'arrow'].includes(s.k) && typeof s.p === 'string' && decodePoints(s.p).length >= 2)
  return p
}

/** Plans are equal for saving purposes (ignores who and when). */
export const samePlan = (a, b) => JSON.stringify(cleanPlan(a)) === JSON.stringify(cleanPlan(b))

/** The plays a lead offers, or the defaults. */
export function playsOf(value) {
  const list = Array.isArray(value) ? value.filter(p => isObj(p) && SLUG.test(p.id ?? '') && typeof p.label === 'string' && p.label.trim()) : []
  return list.length ? list : DEFAULT_PLAYS
}

/** A play list a lead typed, cleaned to what the server accepts (ids made from names). */
export function cleanPlays(list) {
  const seen = new Set()
  return (list ?? []).map(p => {
    const label = String(p.label ?? '').trim().slice(0, LIMITS.playLabel)
    let id = p.id && SLUG.test(p.id) ? p.id : label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 24)
    if (!id) id = 'play'
    let base = id, n = 2
    while (seen.has(id)) id = `${base.slice(0, 21)}_${n++}`
    seen.add(id)
    const hint = String(p.hint ?? '').trim().slice(0, LIMITS.playHint)
    return { id, label, ...(hint ? { hint } : {}) }
  }).filter(p => p.label).slice(0, LIMITS.plays)
}

/**
 * May this viewer change this match plan? access: { manager, coach: [[from,
 * to] | [null, null]] } from match_strategy_get. The server decides; this
 * only hides controls that would be refused.
 */
export function canEditPlan(access, matchKey) {
  if (access?.manager) return true
  const m = /^qm(\d+)$/.exec(String(matchKey ?? ''))
  return (access?.coach ?? []).some(r => Array.isArray(r) && (r[0] == null || (m && Number(m[1]) >= r[0] && Number(m[1]) <= r[1])))
}

/**
 * Suggested roles for our alliance from the data: the two robots with the
 * most expected FUEL score; the third plays defense when its defense rating
 * is at least 3 of 5 and the opponents have a scorer worth stopping (their
 * best is at least as strong as our third robot), otherwise it feeds.
 * rows: pick board rows (board.js) for our three robots and their three.
 */
export function suggestRoles(ours, theirs, plays = DEFAULT_PLAYS) {
  const has = id => plays.some(p => p.id === id)
  const fuel = r => (Number.isFinite(r?.fuel) ? r.fuel : Number.isFinite(r?.points) ? r.points : -1)
  const sorted = [...(ours ?? [])].filter(Boolean).sort((a, b) => fuel(b) - fuel(a) || a.id - b.id)
  const out = {}
  sorted.forEach((r, i) => { if (i < 2 && has('scorer')) out[String(r.id)] = 'scorer' })
  const third = sorted[2]
  if (third) {
    const bestThem = Math.max(-1, ...(theirs ?? []).map(fuel))
    const d = third.signals?.defense
    if (has('defense') && Number.isFinite(d) && d * 5 >= 3 && bestThem >= fuel(third)) out[String(third.id)] = 'defense'
    else if (has('feeder')) out[String(third.id)] = 'feeder'
    else if (has('scorer')) out[String(third.id)] = 'scorer'
  }
  return out
}

/** The opponent the defense should slow: their highest expected scorer. */
export function threatOf(theirs) {
  return [...(theirs ?? [])].filter(r => Number.isFinite(r?.points)).sort((a, b) => b.points - a.points)[0] ?? null
}
