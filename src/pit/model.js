// The pit display (ledger 0045): every number the TV in our pit shows, worked
// out here and nowhere else. Pure: no React, no Supabase, no clock (the time
// is always an argument), so tests/pit-model.test.js can hold each rule.
//
// Inputs are what the app already reads:
//   - The Blue Alliance feed (eventLink.useEventFeed), compacted by
//     pickRank.compactMatches: { key, level, red: { teams, score, rp }, blue }.
//   - The Nexus field queue (eventLink.useFieldQueue, api/nexus.js): the match
//     on the field, the match queuing, and per match the estimated times.
//   - The pick board's team ratings (board.rankRows over confirmed scouting).
//   - The battery board (batteries.batteryBoard).
// Nothing here invents a number: a value nobody measured is null and the
// page shows "--" for it.
import { rankingFromMatches } from '../scouting/pickRank.js'

export const OUR_TEAM = 5669
// A qualification cycle at an FRC event is scheduled at 6 to 8 minutes; 7 is
// the middle. Only used when Nexus gives no estimated time, and the page says
// "about" whenever it is.
export const CYCLE_MINUTES = 7
// FIRST queues a match about 2 matches before it plays (the queue line holds
// the next two matches). Used only for the estimate without Nexus.
export const QUEUE_LEAD_MATCHES = 2

const finite = v => typeof v === 'number' && Number.isFinite(v)
const MIN = 60e3

/** 'qm12' or '2026cabl_qm12' -> 'Q12'; 'sf3m1' -> 'Playoff 3'; 'f1m2' -> 'Final 2'. */
export function matchLabel(key) {
  const k = String(key ?? '').replace(/^\d{4}[a-z0-9]+_/, '')
  let m
  if ((m = /^qm(\d+)$/.exec(k))) return `Q${m[1]}`
  if ((m = /^sf(\d+)m(\d+)$/.exec(k))) return `Playoff ${m[1]}`
  if ((m = /^f(\d+)m(\d+)$/.exec(k))) return `Final ${m[2]}`
  if ((m = /^qf(\d+)m(\d+)$/.exec(k))) return `QF${m[1]}-${m[2]}`
  if ((m = /^pm(\d+)$/.exec(k))) return `Practice ${m[1]}`
  return k || '--'
}

/** Sort weight: qualifications by number, then playoffs (sf by set), then finals. */
export function matchSort(key) {
  const k = String(key ?? '').replace(/^\d{4}[a-z0-9]+_/, '')
  let m
  if ((m = /^qm(\d+)$/.exec(k))) return 1000 + Number(m[1])
  if ((m = /^(?:qf|sf)(\d+)m(\d+)$/.exec(k))) return 5000 + Number(m[1]) * 10 + Number(m[2])
  if ((m = /^f(\d+)m(\d+)$/.exec(k))) return 9000 + Number(m[2])
  return 0
}

/** The qualification number of a key, or null. */
export function qualNumber(key) {
  const m = /(?:^|_)qm(\d+)$/.exec(String(key ?? ''))
  return m ? Number(m[1]) : null
}

const played = m => finite(m?.red?.score) && finite(m?.blue?.score)

/**
 * Every match a team is in, in play order, from compactMatches:
 * [{ key, label, level, n, alliance: 'red' | 'blue', station, partners,
 *    opponents, played, ourScore, theirScore, result: 'W' | 'L' | 'T' | null }].
 */
export function ourSchedule(matches, team = OUR_TEAM) {
  const t = Number(team)
  return (matches ?? []).flatMap(m => {
    const red = (m?.red?.teams ?? []).map(Number), blue = (m?.blue?.teams ?? []).map(Number)
    const alliance = red.includes(t) ? 'red' : blue.includes(t) ? 'blue' : null
    if (!alliance) return []
    const mine = alliance === 'red' ? red : blue, theirs = alliance === 'red' ? blue : red
    const ourScore = played(m) ? m[alliance].score : null
    const theirScore = played(m) ? m[alliance === 'red' ? 'blue' : 'red'].score : null
    const result = ourScore === null ? null : ourScore > theirScore ? 'W' : ourScore < theirScore ? 'L' : 'T'
    return [{ key: m.key, label: matchLabel(m.key), level: m.level ?? null, n: qualNumber(m.key), alliance, station: mine.indexOf(t) + 1,
      partners: mine.filter(x => x !== t), opponents: theirs, teams: { red, blue }, played: played(m), ourScore, theirScore, result }]
  }).sort((a, b) => matchSort(a.key) - matchSort(b.key))
}

