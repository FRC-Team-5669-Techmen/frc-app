// Deterministic April load, also consumed by the disposable PostgreSQL harness.
// Run with node tools/e2e/season-data.mjs to see the row counts.
import { pathToFileURL } from 'node:url'
import { IDS } from '../../src/dev/fixture/personas.js'

export const today = '2027-04-16'
export const id = n => 'ab000000-0000-4000-8000-' + String(n).padStart(12, '0')
export const shift = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
export function season(end = today) {
  const members = Array.from({ length: 60 }, (_, i) => i ? id(i) : IDS.student)
  const parents = Array.from({ length: 30 }, (_, i) => i ? id(100 + i) : IDS.parent)
  const days = []
  for (let i = 1; days.length < 120; i++) {
    const d = shift(end, -i)
    if (![0, 6].includes(new Date(d).getUTCDay())) days.unshift(d)
  }
  const db = { profiles: [], member_roles: [], guardian_links: [], events: [], event_signups: [], attendance_events: [],
    session_reviews: [], meeting_checkins: [], absence_requests: [], logged_hours: [], tasks: [], task_claims: [],
    task_updates: [], member_notices: [], batteries: [], battery_runs: [], drive_sessions: [], scouting_records: [] }
  let seq = 5000
  const next = () => id(++seq)
  for (const [i, uid] of [...members, ...parents, IDS.admin, IDS.mentor].entries()) {
    const role = ['admin', 'mentor'][i - 90] || (i < 60 ? 'student' : 'parent')
    db.profiles.push({ id: uid, approved: true, status: 'active', full_name: 'Fixture ' + role + ' ' + (i + 1) })
    db.member_roles.push({ member_id: uid, role })
    if (i < 60) db.guardian_links.push({ student_id: uid, parent_id: parents[i >> 1], created_by: IDS.admin })
  }
  const week = shift(end, -(new Date(end).getUTCDay() + 6) % 7)
  const school = (Number(end.slice(0, 4)) - (Number(end.slice(5, 7)) < 8 ? 1 : 0)) + '-08-01'
  // Calculate directly from planned durations, before serializing a single IN or OUT.
  const expected = members.map(() => ({ build: 0, volunteer: 0, outreach: 0, competition: 0,
    checks: 0, signed: 0, fll: 0, manual: 0, thisWeek: 0, standing: 0, varsity: 0, counted: 0, total: 0 }))
  for (let b = 0; b < 12; b++) db.batteries.push({ id: next(), label: 'Pack ' + b, charge_state: 'charged', status: 'competition' })
  days.forEach((date, d) => {
    const event_id = next(), starts_at = date + 'T20:00:00.000Z'
    db.events.push({ id: event_id, kind: 'meeting', title: 'Practice ' + d, starts_at, ends_at: date + 'T23:00:00.000Z', rsvp_enabled: true, official: true })
    members.forEach((uid, i) => {
      const x = expected[i], member = { member_id: uid }
      const away = (d + i) % 20 === 19
      db.event_signups.push({ ...member, event_id, response: away ? 'declined' : 'going' })
      if (away) {
        db.absence_requests.push({ id: next(), ...member, event_id, reason: 'illness', emergency: true, status: 'approved' })
      } else {
        const category = (d + i) % 11 === 0 ? 'volunteer' : 'build'
        const duration = 2 + i % 2
        const review = (d + i * 3) % 10 === 0 ? 'pending' : (d + i * 3) % 17 === 0 ? 'voided' : null
        x.checks++
        if (date.slice(0, 7) === end.slice(0, 7)) x.counted++
        if (!review) {
          x[category] += duration
          x.total += duration
          if (date >= week) x.thisWeek += duration
          if (category === 'build') {
            x.signed += duration
            if (date >= week) x.standing += duration
          } else {
            x.fll += duration
            if (date >= school) x.varsity += duration
          }
        }
        const checkin_id = next(), checkout_id = next()
        const common = { user_id: uid, category, method: 'nfc' }
        db.attendance_events.push({ ...common, id: checkin_id, type: 'in', event_time: starts_at },
          { ...common, id: checkout_id, type: 'out', event_time: date + 'T' + (20 + duration) + ':00:00.000Z' })
        if (review) db.session_reviews.push({ id: next(), user_id: uid, checkin_id, checkout_id, status: review })
        db.meeting_checkins.push({ ...member, event_id, scanned_at: starts_at, status: 'present' })
      }
      if (d % 5 === 4 || (d % 5 === 3 && d >= 30)) {
        const verified = d % 5 === 4, type = d % 2 ? 'outreach' : 'competition'
        db.logged_hours.push({ id: next(), ...member, date, hours: 1, type, description: 'Service ' + d, status: verified ? 'verified' : 'pending', created_at: starts_at })
        if (verified) {
          x.manual++; x.total++; x[type]++
          if (date >= week) { x.thisWeek++; x.standing++ }
          if (date >= school && type === 'outreach') x.varsity++
        }
        db.member_notices.push({ id: next(), ...member, title: 'Practice update ' + d, kind: 'practice', created_at: starts_at })
      }
    })
    for (let j = 0; j < 10; j++) {
      const n = d * 10 + j, member_id = members[n % 60], task_id = next()
      db.tasks.push({ id: task_id, title: 'Assembly ' + n, status: 'open', subteam: 'Mechanical', due_date: date, created_at: starts_at })
      db.task_claims.push({ task_id, member_id, status: 'claimed' })
      db.task_updates.push({ id: next(), task_id, member_id, body: 'Measured part ' + n })
      db.battery_runs.push({ id: next(), battery_id: db.batteries[n % 12].id, member_id, ran_at: starts_at, kind: 'drive_practice', minutes: 10 })
      db.drive_sessions.push({ id: next(), member_id, kind: 'practice_field', session_date: date, minutes: 10 })
    }
  })
  for (let j = 0; j < 3; j++) {
    const event_id = next(), day = days[89 + j * 12]
    db.events.push({ id: event_id, kind: 'competition', title: 'Fixture Rally ' + j, starts_at: day + 'T16:00:00.000Z', ends_at: day + 'T19:00:00.000Z', rsvp_enabled: false, official: true })
    for (let n = 0; n < 960; n++) {
      const match_key = 'qm' + (1 + Math.floor(n / 12)), member_id = members[n % 60]
      const common = { event_id, member_id, match_key, team_number: 9000 + Math.floor(n / 2) % 40, version: 1 }
      db.scouting_records.push({ ...common, id: next(), kind: 'observation', payload: { match: { auto_fuel: n % 5 } } },
        { ...common, id: next(), kind: 'assignment', payload: { assignee: member_id, status: 'assigned' } })
      if (n % 2 === 0) db.scouting_records.push({ ...common, id: next(), kind: 'message', payload: { body: 'Robot note ' + n } })
    }
  }
  return { db, members, expected, days, week, end }
}

export function install({ db, days, end }) {
  const fx = window.__fx
  const original = fx.db.profiles[0]
  db.profiles = db.profiles.map(p => ({ ...original, nickname: null, ...p }))
  Object.assign(fx.db, db, { hour_adjustments: [], hour_goals: [], seasons: [{ id: '10000000-0000-4000-8000-000000000002', name: 'Full year', start_date: days[0], end_date: end }] })
  window.go = path => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')) }
  window.capped = []
  const from = fx.supabase.from
  fx.supabase.from = table => {
    const q = from(table), then = q.then.bind(q)
    q.then = (yes, no) => then(r => {
      if (q.op === 'select' && Array.isArray(r.data) && r.data.length > 1000) {
        window.capped.push([table, r.data.length, q.rangeFrom])
        r = { ...r, data: r.data.slice(0, 1000) }
      }
      return yes(r)
    }, no)
    return q
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { db, expected } = season()
  console.table(Object.fromEntries(Object.entries(db).map(([t, rows]) => [t, rows.length])))
  console.log('Member 1', expected[0], 'Team', expected.reduce((s, r) => s + r.total, 0))
}
