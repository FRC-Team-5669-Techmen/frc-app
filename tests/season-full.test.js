import { test, expect } from 'vitest'
import { season } from '../tools/e2e/season-data.mjs'
import { myHoursModel } from '../src/myHoursModel'
import { buildRows, totalsByCategory, letterData, rowsToCsv } from '../src/reporting'
import { fetchAllRows } from '../src/fetchAllRows'
import { leaderboard } from '../src/driverScore'
import { batteryBoard, csvRows } from '../src/batteries'
import { readScoutingPages } from '../src/scouting/client'

const { db, members, expected, days, end } = season()
const total = k => expected.reduce((n, x) => n + x[k], 0)
const categories = ['build','outreach','competition','volunteer','total']

test('every member, service letter, weekly and team totals agree with the planned shifts', async () => {
  const read = async source => {
    const result = await fetchAllRows(() => ({ range: (a,b) => ({ data: source.slice(a, Math.min(a + 983, b + 1)) }) }))
    expect(result.error).toBeNull()
    expect(result.data.length).toBe(source.length)
    return result.data
  }
  const events = await read(db.attendance_events)
  const logged = await read(db.logged_hours.filter(l => l.status === 'verified'))
  const reviews = await read(db.session_reviews)
  const excluded = {}
  for (const r of reviews) (excluded[r.user_id] ??= new Set()).add(r.checkout_id)
  const rows = buildRows({}, events, logged, excluded, db.events)
  const team = totalsByCategory(rows)
  for (const k of categories) expect(team[k]).toBe(total(k))
  expect(team.total).toBe(15833)
  // The detail CSV retains flagged rows, so the Review column matters.
  const csv = rowsToCsv(rows).split('\r\n').slice(1).map(line => line.slice(1,-1).split('","'))
  expect(csv).toHaveLength(6840 + 1440)
  expect(csv.filter(r => r[9] === 'review')).toHaveLength(1082)
  expect(csv.reduce((n,r) => n + (r[9] ? 0 : Number(r[6])), 0)).toBe(team.total)
  expect(totalsByCategory(buildRows({}, events.slice(0,1000), logged, excluded)).total).toBeLessThan(team.total)
  for (const [i, memberId] of members.entries()) {
    const x = expected[i]
    const mine = myHoursModel({ memberId, seasons: [{ id: 'year', start_date: days[0], end_date: end }],
      events: events.filter(e => e.user_id === memberId), reviews: reviews.filter(r => r.user_id === memberId),
      logged: logged.filter(l => l.member_id === memberId), now: Date.parse(end + 'T20:00Z') })
    for (const k of categories) expect(mine.allTime[k]).toBe(x[k])
    expect(mine.trend.thisWeek).toBe(x.thisWeek)
    expect(mine.sessions.length).toBe(114)
    const letter = letterData(rows, { memberId, from: days[0], to: end, categories: ['outreach','volunteer'] })
    expect(letter.totals.total).toBe(x.outreach + x.volunteer)
  }
})
test('three events retain every assignment, message and score even below the requested range', async () => {
  for (const { id } of db.events.slice(-3)) {
    const source = db.scouting_records.filter(r => r.event_id === id)
    const client = { from: () => ({ select() { return this }, eq() { return this }, order() { return this },
      range: a => ({ data: source.slice(a,a+333), count: source.length }) }) }
    const rows = await readScoutingPages(client, 'scouting_records', { eventId: id })
    expect(rows.length).toBe(2400)
    expect(rows.filter(r => r.kind === 'message')).toHaveLength(480)
    expect(rows.filter(r => r.kind === 'assignment')).toHaveLength(960)
    expect(rows.reduce((s,r) => s + (r.payload.match?.auto_fuel || 0), 0)).toBe(1920)
  }
})

test('driver scores and battery board and download include the last 200 ten-minute runs', () => {
  const drivers = leaderboard(db.drive_sessions, [], { start_date: days[0], end_date: end })
  expect(drivers).toHaveLength(60)
  for (const row of drivers) {
    expect(row.sessions).toBe(20)
    expect(row.realHours).toBeCloseTo(200 / 60)
    expect(row.score).toBe(14)
  }
  const board = batteryBoard(db.batteries, db.battery_runs)
  expect(board).toHaveLength(12)
  for (const b of board) expect(b.runs).toHaveLength(100)
  const minutes = csvRows(db.batteries, db.battery_runs).reduce((n,row) => n + row.minutes, 0)
  expect(minutes).toBe(12000)
})
test('all 120 meetings reconcile to 57 RSVPs and check-ins plus three approved absences each', async () => {
  const read = source => fetchAllRows(() => ({ range: (a,b) => ({ data: source.slice(a,b+1) }) }))
  const { data: answers } = await read(db.event_signups)
  const { data: scans } = await read(db.meeting_checkins)
  const { data: excuses } = await read(db.absence_requests)
  for (const { id } of db.events.slice(0,120)) {
    const people = (rows, status) => rows.filter(r => r.event_id === id && (r.response ?? r.status) === status).map(r => r.member_id).sort()
    expect(people(answers, 'going')).toHaveLength(57)
    expect(people(scans, 'present')).toEqual(people(answers, 'going'))
    expect(people(excuses, 'approved')).toEqual(people(answers, 'declined'))
  }
  for (const id of members) {
    expect(db.task_claims.filter(c => c.member_id === id)).toHaveLength(20)
    expect(db.member_notices.filter(n => n.member_id === id)).toHaveLength(42)
  }
})