/** The next match we have not played (null when every one is played or none is scheduled). */
export function nextMatch(ours) {
  return (ours ?? []).find(m => !m.played) ?? null
}

/** Win, loss and tie counts over played QUALIFICATION matches. */
export function record(ours) {
  const q = (ours ?? []).filter(m => m.played && m.n !== null)
  return { w: q.filter(m => m.result === 'W').length, l: q.filter(m => m.result === 'L').length, t: q.filter(m => m.result === 'T').length, played: q.length }
}

/**
 * Qualification rankings from the results (pickRank.rankingFromMatches:
 * average RP, then average score). [{ rank, team, avgRp, avgScore, n }].
 */
export function rankings(matches) {
  return rankingFromMatches(matches ?? []).map((r, i) => ({ rank: i + 1, team: Number(r.team), avgRp: r.avgRp, avgScore: r.avgScore, n: r.n }))
}

/** The Nexus match with this label (Nexus writes "Qualification 12", "Playoff 3", "Final 1"). */
export function nexusMatchFor(nexusMatches, key) {
  const label = matchLabel(key)
  const n = qualNumber(key)
  return (nexusMatches ?? []).find(m => {
    const l = String(m?.label ?? '').trim()
    if (n !== null) return new RegExp(`^(?:qualification|quals?|q)\\s*${n}$`, 'i').test(l)
    return l.toLowerCase() === label.toLowerCase()
  }) ?? null
}

/**
 * How far the field is behind (+) or ahead (-) of its printed schedule, in
 * whole minutes, from Nexus: the latest match that has both a scheduled start
 * and an estimated (or actual) start. null without Nexus times.
 */
export function schedulePace(nexusMatches) {
  const withBoth = (nexusMatches ?? []).filter(m => finite(m?.times?.scheduledStartTime) && finite(m?.times?.estimatedStartTime))
  if (!withBoth.length) return null
  // The first match not yet finished carries the current estimate.
  const upcoming = withBoth.find(m => !/completed|on field/i.test(String(m.status ?? ''))) ?? withBoth.at(-1)
  return Math.round((upcoming.times.estimatedStartTime - upcoming.times.scheduledStartTime) / MIN)
}

/**
 * The countdown for our next match. Order of trust:
 *   1. Nexus's own estimate for that match (queue time, then on-field time).
 *   2. An estimate from matches away x CYCLE_MINUTES (says "about").
 * Returns { phase, at, ms, away, source } where phase is 'on_field',
 * 'queuing', 'on_deck', 'queue_in', 'estimate' or 'none'; ms is null when
 * there is no time.
 */
export function countdown(next, { nexusMatches = [], fieldMatch = null, nowQueuing = null, now }) {
  if (!next) return { phase: 'none', at: null, ms: null, away: null, source: null }
  const away = next.n !== null && Number.isInteger(fieldMatch) ? Math.max(0, next.n - fieldMatch) : null
  const nx = nexusMatchFor(nexusMatches, next.key)
  const status = String(nx?.status ?? '')
  if (/on field/i.test(status) || (away === 0 && next.n !== null)) return { phase: 'on_field', at: null, ms: null, away: 0, source: nx ? 'nexus' : 'field' }
  if (/now queuing|queuing$/i.test(status) && !/soon/i.test(status)) return { phase: 'queuing', at: null, ms: null, away, source: 'nexus' }
  if (/on deck/i.test(status)) return { phase: 'on_deck', at: null, ms: null, away, source: 'nexus' }
  if (next.n !== null && Number.isInteger(nowQueuing) && nowQueuing >= next.n) return { phase: 'queuing', at: null, ms: null, away, source: 'nexus' }
  const t = nx?.times ?? {}
  const queueAt = [t.estimatedQueueTime, t.estimatedOnFieldTime, t.estimatedStartTime].find(finite)
  if (finite(queueAt)) return { phase: 'queue_in', at: queueAt, ms: Math.max(0, queueAt - now), away, source: 'nexus' }
  if (away !== null) {
    const ms = Math.max(0, away - QUEUE_LEAD_MATCHES) * CYCLE_MINUTES * MIN
    return { phase: 'estimate', at: now + ms, ms, away, source: 'estimate' }
  }
  return { phase: 'none', at: null, ms: null, away: null, source: null }
}

