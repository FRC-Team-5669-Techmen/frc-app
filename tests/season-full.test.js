import { test, expect } from 'vitest'
import { season } from '../tools/e2e/season-data.mjs'
import { myHoursModel } from '../src/myHoursModel'
import { buildRows, totalsByCategory, letterData } from '../src/reporting'
import { fetchAllRows } from '../src/fetchAllRows'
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
