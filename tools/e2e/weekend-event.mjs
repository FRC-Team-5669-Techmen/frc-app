// Only generated data. Independent calculations for comp-weekend.mjs.
// Do not import the app's scoring, schedule, ranking or battery helpers.
import { P } from './features/_util.mjs'
export const eventId = '16000000-0000-4000-8000-000000000001'
export const id = i => '90270000-0000-4000-8000-' + String(i).padStart(12, '0')
export const key = '2027fixture'
export const teams = Array.from({ length: 40 }, (_, i) => i ? 9000 + i : 5669)
const students = Array.from({ length: 30 }, (_, i) => i ? id(i) : P.student.id)
const iso = t => new Date(t).toISOString()
const start = n => Date.parse('2027-03-' + (n > 40 ? 21 : 20) + 'T16:00Z') + (n - 1) % 40 * 7 * 60000
const delay = n => n >= 12 && n <= 40 ? 18 * 60000 : 0
const at = n => start(n) + delay(n)
const lineups = Array.from({ length: 80 }, (_, i) =>
  Array.from({ length: 6 }, (_, j) => teams[(i * 7 + j * (i % 2 ? 3 : 9)) % 40]))
const nth = n => lineups[n - 1]
const gameKey = n => key + '_qm' + n
const side = (n, robot, end) => {
  const group = nth(n).slice(robot, robot + 3)
  if (n > end) return { teams: group, score: -1 }
  const bd = { hubScore: { totalPoints: 50 + (n * 17 + robot * 5) % 53 } }
  let score = bd.hubScore.totalPoints
  group.forEach((t, i) => {
    const level = (n + i + t) % 4
    bd['autoTowerRobot' + (i + 1)] = 'None'
    bd['endGameTowerRobot' + (i + 1)] = level ? 'Level' + level : 'None'
    score += level * 10
  })
  // Correct a foul in Q1 over an hour later. Replay Q17 under the same key.
  if (!robot && ((n === 1 && end >= 10) || (n === 17 && end >= 19))) score += 50
  return { teams: group, score, score_breakdown: bd }
}
export function fixture(end) {
  const now = end ? at(end) + 180000 : Date.parse('2027-03-20T01:00Z')
  const matches = lineups.map((_, i) => ({ key: gameKey(i + 1), alliances: { red: side(i + 1, 0, end), blue: side(i + 1, 3, end) } }))
  const records = teams.map((team_number, i) => ({ id: id(500 + i), event_id: eventId, member_id: P.mentor.id, kind: 'team', team_number, payload: { name: 'Fixture ' + i }, version: 1, created_at: iso(now), updated_at: iso(now) }))
  for (let n = 1; n <= end; n++) nth(n).forEach((t, j) => {
    if (n === 8 && j === 4) return // no show, no observation
    const author = ((n - 1) * 6 + j) % 30
    if (n === 31 && j === 2) return // scout leaves, then covered by a substitute
    const add = (who, died, ix) => records.push({ id: id(1000 + 10 * n + ix), event_id: eventId, member_id: students[who],
      team_number: t, match_key: 'qm' + n, version: 1, kind: 'observation', created_at: iso(at(n)), updated_at: iso(at(n)),
      payload: { source: 'live', answers: {}, match: { died } } })
    add(author === 2 && n > 31 ? 15 : author, (n + j) % 13 ? 'no' : 'yes', j)
    if (n === 6 && !j) add(12, 'yes', 6) // dispute
  })
  const slots = [20, 21].map((d, i) => ({ id: id(300 + i), event_id: eventId, position: i, day: '2027-03-' + d,
    label: 'Stands ' + d, needs: { scout: 6 }, starts_at: iso(start(1 + 40 * i)), ends_at: iso(at(i ? 80 : 40) + 600000) }))
  const days = slots.map((s, i) => ({ id: id(400 + i), event_id: id(100), day_date: s.day, position: i, title: s.label,
    meet_at: iso(Date.parse(s.starts_at) - 3600000), meet_place: 'Gate ' + i, home_options: [], ask_school_ride: true }))
  const driver = end >= 25 ? 'Driver Blue' : 'Driver Gold'
  const cars = days.map((d, i) => ({ id: id(450 + i), event_id: id(100), day_id: d.id, run: 'to', driver_label: driver, seats: 4,
    leave_by: d.meet_at, description: 'Van ' + i, takes_pickups: false }))
  const profiles = students.slice(1).map((id, i) => ({ id, full_name: 'Fixture Scout ' + (i + 2), approved: true, status: 'active' }))
  const db = {
    events: [{ id: eventId, title: 'Fixture Rally', starts_at: iso(start(1) - 7200000), ends_at: iso(at(80) + 3600000), kind: 'competition', location: 'Test Hall' }],
    role_slots: slots, role_requests: slots.map(s => ({ slot_id: s.id, member_id: students[0], role: 'scout', status: 'assigned', created_at: iso(now) })),
    hub_events: [{ id: id(100), title: 'Fixture Rally', timezone: 'America/Los_Angeles', links: {}, info: {}, alert_emails: [], one_minor_rule: true }],
    hub_days: days, hub_invites: [{ id: id(200), event_id: id(100), student_id: students[0], emails: [] }], hub_cars: cars,
    hub_seats: cars.map(c => ({ car_id: c.id, day_id: c.day_id, run: c.run, invite_id: id(200), via_pickup: false })),
    scouting_records: records, scouting_delivery: [], scouting_revisions: [], scouting_now: [],
    scouting_pick_board: [{ event_id: eventId, state: { settings: { event_key: key } }, version: 1, updated_at: iso(now) }],
    battery_runs: [], robot_matches: [], batteries: [0, 1, 2].map(i => ({ id: id(600 + i), label: 'Pack' + i, status: 'competition',
      charge_state: ['charged', 'in_robot', 'charging'][(i + 3 - end % 3) % 3], charge_set_at: iso(now) })),
  }
  for (let n = 1; n <= end; n++) {
    if (!nth(n).includes(5669)) continue
    db.robot_matches.push({ id: id(700 + n), event_id: eventId, kind: 'qual', match_label: 'Q' + n,
      started_at: iso(at(n)), auto_balls: 5, open_balls: 10 + n, battery_min: 10.4, brownouts: 0 })
  }
  const feed = { event_key: key, title: 'Fixture Rally', fetched_at: iso(now), teams: teams.map(team_number => ({ team_number })),
    matches: end === 5 ? matches.concat(matches) : matches }
  const queue = { as_of: iso(now), on_field: end < 80 ? end + 1 : null, now_queuing: end < 78 ? end + 3 : null,
    matches: lineups.map((_, i) => ({ label: 'Qualification ' + (i + 1), status: i < end ? 'Completed' : 'Waiting', times: { scheduledStartTime: start(i + 1), estimatedStartTime: at(i + 1), estimatedQueueTime: at(i + 1) - 840000 } })) }
  return { db, profiles, now, feed, queue }
}

