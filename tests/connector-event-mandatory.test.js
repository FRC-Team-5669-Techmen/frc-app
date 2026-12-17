// Feedback 218bd1a4: the connector could not mark an event mandatory.
// create_event now takes mandatory, rsvp and capacity, and set_event_mandatory
// changes only that flag on an existing event (schedule_update_event with every
// other field read back from the event itself), through the REAL tool runner.
import { beforeEach, describe, expect, it } from 'vitest'
import { runTool } from '../api/_lib/connector/tools.js'
import { FUNCTIONS, TOOLS } from '../api/_lib/connector/registry.js'
import { memoryBackend, testClock, testRandom } from './connector/memory-backend.js'

const ADMIN = { id: 'u-admin', email: 'admin@example.test' }
const NOW = Date.parse('2026-12-17T19:00:00Z')
const EVENT = { id: '11111111-1111-4111-8111-111111111111', title: 'Kickoff meeting', kind: 'meeting', starts_at: '2027-01-09T17:00:00Z', ends_at: '2027-01-09T21:00:00Z', location: 'Shop', notes: 'Bring a notebook', rsvp_enabled: true, capacity: 40, mandatory: false }
let backend, ctx
beforeEach(() => {
  backend = memoryBackend()
  backend.select = async (_s, spec) => spec.table === 'events' ? { data: [EVENT], error: null } : { data: [], error: null }
  ctx = { backend, session: { accessToken: 'minted', user: ADMIN }, token: { id: 't1' }, now: testClock(NOW), random: testRandom(), cache: new Map() }
})
const lastCall = (fn) => backend.state.calls.filter((c) => c.fn === fn).at(-1)

describe('create_event', () => {
  it('sends mandatory, rsvp and capacity when he says them', async () => {
    const out = await runTool(ctx, 'create_event', { said: 'add a mandatory meeting', title: 'Safety', kind: 'meeting', start: '2027-01-12 15:30', end: '2027-01-12 17:00', mandatory: true, rsvp: true, capacity: 30 })
    expect(out.status).toBe('done')
    expect(lastCall('schedule_create_event').args).toMatchObject({ p_title: 'Safety', p_mandatory: true, p_rsvp_enabled: true, p_capacity: 30 })
  })
  it('leaves the flag to the function default when he does not say it', async () => {
    await runTool(ctx, 'create_event', { said: 'add a build', title: 'Build', kind: 'build', start: '2027-01-16 09:00', end: '2027-01-16 13:00' })
    expect(lastCall('schedule_create_event').args.p_mandatory ?? false).toBe(false)
  })
})

describe('set_event_mandatory', () => {
  it('is schedule_update_event, and asks first', () => {
    expect(TOOLS.set_event_mandatory.function).toBe('schedule_update_event')
    expect(FUNCTIONS.schedule_update_event.level).toBe('confirm')
  })
  it('changes only mandatory: every other field goes back as the event has it', async () => {
    const first = await runTool(ctx, 'set_event_mandatory', { said: 'make the kickoff mandatory', event: 'Kickoff meeting', mandatory: true })
    expect(first.status).toBe('preview')
    expect(backend.state.calls.filter((c) => c.fn === 'schedule_update_event')).toHaveLength(0)
    const out = await runTool(ctx, 'set_event_mandatory', { said: 'make the kickoff mandatory', event: 'Kickoff meeting', mandatory: true, confirm_token: first.confirm_token })
    expect(out.status).toBe('done')
    expect(lastCall('schedule_update_event').args).toEqual({
      p_event: EVENT.id, p_title: EVENT.title, p_kind: EVENT.kind, p_starts_at: EVENT.starts_at, p_ends_at: EVENT.ends_at,
      p_location: EVENT.location, p_notes: EVENT.notes, p_rsvp_enabled: true, p_capacity: 40, p_mandatory: true,
    })
  })
})
