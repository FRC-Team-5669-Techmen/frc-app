// The security watch (ledger 0040, migration 0054, docs/subsystems/security.md):
// the page's model (src/securityWatch.js), its route and catalog lines, and the
// connector's best-effort notes. The database half is
// supabase/migrations/0054_security_watch_rls_test.sql in the SQL harness.
// Every refusal or absence is paired with the same fixture the other way.
import { beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { KINDS, dayBars, kindTotals, loadSecurityWatch, personLine, shortDay, siteLabel, whoLabel } from '../src/securityWatch.js'
import { TOOLS, toolsFor } from '../src/adminTools.js'
import { GUIDE, guideFor } from '../src/featureGuide.js'
import { route } from '../api/connector/[route].js'
import { handleMcp, resetMcpCaches } from '../api/_lib/connector/mcp.js'
import { clearClientCache, memoryLimiter } from '../api/_lib/connector/oauth.js'
import { memoryBackend, testClock, testRandom } from './connector/memory-backend.js'

const SQL = readFileSync(new URL('../supabase/migrations/0054_security_watch.sql', import.meta.url), 'utf8')

describe('the page model', () => {
  it('stacks each day by kind and finds the tallest day', () => {
    const b = dayBars([
      { day: '2026-12-01', privileged: 2, other_member: 1, request_failed: 0, connector: 0, flood: 0 },
      { day: '2026-12-02', privileged: 0, other_member: 0, request_failed: 0, connector: 0, flood: 0 },
      { day: '2026-12-03', privileged: 4, other_member: 0, request_failed: 1, connector: 0, flood: 1 },
    ])
    expect(b.max).toBe(6)
    expect(b.total).toBe(9)
    expect(b.rows[0].segments.map((s) => s.key)).toEqual(['privileged', 'other_member'])
    expect(b.rows[1].segments).toEqual([]) // a quiet day draws nothing (positive control: the other two do)
    expect(b.rows[2].total).toBe(6)
  })
  it('a missing or junk payload draws an empty chart, never a crash', () => {
    expect(dayBars(undefined)).toEqual({ rows: [], max: 0, total: 0 })
    expect(dayBars([{ day: 'x', privileged: 'nope' }]).total).toBe(0)
  })
  it('kind totals keep only kinds that happened, in chart order', () => {
    expect(kindTotals({ flood: 1, privileged: 3 }).map((k) => [k.key, k.n])).toEqual([['privileged', 3], ['flood', 1]])
    expect(kindTotals({})).toEqual([])
  })
  it('every kind the database may write has a label, and no label names a kind it cannot write', () => {
    const check = /kind in \(([^)]+)\)/.exec(SQL)[1].match(/'([a-z_]+)'/g).map((s) => s.slice(1, -1))
    expect(KINDS.map((k) => k.key).sort()).toEqual(check.sort())
  })
  it('says who in words: a name, signed out, or not matched', () => {
    expect(whoLabel({ name: 'Fixture Person' })).toBe('Fixture Person')
    expect(whoLabel({ signed_out: true })).toBe('Someone signed out')
    expect(whoLabel({})).toBe('Not matched to one member')
    expect(siteLabel('staff_void_event')).toBe('staff void event')
    expect(siteLabel('ring')).toBe('Many at once')
    expect(personLine({ kinds: { privileged: 4, other_member: 1, bogus: 9 } })).toBe("4 staff-only action, 1 another member's records")
    expect(shortDay('2026-12-07')).toBe('Dec 7')
  })
})

describe('loading the watch', () => {
  const fake = (summary, refresh = { data: 0, error: null }) => {
    const calls = []
    return { calls, rpc: async (fn, args) => { calls.push(fn); if (fn === 'security_watch_refresh') { if (refresh instanceof Error) throw refresh; return refresh } return summary } }
  }
  it('staff: refresh first, then the summary (positive control)', async () => {
    const sb = fake({ data: { kinds: { privileged: 1 } }, error: null })
    const r = await loadSecurityWatch(sb)
    expect(r).toEqual({ status: 'ok', data: { kinds: { privileged: 1 } } })
    expect(sb.calls).toEqual(['security_watch_refresh', 'security_watch_summary'])
  })
  it('not staff: denied, which the page turns into the unknown-address redirect', async () => {
    expect((await loadSecurityWatch(fake({ data: null, error: { code: '42501', message: 'Staff only' } }))).status).toBe('denied')
  })
  it('migration not applied: missing, never a fault', async () => {
    expect((await loadSecurityWatch(fake({ data: null, error: { code: 'PGRST202' } }))).status).toBe('missing')
  })
  it('a failed refresh never stops the read', async () => {
    const r = await loadSecurityWatch(fake({ data: {}, error: null }, new Error('network')))
    expect(r.status).toBe('ok')
  })
  it('another error is a plain sentence, not a database message', async () => {
    const r = await loadSecurityWatch(fake({ data: null, error: { code: 'XX000', message: 'relation security_attempts blew up' } }))
    expect(r.status).toBe('error')
    expect(r.message).not.toMatch(/security_attempts/)
  })
})

