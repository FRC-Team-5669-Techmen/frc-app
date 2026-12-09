// Sending match plans (ledger 0046): src/strategy/sync.js. A fake client and
// store; every outcome the page shows is driven both ways.
import { describe, it, expect, beforeEach } from 'vitest'
import { draftKey, draftPending, flushDrafts, makeDraft, markPending, pendingMatches, sendDraft } from '../src/strategy/sync.js'
import { _resetWriteVia } from '../src/writeVia.js'

const plan = { roles: { 5669: 'scorer' }, autos: {}, note: 'go', strokes: [] }
const client = (answer) => { const calls = []; return { calls, rpc: async (fn, args) => { calls.push({ fn, args }); return typeof answer === 'function' ? answer(fn, args) : answer } } }
function memStore() {
  const m = new Map()
  return { m, getDraft: async (u, e, k) => m.get(`${u}:${e}:${k}`) ?? null, saveDraft: async (u, e, k, v) => { m.set(`${u}:${e}:${k}`, v) } }
}
const mem = new Map()
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) }
beforeEach(() => { mem.clear(); _resetWriteVia() })

describe('a draft', () => {
  it('is pending until the server holds the same plan', () => {
    const d = makeDraft(plan, 2)
    expect(d.base).toBe(2)
    expect(draftPending(null, null)).toBe(false)
    expect(draftPending(d, null)).toBe(true)
    expect(draftPending(d, { plan: { ...plan, by: 'x', at: 'y' } })).toBe(false)
    expect(draftPending(d, { plan: { ...plan, note: 'other' } })).toBe(true)
  })
})

describe('sendDraft', () => {
  const send = (c, online = true) => sendDraft({ client: c, eventId: 'e', matchKey: 'qm4', draft: makeDraft(plan, 3), online: () => online })
  it('saved: sends the version it was edited from, and only the four plan keys', async () => {
    const c = client({ data: { match_key: 'qm4', version: 4 }, error: null })
    const r = await send(c)
    expect(r).toMatchObject({ status: 'saved', row: { version: 4 } })
    expect(c.calls).toEqual([{ fn: 'match_strategy_save', args: { p_event: 'e', p_match: 'qm4', p_plan: { ...plan }, p_expected: 3 } }])
  })
  it('conflict, missing, refused and offline each keep the draft', async () => {
    expect((await send(client({ data: null, error: { code: 'PT409', message: 'x' } }))).status).toBe('conflict')
    expect((await send(client({ data: null, error: { code: 'PGRST202', message: 'x' } }))).status).toBe('missing')
    expect((await send(client({ data: null, error: { code: '42501', message: 'x' } }))).status).toBe('refused')
    expect((await send(client({ data: null, error: { code: '08006', message: 'x' } }))).status).toBe('offline')
    expect((await send(client(() => { throw new Error('network') }))).status).toBe('offline')
  })
  it('with no signal nothing is sent at all', async () => {
    const c = client({ data: {}, error: null })
    expect((await send(c, false)).status).toBe('offline')
    expect(c.calls).toHaveLength(0)
  })
})

describe('waiting drafts', () => {
  it('flushDrafts sends each waiting match, rebases the draft, and clears the mark', async () => {
    const store = memStore()
    await store.saveDraft('u', 'e', draftKey('qm4'), makeDraft(plan, 1))
    await store.saveDraft('u', 'e', draftKey('qm9'), makeDraft(plan, 0))
    markPending('e', 'qm4', true); markPending('e', 'qm9', true)
    expect(pendingMatches('e')).toEqual(['qm4', 'qm9'])
    const c = client((fn, a) => (a.p_match === 'qm9' ? { data: null, error: { code: 'PT409', message: 'x' } } : { data: { match_key: a.p_match, version: 2 }, error: null }))
    const out = await flushDrafts({ store, client: c, memberId: 'u', eventId: 'e', online: () => true })
    expect(out.sent.map(r => r.match_key)).toEqual(['qm4'])
    expect(out.conflicts).toEqual(['qm9'])
    expect(pendingMatches('e')).toEqual(['qm9'])
    expect((await store.getDraft('u', 'e', draftKey('qm4'))).base).toBe(2)
  })
  it('offline: sends nothing and keeps every mark', async () => {
    const store = memStore()
    await store.saveDraft('u', 'e', draftKey('qm4'), makeDraft(plan, 1))
    markPending('e', 'qm4', true)
    const c = client({ data: {}, error: null })
    const out = await flushDrafts({ store, client: c, memberId: 'u', eventId: 'e', online: () => false })
    expect([out.status, c.calls.length, pendingMatches('e')]).toEqual(['offline', 0, ['qm4']])
  })
})
