import { afterEach, test, expect, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { supabaseConnectorBackend } from '../api/_lib/connector/backend.js'
import { season } from '../tools/e2e/season-data.mjs'

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }))
afterEach(() => vi.unstubAllEnvs())

const { db } = season()
const session = { accessToken: 'fixture' }
function capped(rows, rejectAfterFirst = false) {
  const query = () => {
    const q = {
      select: () => q, order: () => q,
      range: (i,j) => rejectAfterFirst && i > 0 ? { error: { message: 'offline' } } :
        { data: rows.slice(i, Math.min(i + 1000, j + 1)) },
      then: resolve => resolve(q.range(0,999)),
    }
    return q
  }
  vi.stubEnv('SUPABASE_URL', 'https://example.invalid')
  vi.stubEnv('SUPABASE_ANON_KEY', 'fixture')
  createClient.mockReturnValue({ from: query, rpc: query })
  return supabaseConnectorBackend()
}
for (const table of ['scouting_records','battery_runs','attendance_events','drive_sessions']) {
  test('connector includes the last ' + table + ' row in the season aggregate', async () => {
    const rows = db[table]
    const { data } = await capped(rows).select(session, { table, columns: ['id'], complete: true })
    expect(data.length).toBe(rows.length)
    expect(data.at(-1)).toEqual(rows.at(-1))
  })
}
test('connector keeps requested previews and fails closed on an incomplete aggregate', async () => {
  const b = capped(db.battery_runs, true)
  const spec = { table: 'battery_runs', columns: ['id'] }
  expect((await b.select(session, { ...spec, limit: 10 })).data).toHaveLength(10)
  expect((await b.select(session, { ...spec, complete: true })).error?.message).toBe('offline')
})
test('a capped rating RPC still returns the last score', async () => {
  const rows = Array.from({ length: 1200 }, (_, id) => ({ id }))
  expect((await capped(rows).rpc(session, 'driver_rating_scores', {})).data.at(-1)).toEqual({ id: 1199 })
})

test('local connector harness respects complete selections as well as previews', async () => {
  const { default: pg } = await import('pg')
  const { localBackend } = await import('../tools/connector/harness/local-backend.mjs')
  const rows = db.drive_sessions
  const pool = vi.spyOn(pg.Pool.prototype, 'connect').mockResolvedValue({
    release() {},
    async query(sql) {
      const limit = /limit (\d+)/i.exec(sql)
      return { rows: limit ? rows.slice(0, Number(limit[1])) : rows }
    },
  })
  try {
    const local = await localBackend()
    const user = { user: { id: rows[0].member_id } }
    const spec = { table: 'drive_sessions', columns: ['id'] }
    expect((await local.select(user, { ...spec, limit: 10 })).data).toHaveLength(10)
    expect((await local.select(user, { ...spec, complete: true })).data).toHaveLength(1200)
  } finally { pool.mockRestore() }
})