describe('where the page lives', () => {
  const APP = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const PAGE = readFileSync(new URL('../src/SecurityPage.jsx', import.meta.url), 'utf8')
  it('is a lazy route inside the shell', () => {
    expect(APP).toMatch(/const SecurityPage\s+= lazy\(\(\) => import\('\.\/SecurityPage'\)\)/)
    expect(APP).toMatch(/<Route path="\/security"\s+element=\{<SecurityPage hasRole=\{hasRole\} \/>\}/)
  })
  it('anyone who is not staff gets the same redirect as an unknown address', () => {
    expect(APP).toMatch(/<Route path="\*" element=\{<Navigate to="\/" replace \/>\} \/>/)
    expect(PAGE).toMatch(/if \(!isStaff \|\| state\.status === 'denied'\) return <Navigate to="\/" replace \/>/)
  })
  it('staff find it in Team admin and the guide; students and parents do not', () => {
    expect(toolsFor({ isAdmin: false }).some((t) => t.path === '/security')).toBe(true)
    expect(TOOLS.find((t) => t.path === '/security').admin).toBeUndefined()
    expect(guideFor({ isStaff: true }).some((g) => g.path === '/security')).toBe(true)
    expect(guideFor({ isStaff: false }).some((g) => g.path === '/security')).toBe(false)
    expect(guideFor({ isStaff: false, isParent: true }).some((g) => g.path === '/security')).toBe(false)
    expect(GUIDE.filter((g) => g.path === '/security')).toHaveLength(1)
  })
})

describe('the connector notes misuse, best effort', () => {
  const ORIGIN = 'https://frc-app-liard.vercel.app'
  const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'
  const VERIFIER = 'v'.repeat(43) + 'erifier-for-the-connector-test'
  const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url')
  let backend, deps, notes
  beforeEach(() => {
    resetMcpCaches(); clearClientCache()
    backend = memoryBackend()
    notes = []
    backend.noteSecurity = async (member, detail) => { notes.push([member, detail]) }
    deps = { backend, now: testClock(), random: testRandom(), fetch: async () => { throw new Error('no network') }, limiter: memoryLimiter(), isSchemaMissing: () => false }
  })
  const post = (path, body, type = 'application/json') =>
    new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { 'content-type': type }, body: type === 'application/json' ? JSON.stringify(body) : new URLSearchParams(body).toString() })
  const register = async () => (await (await route('register', post('/connector/register', { redirect_uris: [CALLBACK], client_name: 'Claude' }), ORIGIN, deps, '1.2.3.4')).json()).client_id
  const query = (clientId) => new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, code_challenge: CHALLENGE, code_challenge_method: 'S256', state: 'st8' }).toString()
  const decide = async (token, q, decision) => {
    const r = await route('authorize', post('/api/connector/authorize', { access_token: token, query: q, decision }), ORIGIN, deps)
    return { status: r.status, body: await r.json() }
  }
  const mcp = (bearer) => handleMcp(new Request(`${ORIGIN}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${bearer}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) }), ORIGIN, deps)

  it('the admin opening the card is not noted; a member opening it is, and still gets 404', async () => {
    const clientId = await register()
    expect((await decide('tok-admin', query(clientId), 'check')).body.status).toBe('ready')
    expect(notes).toEqual([])
    expect((await decide('tok-student', query(clientId), 'check')).status).toBe(404)
    expect(notes).toHaveLength(1)
    expect(notes[0][1]).toMatch(/consent card/)
  })
  it('a note that fails changes nothing about the answer', async () => {
    backend.noteSecurity = async () => { throw new Error('watch down') }
    const clientId = await register()
    expect((await decide('tok-student', query(clientId), 'check')).status).toBe(404)
  })
  it('a connection that loses admin is noted once and still refused; a working one is not noted', async () => {
    const clientId = await register()
    const d = await decide('tok-admin', query(clientId), 'connect')
    const code = new URL(d.body.redirect).searchParams.get('code')
    const tokens = await (await route('token', post('/connector/token', { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: VERIFIER, client_id: clientId }, 'application/x-www-form-urlencoded'), ORIGIN, deps)).json()
    expect((await mcp(tokens.access_token)).status).toBe(200)
    expect(notes).toEqual([])
    const realRpc = backend.rpc
    backend.rpc = async (session, fn, args) => (fn === 'connector_may_connect' ? { data: false, error: null } : realRpc(session, fn, args))
    expect((await mcp(tokens.access_token)).status).toBe(401)
    expect(notes).toHaveLength(1)
    expect(notes[0][1]).toMatch(/no longer an admin/)
  })
  it('the service-role note lives in backend.js and only calls the server-only record function', () => {
    const be = readFileSync(new URL('../api/_lib/connector/backend.js', import.meta.url), 'utf8')
    expect(be).toMatch(/rpc\('security_watch_record'/)
    expect(SQL).toMatch(/grant execute on function public\.security_watch_record\(text, uuid, text\) to service_role;/)
    expect(SQL).not.toMatch(/grant execute on function public\.security_watch_record\(text, uuid, text\) to (anon|authenticated)/)
  })
})
