import { readFileSync } from 'node:fs'
import { transformWithEsbuild } from 'vite'
import { afterEach, expect, test, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import weekAhead from '../api/discord-week-ahead.js'
import { calendarMessage, reminderMessage } from '../supabase/functions/discord-calendar/lib/render.js'
import { eventDayKeys } from '../src/eventDays.js'

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }))
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

const kickoff = {
  id: 'lab', title: 'Kickoff workshop', kind: 'meeting', location: 'Lab',
  starts_at: '2027-01-09T17:00:00.000Z', ends_at: '2027-01-09T23:00:00.000Z',
  updated_at: '2027-01-05T18:00:00.000Z',
}
const guest = { id: 'guest', status: 'active', approved: true, calendar_token: 'fixture' }

// Run the actual edge handlers. Only Deno, data access and delivery are local doubles.
async function edge(name, db, sent = []) {
  const source = readFileSync(new URL('../supabase/functions/' + name + '/index.ts', import.meta.url), 'utf8')
  const { code } = await transformWithEsbuild(source.replace(/^import .*$/gm, ''), 'index.ts', { loader: 'ts' })
  let handler
  const deno = { env: { get: () => 'fixture' }, serve: fn => { handler = fn } }
  const push = { setVapidDetails() {}, sendNotification: (_, body) => sent.push(JSON.parse(body)) }
  new Function('Deno', 'createClient', 'webpush', code)(deno, () => db, push)
  return handler
}

function store(events = [kickoff]) {
  const tables = {
    profiles: [{ ...guest }], events, tasks: [],
    event_signups: [{ member_id: guest.id, event_id: kickoff.id, response: 'going' }],
    notifications_sent: [], push_subscriptions: [{ member_id: guest.id }],
  }
  return {
    tables,
    from(table) {
      let rows = tables[table], single = false, duplicate = false
      const q = {
        select: () => q, order: () => q, maybeSingle() { single = true; return q },
        range(i, j) { rows = rows.slice(i, j + 1); return q },
        in: (k, vs) => filter(k, v => vs.includes(v)), eq: (k, x) => filter(k, v => v === x),
        gt: (k, x) => filter(k, v => v > x), gte: (k, x) => filter(k, v => v >= x),
        lt: (k, x) => filter(k, v => v < x), lte: (k, x) => filter(k, v => v <= x),
        insert(row) {
          duplicate = rows.some(r => ['member_id', 'kind', 'ref_id'].every(k => r[k] === row[k]))
          if (!duplicate) rows.push(row)
          return q
        },
        then: resolve => resolve(this.drop === table ? { error: Error('offline') }
          : duplicate ? { error: { code: '23505' } } : { data: single ? rows[0] : rows.slice(0, 1000) }),
      }
      function filter(k, keep) { rows = rows.filter(row => keep(row[k])); return q }
      return q
    },
  }
}

async function week(db, at = '2027-01-04T01:00Z') {
  for (const name of ['CRON_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) vi.stubEnv(name, 'fixture')
  createClient.mockReturnValue(db)
  let result
  await weekAhead({ headers: { authorization: 'Bearer fixture' }, query: { at, dry: '1' } },
    { status: () => ({ json: body => { result = body } }) })
  return result
}

const feed = handler => handler(new Request('https://example.invalid/?token=fixture&scope=mine'))
test('same Saturday after a move, stable calendar identity, deletion and Discord cancellation', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date('2027-01-08T18:00Z'))
  const db = store()
  const calendar = await edge('calendar-feed', db)
  for (const hour of [17, 18]) {
    const ev = { ...kickoff, starts_at: '2027-01-09T' + hour + ':00:00.000Z', ends_at: new Date(Date.UTC(2027, 0, 9, hour + 6)).toISOString() }
    db.tables.events = [ev]
    const ics = await (await feed(calendar)).text()
    expect(ics).toContain('UID:lab@')
    expect(ics).toContain('DTSTART:20270109T' + hour + '0000Z')
    expect(ics).toContain('LOCATION:Lab')
    const digest = await week(db)
    expect(digest.content).toContain('Sat, Jan 9')
    expect(digest.content).toContain((hour - 8) + ':00 AM')
    expect(digest.content).toContain(ev.title)
    for (const msg of [calendarMessage(ev), reminderMessage(ev, { lead: '2h' })]) {
      expect(msg.embeds[0].timestamp).toBe(ev.starts_at)
      expect(msg.embeds[0].fields[0].value).toContain('Sat, Jan 9')
      expect(msg.embeds[0].fields[1].value).toBe('Lab')
    }
  }
  db.tables.events = []
  expect(await (await feed(calendar)).text()).not.toContain('BEGIN:VEVENT')
  expect((await week(db)).content).not.toContain(kickoff.title)
  expect(calendarMessage(kickoff, { cancelled: true }).embeds[0].title).toContain('CANCELLED')
})