// Fit the ridge objective by coordinate descent, recomputing residuals
// from raw score sheets. No matrix inversion or app-derived expected rows.
const round = x => Math.round(x * 10) / 10
export function expected({ db, feed }, end) {
  const all = feed.matches.slice(0, 80)
  const played = all.slice(0, end)
  const sides = played.flatMap(m => Object.values(m.alliances))
  const avg = sides.reduce((n, s) => n + s.score_breakdown.hubScore.totalPoints, 0) / (sides.length * 3 || 1)
  const x = new Map(teams.map(t => [t, avg]))
  const groups = new Map(teams.map(t => [t, sides.filter(s => s.teams.includes(t))]))
  for (let pass = 0; pass < 200; pass++) {
    let delta = 0
    for (const [t, played] of groups) {
      let sum = 2 * avg
      for (const s of played) sum += s.score_breakdown.hubScore.totalPoints - s.teams.reduce((n, a) => n + (a === t ? 0 : x.get(a)), 0)
      const next = sum / (played.length + 2)
      delta = Math.max(delta, Math.abs(next - x.get(t)))
      x.set(t, next)
    }
    if (delta < 1e-12) break
  }
  const rows = teams.map(t => {
    const counts = new Map()
    for (const r of db.scouting_records) if (r.kind === 'observation' && r.team_number === t) {
      if (!counts.has(r.match_key)) counts.set(r.match_key, new Set())
      counts.get(r.match_key).add(r.payload.match.died)
    }
    const agreed = [...counts.values()].filter(set => set.size === 1)
    const bad = agreed.filter(s => s.has('yes')).length
    const games = groups.get(t)
    const tower = games.map(s => ({ None: 0, Level1: 10, Level2: 20, Level3: 30 })[s.score_breakdown['endGameTowerRobot' + (1 + s.teams.indexOf(t))]])
    const climb = games.length ? round(tower.reduce((a, b) => a + b, 0) / games.length) : null
    const fuel = games.length ? round(x.get(t)) : null
    const pts = fuel + climb
    const value = games.length ? round(pts * (1 - (bad + 0.4) / (8 + 2 * agreed.length))) : null
    const reliability = round(100 * (1 - (bad + 0.4) / (8 + 2 * agreed.length)))
    const strategy = games.length ? round(round(pts) * (reliability / 100)) : null
    return { t, fuel, climb, value, strategy, points: games.length ? round(pts) : null, climbs: tower.filter(Boolean).length, games: games.length,
      breaks: agreed.length ? bad + '/' + agreed.length : '--' }
  })
  const own = rows[0].value || 0
  const score = r => r.value === null ? -Infinity : round((own + r.value - own) + r.value / 4)
  rows.sort((a, b) => score(b) - score(a) || a.t - b.t)
  const ours = all.filter(g => Object.values(g.alliances).some(s => s.teams.includes(5669)))
  const results = ours.filter(m => m.alliances.red.score >= 0).map(m => {
    const [a, b] = Object.values(m.alliances).sort((a, b) => Number(b.teams.includes(5669)) - Number(a.teams.includes(5669)))
    return [m.key.split('_')[1], a.score === b.score ? 'T' : a.score > b.score ? 'W' : 'L', a.score, b.score]
  })
  const wlt = ['W', 'L', 'T'].map(c => results.filter(r => r[1] === c).length).join('-')
  const upcoming = ours[results.length]
  const next = upcoming ? upcoming.key.split('_qm')[1] : null
  const table = new Map()
  for (const { alliances: { red, blue } } of played) {
    for (const [a, b] of [[red, blue], [blue, red]]) for (const t of a.teams) {
      const totals = table.get(t) || { rp: 0, score: 0, games: 0 }
      totals.rp += a.score > b.score ? 3 : a.score === b.score ? 1 : 0
      totals.score += a.score
      totals.games++
      table.set(t, totals)
    }
  }
  const order = [...table].map(([t, v]) => ({ t, rp: v.rp / v.games, score: v.score / v.games }))
    .sort((a, b) => b.rp - a.rp || b.score - a.score || a.t - b.t)
  const rank = order.findIndex(r => r.t === 5669)
  const rankLine = rank < 0 ? 'Not ranked yet' : 'Rank ' + (rank + 1) + ' of ' + order.length + ' · ' + order[rank].rp.toFixed(2) + ' RP'
  return { rows, wlt, results, next, rankLine, ...forecasts(rows, played, upcoming), lineup: upcoming ? Object.values(upcoming.alliances).flatMap(a => a.teams) : [] }
}
// One pick until ours. Independent of draft.js, count the noisy winner
// directly in each of the 300 draws using the specified Mulberry32 stream.
export function availabilityAfterOne(rows, captain) {
  let seed = 5669
  function random() {
    seed = (seed + 1831565813) >>> 0
    const a = Math.imul(seed | 1, seed ^ (seed >>> 15))
    const b = a ^ (a + Math.imul(a | 61, a ^ (a >>> 7)))
    return ((b ^ (b >>> 14)) >>> 0) / 4294967296
  }
  const candidates = rows.filter(r => r.t !== captain && r.t !== 5669).sort((a, b) => a.t - b.t)
  const available = new Map(candidates.map(r => [r.t, 300]))
  for (let run = 0; run < 300; run++) {
    let winner, max = -Infinity
    for (const { t, value } of candidates) {
      const normal = Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random())
      const score = Math.log(Math.max(value, 0.1)) + 0.35 * normal
      if (score > max) { winner = t; max = score }
    }
    available.set(winner, available.get(winner) - 1)
  }
  return candidates.map(r => [r.t, Math.round(available.get(r.t) / 3) + '%'])
}

