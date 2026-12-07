// Shift pings (ledger 0037, migration 0053): a scout hears when their
// scouting shift is about to start and when it is over, counted in MATCHES,
// never minutes, because the field runs late (shifts.js).
//
// The research behind the numbers is in docs/history/scout-shift-pings-0037.md:
// The Blue Alliance sends its "upcoming match" notice when match N-2 posts its
// score, and Nexus calls teams at Now queuing and On deck, two matches out.
// So a shift's start ping goes out 2 matches ahead (PING_LEAD), about 15
// minutes at a normal cycle, which is the time it takes to walk from the pit
// to the stands. A lead may change it to 1 to 4 per event.
//
// THE SAME RULE LIVES TWICE, ON PURPOSE. The pings themselves are sent by
// public.scouting_shift_pings_run in supabase/migrations/0053_scout_shift_pings.sql,
// on pg_cron, so they go out with nobody's browser open; this file is the copy
// the Now panel's in-app notice uses. tests/scouting-shift-pings.test.js holds
// the constants here equal to the SQL's, and 0053_scout_shift_pings_rls_test.sql
// runs the same timing cases against the SQL. Change both together.
//
// Pure functions only.
import { matchNumber, liveField, MAX_MATCH } from './shifts.js'

export const PING_LEAD = 2
export const PING_LEAD_MIN = 1
export const PING_LEAD_MAX = 4
/** An end ping is still worth sending this many matches after the last one. */
export const END_WINDOW = 2
/**
 * Two assignments this close (in match numbers) are one shift: a short gap is
 * not a break worth an "ended" and a "starting" ping two matches apart. With
 * the default lead, a scout who sits out 3 or fewer matches stays on shift.
 * lead + 2 keeps an end window and the next start window from ever landing on
 * the same match.
 */
export const shiftGap = lead => leadOf(lead) + END_WINDOW

export function leadOf(lead) {
  return Number.isInteger(lead) && lead >= PING_LEAD_MIN && lead <= PING_LEAD_MAX ? lead : PING_LEAD
}

const active = r => r?.kind === 'assignment' && r.payload?.status !== 'cancelled'

/**
 * One member's shifts: runs of their assigned qualification matches, split
 * wherever the gap is wider than shiftGap(lead). Each is
 * { start, end, matches: [{ n, rows }] }, in match order. Assignments with
 * no qualification number (practice, playoffs) are not part of any shift.
 */
export function memberShifts(records, memberId, lead) {
  const gap = shiftGap(lead)
  const by = new Map()
  for (const r of records ?? []) {
    if (!active(r) || r.payload?.assignee !== memberId) continue
    const n = matchNumber(r.match_key)
    if (n === null) continue
    if (!by.has(n)) by.set(n, [])
    by.get(n).push(r)
  }
  const out = []
  for (const n of [...by.keys()].sort((a, b) => a - b)) {
    const rows = by.get(n).sort((a, b) => (a.team_number ?? 0) - (b.team_number ?? 0))
    const last = out.at(-1)
    if (last && n - last.end <= gap) { last.end = n; last.matches.push({ n, rows }) }
    else out.push({ start: n, end: n, matches: [{ n, rows }] })
  }
  return out
}

/**
 * Which ping a shift is due at the current match, or null.
 *   'start' while now is from start - lead to start (the start match itself
 *           still counts, so a field that skipped ahead still says "you're on")
 *   'end'   while now is from end + 1 to end + END_WINDOW
 * Further out than either window, nothing: a field that jumped a long way
 * never sends a stale ping.
 */
export function shiftPing(shift, now, lead) {
  if (!shift || !Number.isInteger(now) || now < 1) return null
  const L = leadOf(lead)
  if (now >= shift.start - L && now <= shift.start) return 'start'
  if (now >= shift.end + 1 && now <= shift.end + END_WINDOW) return 'end'
  return null
}

/** Every ping due for a member now: [{ kind, shift, next, key }]. key is what the SQL dedupes on. */
export function duePings(records, memberId, now, lead) {
  const shifts = memberShifts(records, memberId, lead)
  const out = []
  shifts.forEach((shift, i) => {
    const kind = shiftPing(shift, now, lead)
    if (kind) out.push({ kind, shift, next: shifts[i + 1] ?? null, key: kind === 'start' ? `s:${shift.start}` : `e:${shift.end}` })
  })
  return out
}

/**
 * The match number to report to the server for its pings: the live field
 * (Nexus's on-field match, or the first unscored match on The Blue Alliance),
 * or one past the last qualification once every one is scored, so the last
 * shift of the day still gets its "done" ping. { match, via } or a null match.
 */
export function fieldReport(schedule, queue) {
  const quals = (schedule ?? []).filter(m => Number.isInteger(m?.n) && m.n >= 1 && m.n <= MAX_MATCH)
  if (quals.length && quals.every(m => m.played)) {
    const last = quals.at(-1).n
    return { match: Math.min(MAX_MATCH, last + 1), via: 'tba' }
  }
  return liveField(schedule, queue)
}

/** "Red 2" for a team in a match on the schedule, or null. */
export function stationFor(schedule, n, team) {
  const m = (schedule ?? []).find(x => x?.n === n)
  if (!m) return null
  const r = (m.red ?? []).indexOf(team), b = (m.blue ?? []).indexOf(team)
  if (r >= 0) return `Red ${r + 1}`
  if (b >= 0) return `Blue ${b + 1}`
  return null
}

const range = s => s.start === s.end ? `Q${s.start}` : `Q${s.start} to Q${s.end}`

/** What the first match of a shift asks of the scout: "team 254 Cheesy, Red 2" or "super scout, red alliance". */
export function firstJob(shift, { schedule, nameFor } = {}) {
  const first = shift.matches[0]
  const sup = first.rows.find(r => r.payload?.role === 'super')
  if (sup) return sup.payload?.alliance ? `super scout, ${sup.payload.alliance} alliance` : 'super scout'
  return first.rows.map(r => {
    const name = nameFor?.(r.team_number)
    const station = stationFor(schedule, first.n, r.team_number)
    return `team ${r.team_number}${name ? ` ${name}` : ''}${station ? `, ${station}` : ''}`
  }).join('; ')
}

/**
 * The words of a ping. The push the server sends says the same thing without
 * the station (the database has no match schedule); the in-app notice adds it.
 */
export function pingText(kind, shift, { now, lead, meetAt, schedule, nameFor, next } = {}) {
  if (kind === 'start') {
    const away = Number.isInteger(now) ? shift.start - now : leadOf(lead)
    const title = away <= 0 ? `Scouting now: Q${shift.start}` : `Scouting in ${away} ${away === 1 ? 'match' : 'matches'}: Q${shift.start}`
    const where = meetAt ? ` Sit: ${meetAt}.` : ''
    return { title, body: `First: ${firstJob(shift, { schedule, nameFor })}. Your shift is ${range(shift)}.${where}` }
  }
  return {
    title: 'Scouting shift done',
    body: `You finished ${range(shift)}. ${next ? `Next shift: Q${next.start}.` : 'No more shifts for you yet.'}`,
  }
}