/** 754000 -> '12:34'; 3_720_000 -> '1:02:00'. */
export function clockText(ms) {
  if (!finite(ms) || ms < 0) return '--'
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  const two = v => String(v).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`
}

/**
 * An alliance's predicted score: the sum of each robot's expected points a
 * match (the pick board's value). A robot with no value is listed in
 * `unknown`, and the alliance gets no prediction unless at least two of its
 * three robots are known (a guess off one robot is not a prediction).
 */
export function alliancePrediction(teams, valueOf) {
  const known = [], unknown = []
  for (const t of teams ?? []) { const v = valueOf(Number(t)); if (finite(v)) known.push(v); else unknown.push(Number(t)) }
  if (known.length < 2) return { points: null, known: known.length, unknown }
  // A missing third robot counts as the average of the two known.
  const mean = known.reduce((s, x) => s + x, 0) / known.length
  return { points: Math.round(known.reduce((s, x) => s + x, 0) + mean * unknown.length), known: known.length, unknown }
}

/** Standard normal CDF (Abramowitz and Stegun 7.1.26, error under 1.5e-7). */
export function normalCdf(z) {
  const x = Math.abs(z) / Math.SQRT2
  const t = 1 / (1 + 0.3275911 * x)
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf)
}

/**
 * How far a real margin lands from the predicted one, as a standard
 * deviation, from the event's own played qualification matches (the same
 * ratings, so it measures this model on this field). Under 8 played matches
 * with both alliances rated, 30 percent of an average alliance score (and
 * never under 10 points) stands in.
 */
export function marginSpread(matches, valueOf, { min = 8 } = {}) {
  const errs = [], scores = []
  for (const m of matches ?? []) {
    if (m.level !== 'qm' || !played(m)) continue
    scores.push(m.red.score, m.blue.score)
    const r = alliancePrediction(m.red.teams, valueOf).points, b = alliancePrediction(m.blue.teams, valueOf).points
    if (finite(r) && finite(b)) errs.push((m.red.score - m.blue.score) - (r - b))
  }
  if (errs.length >= min) return { sigma: Math.max(10, Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length)), n: errs.length, source: 'event' }
  const avg = scores.length ? scores.reduce((s, x) => s + x, 0) / scores.length : null
  return { sigma: Math.max(10, finite(avg) ? 0.3 * avg : 25), n: errs.length, source: 'fallback' }
}

/** The chance the first alliance outscores the second: normal margin with spread sigma. null when either is unknown. */
export function winChance(ours, theirs, sigma) {
  if (!finite(ours) || !finite(theirs) || !finite(sigma) || sigma <= 0) return null
  return normalCdf((ours - theirs) / sigma)
}

/**
 * How old a piece of data is, in words a person reads from across the pit,
 * and how worried to be: 'live' (under liveMs), 'stale' (under staleMs) or
 * 'old'. A time that does not parse is 'none' ("No data yet").
 */
export function freshness(at, now, { liveMs = 2 * MIN, staleMs = 15 * MIN } = {}) {
  const t = typeof at === 'number' ? at : Date.parse(at ?? '')
  if (!finite(t)) return { level: 'none', ageMs: null, text: 'No data yet' }
  if (t > now + MIN) return { level: 'none', ageMs: null, text: 'Age unknown (check clock)' }
  const age = Math.max(0, now - t)
  const s = Math.round(age / 1000), m = Math.round(age / MIN), h = Math.round(age / (60 * MIN))
  const text = s < 45 ? 'just now' : m < 60 ? `${m} min ago` : h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`
  return { level: age <= liveMs ? 'live' : age <= staleMs ? 'stale' : 'old', ageMs: age, text }
}

