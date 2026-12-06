// "Plan it for me" for the scouting shift planner (2026-12-06, Mr. Pina:
// scouting "as automated as possible without lowering quality, with user
// overrides"). Pure: everything the planner used to need typed or tapped is
// filled from what the app already knows, and every value stays editable.
//
//   schedule   The Blue Alliance's qualification schedule (eventLink.scheduleFrom),
//              so nobody imports or pastes it
//   range      from the first qualification without a posted score to the end,
//              so a plan made mid-event never assigns matches already played
//   scouts     the people ASSIGNED as scouts on this event's role board; with
//              none, every eligible scout except the drive team (Mr. Pina's
//              rotation rule: everyone but the drive team scouts, roleRules.js)
//
//   crews      scouts split into crews that take turns: a crew scouts a
//              6-match shift (about 45 minutes), then rests while the others
//              scout. Research, 2026-12-06: 1678 Citrus Circuits ran 45-minute
//              shifts with required breaks (2019 scouting whitepaper); the
//              Chief Delphi schedule generator rotates a scout out after 4
//              matches in a row and never allows more than 8; a team whose
//              scouted share rose from 12% to 97% did it by lengthening breaks.
//              Before this, the planner spread everyone over every match, so
//              nobody ever got a real break.
//
// Choices a lead already made in the planner (scouts picked, a pasted
// schedule with no Blue Alliance one to replace it) are kept.
import { DRIVE_TEAM } from '../roleRules.js'
import { statusOf } from '../roleBoard.js'
import { PAIR_MIN } from './schedule.js'
import { matchNumber } from './shifts.js'

/** Matches in one crew shift: about 45 minutes at a 7 to 8 minute cycle. */
export const SHIFT_MATCHES = 6

/**
 * Split robot scouts into crews that take turns.
 * ids: robot scout ids in order; coverage: the planner's 'auto' | 'single' | 'pairs'.
 * Returns { coverage, perRobot, groups: [[id]] }: one group means no breaks are possible.
 * 'auto' keeps breaks first: pairs only when two full crews of pairs (24+) exist.
 */
export function crewPlan(ids, coverage = 'auto') {
  const n = ids.length
  const perRobot = coverage === 'pairs' ? 2 : coverage === 'single' ? 1 : n >= 2 * 6 * 2 ? 2 : 1
  const count = Math.max(1, Math.floor(n / (6 * perRobot)))
  const groups = Array.from({ length: count }, () => [])
  ids.forEach((id, i) => groups[i % count].push(id))
  const resolved = coverage === 'auto' ? (perRobot === 2 ? 'pairs' : n >= PAIR_MIN ? 'single' : 'auto') : coverage
  return { coverage: resolved, perRobot, groups }
}

/** Which crew scouts qualification match n: shifts line up with the Now panel's blocks (Q1-6, Q7-12, ...). */
export function crewFor(n, count, size = SHIFT_MATCHES) {
  return Number.isInteger(n) && n >= 1 && count >= 1 ? Math.floor((n - 1) / size) % count : null
}

/**
 * The matches each crew member is off duty for: { [id]: [match key] }.
 * crews: { size, groups } from a plan; matches: [{ key }]. Playoff and
 * practice keys have no crew and stay open to everyone. Null when the plan
 * has no crews, or the scouts on the planner no longer match them.
 */
export function crewUnavailable(crews, matches, scoutIds) {
  if (!crews?.groups?.length || crews.groups.length < 2) return null
  const inCrews = crews.groups.flat()
  if (scoutIds && (scoutIds.length !== inCrews.length || scoutIds.some(id => !inCrews.includes(id)))) return null
  const out = {}
  crews.groups.forEach((group, g) => {
    const off = (matches ?? []).filter(m => { const c = crewFor(matchNumber(m.key), crews.groups.length, crews.size); return c !== null && c !== g }).map(m => m.key)
    for (const id of group) out[id] = off
  })
  return out
}

/** Planner matches ({ key, teams }) from an eventLink schedule; matches with no teams yet are left out. */
export function plannerMatches(schedule) {
  return (schedule ?? []).map(m => ({ key: m.key, teams: [...(m.red ?? []), ...(m.blue ?? [])].filter(t => Number.isInteger(t) && t > 0) }))
    .filter(m => m.key && m.teams.length && new Set(m.teams).size === m.teams.length && m.teams.length <= 6)
}

/** Index (into plannerMatches) of the first match without a posted score; 0 before any score, -1 when all are scored. */
export function firstOpenIndex(schedule) {
  const usable = (schedule ?? []).filter(m => plannerMatches([m]).length)
  if (!usable.length) return 0
  const i = usable.findIndex(m => !m.played)
  return i
}

