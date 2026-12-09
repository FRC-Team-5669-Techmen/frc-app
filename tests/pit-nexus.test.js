// api/nexus.js's pit display fields (ledger 0045): match times, announcements
// and parts requests, bounded and plain.
import { describe, it, expect } from 'vitest'
import handler, { statusDetail, fieldQueue } from '../api/nexus.js'

const STATUS = {
  eventKey: '2026cabl', dataAsOfTime: 1_790_000_000_000, nowQueuing: 'Qualification 6',
  matches: [
    { label: 'Qualification 5', status: 'On field', redTeams: ['5669', '254', '1678'], blueTeams: ['971', '6328', '8'], times: { scheduledStartTime: 1000, estimatedStartTime: 361000, estimatedQueueTime: 'soon', bogus: 5 } },
    { label: 'Qualification 6', status: 'Now queuing', redTeams: [], blueTeams: [], times: {} },
    { label: '', status: 'x' },
  ],
  announcements: [{ id: 'a1', announcement: '  Lunch at noon  ', postedTime: 5 }, { id: 'a2', announcement: '' }],
  partsRequests: [{ id: 'p1', parts: 'One 3/8 hex bearing', requestedByTeam: '5669', postedTime: 6 }],
}

describe('statusDetail', () => {
  it('keeps labels, status, teams and numeric times; drops junk', () => {
    const d = statusDetail(STATUS)
    expect(d.matches).toHaveLength(2)
    expect(d.matches[0]).toEqual({ label: 'Qualification 5', status: 'On field', red: ['5669', '254', '1678'], blue: ['971', '6328', '8'], times: { scheduledStartTime: 1000, estimatedStartTime: 361000 } })
    expect(d.announcements).toEqual([{ id: 'a1', text: 'Lunch at noon', at: 5 }])
    expect(d.parts_requests).toEqual([{ id: 'p1', text: 'One 3/8 hex bearing', team: '5669', at: 6 }])
  })
  it('an empty or odd status gives empty lists, never a throw', () => {
    expect(statusDetail(null)).toEqual({ matches: [], announcements: [], parts_requests: [] })
    expect(statusDetail({ matches: 'x', announcements: {} })).toEqual({ matches: [], announcements: [], parts_requests: [] })
  })
  it('the old fields still come out the same', () => {
    expect(fieldQueue(STATUS)).toMatchObject({ on_field: 5, now_queuing: 6 })
  })
})

describe('the route answers both shapes at once', () => {
  it('adds the detail beside on_field and now_queuing', async () => {
    let sent = null, code = 0
    const res = { setHeader() {}, status(c) { code = c; return this }, send(b) { sent = JSON.parse(b) } }
    await handler({ query: { event: '2026cabl' } }, res, { env: { NEXUS_API_KEY: 'k' }, fetchImpl: async () => ({ ok: true, status: 200, json: async () => STATUS }) })
    expect(code).toBe(200)
    expect(sent).toMatchObject({ on_field: 5, now_queuing: 6, source: 'nexus' })
    expect(sent.matches).toHaveLength(2)
    expect(sent.parts_requests).toHaveLength(1)
  })
})