/**
 * The battery to put in next, from batteryBoard (Good first already): the
 * first competition battery that is charged and not flagged (match-ready);
 * else the first charged one that is not flagged, with a warning; else none.
 * Also counts what is charged and charging, for the strip.
 */
export function nextBattery(board) {
  const live = (board ?? []).filter(b => b.status !== 'retired')
  const counts = { ready: live.filter(b => b.matchReady).length, charging: live.filter(b => b.charge_state === 'charging').length, needs: live.filter(b => b.charge_state === 'needs_charge').length, inRobot: live.find(b => b.charge_state === 'in_robot') ?? null }
  const ready = live.find(b => b.matchReady)
  if (ready) return { pick: ready, why: ready.good ? 'Good and charged' : 'Charged and match-ready', warn: false, ...counts }
  const charged = live.find(b => b.charge_state === 'charged' && !b.check)
  if (charged) return { pick: charged, why: 'Charged, practice battery', warn: true, ...counts }
  const any = live.find(b => b.charge_state === 'charged')
  if (any) return { pick: any, why: `Charged but flagged: ${any.reasons?.[0] ?? 'check it'}`, warn: true, ...counts }
  return { pick: null, why: 'No charged battery', warn: true, ...counts }
}

/**
 * One team card's numbers from a pick board row (board.rankRows over
 * confirmed scouting only): expected points, FUEL and TOWER split, how often
 * it broke down, defense, and the two strongest reasons in words.
 */
export function teamCard(row, team) {
  const r = row ?? {}
  const s = r.signals ?? {}
  return {
    team: Number(team ?? r.id), name: r.name ?? '',
    points: finite(r.value) ? Math.round(r.value) : null,
    fuel: finite(r.fuel) ? Math.round(r.fuel) : null,
    tower: finite(r.tower) ? Math.round(r.tower) : null,
    trouble: s.troubleN ? Math.round((s.troubleBad / s.troubleN) * 100) : null,
    troubleN: s.troubleN ?? 0,
    defense: finite(s.defense) ? Math.round(s.defense * 50) / 10 : null,
    scouted: s.matches ?? 0,
    source: r.data?.source ?? 'none',
    reasons: (r.reasons ?? []).filter(x => x !== 'No data yet').slice(0, 2),
  }
}

/** The short summary line a card shows under the number: strongest fact first. */
export function cardTags(card) {
  const tags = []
  if (finite(card.trouble) && card.troubleN >= 2 && card.trouble >= 34) tags.push({ tone: 'warn', text: `Broke down ${card.trouble}%` })
  if (finite(card.defense) && card.defense >= 3) tags.push({ tone: 'info', text: `Defense ${card.defense}/5` })
  if (finite(card.tower) && card.tower >= 20) tags.push({ tone: 'ok', text: 'Climbs high' })
  if (card.scouted === 0) tags.push({ tone: 'muted', text: 'Not scouted yet' })
  return tags.slice(0, 2)
}

/**
 * The competition the bare /pit address opens: the one running today (a day
 * of slack either side), else the next one, else the most recent. events:
 * [{ id, starts_at, ends_at }].
 */
export function pickPitEvent(events, now) {
  const day = 24 * 60 * MIN
  const list = (events ?? []).filter(e => finite(Date.parse(e?.starts_at ?? '')))
  const s = e => Date.parse(e.starts_at), en = e => Date.parse(e.ends_at ?? e.starts_at)
  const running = list.filter(e => now >= s(e) - day && now <= en(e) + day).sort((a, b) => s(a) - s(b))
  if (running.length) return running[0]
  const next = list.filter(e => s(e) > now).sort((a, b) => s(a) - s(b))
  if (next.length) return next[0]
  return list.sort((a, b) => s(b) - s(a))[0] ?? null
}
