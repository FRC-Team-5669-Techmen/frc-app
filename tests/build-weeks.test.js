import { test, expect } from 'vitest'
import * as build from '../src/build/season'
import mirror from '../src/dev/fixture/features/build'
import standing from '../src/dev/fixture/features/standing'

const now = Date.parse('2027-01-31T20:00Z')
const db = mirror.seed({ now })
const { data } = mirror.rpcs.build_season_read({ db, user: { id: 'student' } })
test('a broken, signed-out, missing or older read cannot look like a new build', () => {
  const old = { ...data, source_revision: '2027-01-30T00:00:00Z' }
  for (const bad of [{ parts: [null] }, { roles: [null] }, { parts: [{ robots: 'x' }] }, { season: {} },
    { milestones: [{ due_on: 'oops' }] }, { my_areas: [{}] }, { robots: null }, { season: null }]) {
    expect(build.buildRead(old, { ...old, ...bad })).toMatchObject({ data: old, stale: true })
  }
  expect(build.buildRead(old, data)).toMatchObject({ data: old, stale: true })
  expect(build.buildRead(null, { ok: true, season: null }).data.season).toBeNull()
  expect(build.buildRead(null, { ...data, roles: undefined }).data).toBeDefined()
  expect(build.buildRead(old, { ok: false }).data).toBeUndefined()
})
test('source age never treats a retry or a bad clock as a fresh snapshot', () => {
  expect(build.sourceAge(undefined, now)).toMatch(/unknown/)
  expect(build.sourceAge('2027-02-01T00:00Z', now)).toMatch(/unknown/)
  expect(build.sourceAge('2027-01-31T17:15Z', now)).toMatch(/2 hours/)
})

function read(date, overrides = {}) {
  const t = Date.parse(date)
  const base = standing.seed({ ids: {}, now: t })
  const db = { ...base, profiles: [{ id: 's', subteams: ['Mechanical', 'CAD'] }], member_roles: [{ member_id: 's', role: 'student' }],
    logged_hours: ['2027-01-24', '2027-01-25', '2027-01-31', '2027-02-01'].map((date, i) => ({ member_id: 's', date, status: 'verified', type: 'build', hours: [1, 4, 6, 3][i] })), ...overrides }
  const ctx = { db, args: { p_member: 's' }, user: { id: 'mentor' }, persona: { isStaff: true }, now: t }
  return [standing.rpcs.member_standing(ctx).data, standing.rpcs.staff_standing_overview(ctx).data[0]]
}
test('the week starts Monday in LA, including winter Sundays and the clock change', () => {
  for (const [date, hours, required] of [['2027-01-10T20:00Z', 0, 2], ['2027-01-11T08:00Z', 0, 10],
    ['2027-02-01T07:59Z', 10, 10], ['2027-02-01T08:00Z', 3, 10], ['2027-04-05T07:00Z', 0, 2]]) {
    const [self, staff] = read(date)
    expect.soft(self.week).toMatchObject({ hours, required })
    expect.soft(staff).toMatchObject({ week_hours: hours, week_required: required })
  }
})
test('member and mentor respect the first full week, recorded meetings, breaks and illness', () => {
  const events = ['04', '11', '18', '25', '26', '27', '28'].map(id => ({ id, kind: 'meeting', official: id !== '26',
    starts_at: '2027-01-' + id + 'T18:00Z', ends_at: '2027-01-' + id + 'T19:00Z' }))
  const [self, staff] = read('2027-01-31T22:00Z', { events,
    member_applications: [{ member_id: 's', submitted_at: '2027-01-13T19:00Z' }],
    team_weeks: [{ week_start: '2027-01-18', kind: 'break' }],
    absence_requests: [{ event_id: '27', member_id: 's', status: 'approved' }],
    meeting_checkins: events.filter(e => e.id !== '25').map(e => ({ event_id: e.id, member_id: e.id === '28' ? 's' : 'other', status: 'present' })) })
  expect.soft(self.since).toBe('2027-01-18')
  expect.soft(self.month).toMatchObject({ counted: 1, attended: 1, misses: 0 })
  expect.soft(staff).toMatchObject({ month_counted: 1, month_attended: 1 })
})
test('an open shop session when the meeting starts beats a later scan', () => {
  const [self] = read('2027-01-31T22:00Z', {
    events: [{ id: 'meet', kind: 'meeting', starts_at: '2027-01-28T18:00Z', ends_at: '2027-01-28T19:00Z' }],
    attendance_events: [{ user_id: 's', type: 'in', event_time: '2027-01-28T17:00Z' }],
    meeting_checkins: [{ event_id: 'meet', member_id: 's', status: 'late' }] })
  expect(self.month).toMatchObject({ counted: 1, attended: 1, lates: 0 })
})