// Integrate a standard normal density directly, independent of both UI approximations.
function cdf(z) {
  const h = Math.min(Math.abs(z), 9) / 2000
  let area = 0
  for (let i = 0; i < 2000; i++) area += Math.exp(-0.5 * ((i + 0.5) * h) ** 2)
  return 0.5 + Math.sign(z) * area * h / Math.sqrt(2 * Math.PI)
}

function forecasts(rows, played, upcoming) {
  if (!upcoming) return {}
  const avg = a => a.reduce((n, v) => n + v, 0) / a.length
  const rms = a => Math.sqrt(avg(a.map(v => v * v)))
  const row = new Map(rows.map(r => [r.t, r]))
  const known = rows.filter(r => r.strategy != null)
  const average = avg(known.map(r => r.strategy))
  function predict(side, pit) {
    const ratings = side.teams.map(t => row.get(t)[pit ? 'value' : 'strategy'])
    const measured = ratings.filter(v => v !== null)
    if (!known.length || (pit && measured.length < 2)) return null
    const total = ratings.reduce((s, v) => s + (v ?? (pit ? avg(measured) : average)), 0)
    return pit ? Math.round(total) : round(total)
  }
  const sides = played.flatMap(m => Object.values(m.alliances))
  const baseline = avg(sides.map(s => s.score))
  const pitErrors = played.map(({ alliances: { red, blue } }) => red.score - blue.score - predict(red, true) + predict(blue, true))
  const driveErrors = sides.map(s => s.score - predict(s, false))
  const pitSd = Math.max(10, played.length >= 8 ? rms(pitErrors) : 0.3 * baseline)
  const driveSd = Math.SQRT2 * (sides.length < 8 ? Math.max(12, baseline / 4) : round(Math.max(5, rms(driveErrors), 0.12 * baseline)))
  const ordered = Object.values(upcoming.alliances).sort((a, b) => Number(b.teams.includes(5669)) - Number(a.teams.includes(5669)))
  const pit = ordered.map(a => predict(a, true))
  const drive = ordered.map(a => predict(a, false))
  const pitOdds = pit.includes(null) ? '' : String(Math.round(100 * cdf((pit[0] - pit[1]) / pitSd)))
  const driveOdds = !known.length ? '--' : Math.min(98, Math.max(2, Math.round(100 * cdf((drive[0] - drive[1]) / driveSd)))) + '%'
  return { pit, drive, pitOdds, driveOdds }
}