/**
 * Who the plan should use as robot scouts.
 * members: [{ id }] eligible scouts (scouting_roster); board: role_board's answer or null.
 * Returns { ids, reason: 'board' | 'all-but-drive' | 'all' }.
 */
export function suggestScouts(members, board) {
  const eligible = (members ?? []).map(m => m?.id).filter(Boolean)
  const assigned = (board?.slots ?? []).flatMap(s => (s.requests ?? []).filter(r => statusOf(r) === 'assigned'))
  const drive = new Set([...assigned, ...(board?.assigned ?? [])].filter(r => DRIVE_TEAM.includes(r?.role)).map(r => r.member_id))
  const boardScouts = new Set(assigned.filter(r => r.role === 'scout').map(r => r.member_id))
  const fromBoard = eligible.filter(id => boardScouts.has(id) && !drive.has(id))
  if (fromBoard.length) return { ids: fromBoard, reason: 'board' }
  return { ids: eligible.filter(id => !drive.has(id)), reason: drive.size ? 'all-but-drive' : 'all' }
}

export const SCOUT_REASON = Object.freeze({
  board: 'the scouts assigned on the role board',
  'all-but-drive': 'everyone eligible except the drive team',
  all: 'everyone eligible (no drive team is on the role board yet)',
})

/**
 * The planner config "Plan it for me" produces from the current one.
 * Returns { config, notes: [string], error: string | null }.
 */
export function autoPlanConfig({ config, schedule, members, board, now = new Date() }) {
  const notes = []
  let next = { ...config, coverage: config.coverage ?? 'auto', mode: 'live' }
  const fromField = plannerMatches(schedule)
  if (fromField.length) {
    const open = firstOpenIndex(schedule)
    if (open === -1) return { config, notes, error: 'Every qualification match already has a score. Nothing is left to plan.' }
    next = { ...next, matches: fromField, text: '', source: 'The Blue Alliance (automatic)', fetchedAt: now.toISOString(), start: String(open), end: '' }
    notes.push(open > 0 ? `Schedule from The Blue Alliance, starting at ${fromField[open].key} (the first match without a score).` : `Schedule from The Blue Alliance, all ${fromField.length} qualification matches.`)
  } else if (!(config.matches?.length) && !String(config.text ?? '').trim()) {
    return { config, notes, error: 'The Blue Alliance has not posted this event\'s match schedule yet. Paste one below, or try again once it is posted.' }
  } else notes.push('Kept the schedule already in the planner (The Blue Alliance has none yet).')
  const eligible = new Set((members ?? []).map(m => m.id))
  const chosen = (config.scouts ?? []).filter(id => eligible.has(id))
  if (chosen.length) notes.push(`Kept the ${chosen.length} robot ${chosen.length === 1 ? "scout" : "scouts"} already chosen.`)
  else {
    const s = suggestScouts(members, board)
    if (!s.ids.length) return { config, notes, error: 'No eligible scouts are loaded. Refresh the event online.' }
    const supers = new Set(config.supers ?? [])
    next = { ...next, scouts: s.ids.filter(id => !supers.has(id)) }
    notes.push(`Robot scouts: ${SCOUT_REASON[s.reason]} (${next.scouts.length}).`)
  }
  const robotIds = (next.scouts ?? []).filter(id => eligible.has(id) && !(next.supers ?? []).includes(id))
  const crew = crewPlan(robotIds, config.coverage ?? 'auto')
  const nameOf = id => { const m = (members ?? []).find(x => x.id === id); return m?.nickname || m?.full_name || 'a scout' }
  if (crew.groups.length > 1) {
    const rest = (crew.groups.length - 1) * SHIFT_MATCHES
    next = { ...next, coverage: crew.coverage, blockSize: String(SHIFT_MATCHES), crews: { size: SHIFT_MATCHES, groups: crew.groups } }
    notes.push(`${crew.groups.length} crews take turns: each scouts ${SHIFT_MATCHES} matches (about 45 minutes), then rests for ${rest}. ${crew.perRobot === 2 ? 'Two scouts watch every robot.' : 'One scout per robot.'}`)
    crew.groups.forEach((g, i) => notes.push(`Crew ${i + 1}: ${g.map(nameOf).join(', ')}.`))
  } else {
    next = { ...next, crews: null }
    notes.push(`No breaks yet: crews need at least ${6 * 2 * crew.perRobot} robot scouts (${robotIds.length} now), so everyone scouts until more join.`)
  }
  return { config: next, notes, error: null }
}