test('winter break stays quiet, year-crossing event covers two LA dates', async () => {
  const ev = { ...kickoff, starts_at: '2027-01-01T07:00Z', ends_at: '2027-01-01T09:00Z' }
  expect(eventDayKeys(ev)).toEqual(['2026-12-31', '2027-01-01'])
  const when = reminderMessage(ev, { lead: '2h' }).embeds[0].fields[0].value
  expect(when).toMatch(/Dec 31, 2026.*Jan 1, 2027/s)
  expect((await week(store([ev]), '2026-12-28T01:00Z')).reason).toMatch(/quiet week/)
})

test('Monday includes an overnight carryover with its actual start day, excludes a midnight finish', async () => {
  const early = { ...kickoff, starts_at: '2027-01-04T06:00:00.000Z', ends_at: '2027-01-04T08:00:00.000Z', title: 'Finished' }
  const digest = await week(store([early, { ...early, title: 'Overnight', ends_at: '2027-01-04T09:00:00.000Z' }]))
  expect.soft(digest.content).not.toContain('Finished')
  expect(digest.content).toMatch(/Sun, Jan 3 10:00 PM to Mon, Jan 4 1:00 AM PST.*Overnight/)
})

test('failed RSVP read cannot shrink the subscribed calendar', async () => {
  const db = store()
  db.drop = 'event_signups'
  expect((await feed(await edge('calendar-feed', db))).status).toBe(500)
})

const remind = h => h(new Request('https://example.invalid/', { method: 'POST', headers: { 'x-push-secret': 'fixture' }, body: JSON.stringify({ job: 'event_reminder' }) }))
test.each(['events', 'event_signups', 'profiles', 'push_subscriptions'])('push can retry a failed %s read without sending twice', async table => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date('2027-01-08T18:00Z'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const db = store(), sent = []
  const handler = await edge('cron-notify', db, sent)
  db.drop = table
  expect.soft((await remind(handler)).status).toBe(500)
  expect.soft(sent).toHaveLength(0)
  expect.soft(db.tables.notifications_sent).toHaveLength(0)
  db.drop = null
  await remind(handler)
  await remind(handler)
  expect(sent.map(s => s.body)).toEqual(['Kickoff workshop is coming up in the next 24 hours.'])
})

test('mandatory and maybe overlap once, preference opt-out wins', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date('2027-01-08T18:00Z'))
  const db = store([{ ...kickoff, mandatory: true }]), sent = []
  db.tables.event_signups[0].response = 'maybe'
  const handler = await edge('cron-notify', db, sent)
  db.tables.profiles[0].notification_prefs = { event_reminder: false }
  await remind(handler)
  expect(sent).toHaveLength(0)
  db.tables.profiles[0].notification_prefs.event_reminder = true
  await remind(handler)
  expect(sent).toHaveLength(1)
})

test('the calendar includes the 1,001st event and its matching RSVP', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date('2027-01-08T18:00Z'))
  const events = Array.from({ length: 1001 }, (_, i) => ({ ...kickoff, kind: 'competition', id: 'trip-' + i }))
  const db = store(events)
  db.tables.event_signups = events.map(e => ({ member_id: guest.id, event_id: e.id, response: 'going' }))
  const ics = await (await feed(await edge('calendar-feed', db))).text()
  expect(ics.match(/BEGIN:VEVENT/g)?.length).toBe(1001)
  expect(ics).toContain('UID:trip-1000@')
})

test('the week count and reminder include the last event beyond a capped page', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date('2027-01-08T18:00Z'))
  const events = Array.from({ length: 1001 }, (_, i) => ({ ...kickoff, id: 'practice-' + i }))
  const db = store(events), sent = []
  db.tables.tasks = events.map(e => ({ id: e.id, title: 'Fabrication', status: 'open', due_date: '2027-01-09' }))
  db.tables.event_signups = events.map(e => ({ member_id: guest.id, event_id: e.id, response: 'going' }))
  expect((await week(db)).counts).toEqual({ events: 1001, deadlines: 1001 })
  const handler = await edge('cron-notify', db, sent)
  await remind(handler)
  await remind(handler)
  expect(sent.map(m => m.body)).toEqual(['You have 1001 events in the next 24 hours, starting with Kickoff workshop.'])
})
