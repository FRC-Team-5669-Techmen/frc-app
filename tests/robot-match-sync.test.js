// The automatic robot match import (ledger 0042, migration 0056): one sync run
// (api/_lib/robotMatchSync.js) over an injected database and a fake GitHub,
// the caller check of api/robot-match-sync.js, the "every field" reader the
// match page and the connector use, the auto result reader, the status
// summary, and the two connector reads that carry them. The database half is
// 0056_robot_match_auto_import_rls_test.sql and tools/sql-harness/mutants-0056.mjs.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { runSync, LIMIT } from '../api/_lib/robotMatchSync.js'
import { caller, githubFetch } from '../api/robot-match-sync.js'
import { telemetrySections, telemetryText, autoResultOf, syncSummary, latestDataCommit } from '../src/robotMatches.js'
import { robotFile } from '../src/dev/fixture/features/robotmatches.js'
import { runTool } from '../api/_lib/connector/tools.js'
import { memoryBackend, testClock, testRandom } from './connector/memory-backend.js'

const SAMPLE = JSON.parse(readFileSync(new URL('./fixtures/robot-match-sample.json', import.meta.url), 'utf8'))
const SHA1 = 'a'.repeat(40)
const SHA2 = 'b'.repeat(40)
const file = (n, hour, o = {}) => ({ name: `20261028-${String(hour).padStart(2, '0')}0000_practice_${n}.json`, raw: robotFile({ startedAt: `2026-10-28T${String(hour).padStart(2, '0')}:00:00`, robotMatch: n, ...o }) })

/** A fake GitHub: the newest commit on match-data/, the folder listing, raw files and the battery history. */
function github({ sha = SHA1, files = [], extra = {}, history = null, listStatus = 200, commitStatus = 200 } = {}) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (url.includes('/commits?path=match-data')) {
      if (commitStatus !== 200) return { ok: false, status: commitStatus, json: async () => ({}) }
      return { ok: true, status: 200, json: async () => (sha ? [{ sha }] : []) }
    }
    if (url.startsWith('https://api.github.com/') && url.includes('/contents/')) {
      if (listStatus !== 200) return { ok: false, status: listStatus, json: async () => ({}) }
      const names = [...files.map((f) => f.name), ...Object.keys(extra)]
      return { ok: true, status: 200, json: async () => names.map((name) => ({ type: 'file', name, download_url: `https://raw.example/${name}` })) }
    }
    if (url.endsWith('battery-history.csv')) return history ? { ok: true, status: 200, text: async () => history } : { ok: false, status: 404, text: async () => '' }
    const name = decodeURIComponent(url.split('/').pop())
    const f = files.find((x) => x.name === name)
    if (f) return { ok: true, status: 200, text: async () => JSON.stringify(f.raw) }
    if (name in extra) return extra[name] === 404 ? { ok: false, status: 404, text: async () => '' } : { ok: true, status: 200, text: async () => extra[name] }
    return { ok: false, status: 404, text: async () => '' }
  }
  return { fetchImpl, calls }
}

/** An in-memory stand-in for the four service-role calls, with 0038's dedupe by file name. */
function fakeDb({ enabled = true, last_commit = null, existing = [], members = [], failed = [] } = {}) {
  const st = { enabled, last_commit, imported: [], finished: [], loadTests: [], files: new Map(failed.map((f) => [f, 'failed'])) }
  const names = new Set(existing)
  return {
    st,
    async state() { return { enabled: st.enabled, last_commit: st.last_commit } },
    async context() {
      return { existing: new Set(names), failed: new Set([...st.files].filter(([, s]) => s === 'failed').map(([f]) => f)), members, batteries: [{ id: 'b-1', label: 'B01', status: 'competition' }], routines: [], events: [], simRows: [] }
    },
    async autoImport(fileName, raw, links, needs) {
      if (!st.enabled) return { status: 'paused' }
      if (names.has(fileName)) return { status: 'already' }
      names.add(fileName); st.imported.push({ fileName, raw, links, needs }); st.files.set(fileName, 'imported')
      return { status: 'imported' }
    },
    async loadTests(rows) { st.loadTests.push(rows); return { imported: rows.map(() => ({})), already: 0 } },
    async finish(commit, result, failures) { st.finished.push({ commit, result, failures }); if (commit) st.last_commit = commit },
  }
}

describe('one automatic sync run', () => {
  it('imports every new file once, oldest first, with exact crew names only, and records the commit (positive control)', async () => {
    const members = [{ id: 'm-riley', name: 'Riley', full_name: 'Riley Student', nickname: 'Riley' }, { id: 'm-sam', name: 'Sam Student', full_name: 'Sam Student' }, { id: 'm-sam2', name: 'Sam Ortiz', full_name: 'Sam Ortiz' }]
    const db = fakeDb({ members })
    const g = github({ files: [file(2, 11, { driver: 'Sam', battery: 'B01' }), file(1, 9, { driver: 'Riley', autoName: 'Two-piece left' })] })
    const out = await runSync({ db, fetchImpl: g.fetchImpl })
    expect(out).toMatchObject({ status: 'ok', checked: 2, new: 2, imported: 2, failed: 0, needs: 1, backlog: 0, commit: SHA1 })
    expect(db.st.imported.map((x) => x.raw.robotMatch)).toEqual([1, 2])
    expect(db.st.imported[0].links).toMatchObject({ driver: 'm-riley', new_routine: 'Two-piece left' })
    // "Sam" could be two members: never a guess, the choice is listed instead.
    expect(db.st.imported[1].links.driver).toBeNull()
    expect(db.st.imported[1].links.battery).toBe('b-1')
    expect(db.st.imported[1].needs.join(' ')).toMatch(/driver "Sam" could be/)
    expect(db.st.finished.at(-1)).toMatchObject({ commit: SHA1, failures: [] })
  })

  it('asks GitHub one question when nothing changed, and imports nothing', async () => {
    const db = fakeDb({ last_commit: SHA1 })
    const g = github({ files: [file(1, 9)] })
    expect(await runSync({ db, fetchImpl: g.fetchImpl })).toMatchObject({ status: 'unchanged' })
    expect(g.calls).toHaveLength(1)
    expect(db.st.imported).toHaveLength(0)
    // Check now (force) looks anyway: positive control for the shortcut.
    expect(await runSync({ db, fetchImpl: g.fetchImpl, force: true })).toMatchObject({ status: 'ok', imported: 1 })
  })

  it('never imports a file twice: a second run over the same folder finds nothing new', async () => {
    const db = fakeDb()
    const g = github({ files: [file(1, 9), file(2, 10)] })
    await runSync({ db, fetchImpl: g.fetchImpl })
    const again = await runSync({ db, fetchImpl: github({ sha: SHA2, files: [file(1, 9), file(2, 10)] }).fetchImpl })
    expect(again).toMatchObject({ status: 'ok', new: 0, imported: 0 })
    expect(db.st.imported).toHaveLength(2)
  })

  it('lists a file it cannot read with the reason and still imports the rest', async () => {
    const db = fakeDb()
    const g = github({ files: [file(1, 9)], extra: { '20261028-120000_practice_7.json': '{ not json', '20261028-130000_practice_8.json': 404 } })
    const out = await runSync({ db, fetchImpl: g.fetchImpl })
    expect(out).toMatchObject({ imported: 1, failed: 2 })
    const fails = db.st.finished.at(-1).failures
    expect(fails).toEqual(expect.arrayContaining([
      { file: '20261028-120000_practice_7.json', error: 'This file is not valid JSON.' },
      { file: '20261028-130000_practice_8.json', error: 'GitHub answered 404 for this file.' },
    ]))
  })

  it('puts files that failed before after the new ones, so a bad file cannot hold the queue', async () => {
    const bad = Array.from({ length: LIMIT }, (_, i) => `20261001-0000${String(i).padStart(2, '0')}_practice_${i + 100}.json`)
    const db = fakeDb({ failed: bad })
    const g = github({ files: [file(1, 9)], extra: Object.fromEntries(bad.map((b) => [b, '{'])) })
    const out = await runSync({ db, fetchImpl: g.fetchImpl })
    expect(db.st.imported.map((x) => x.raw.robotMatch)).toEqual([1])
    expect(out.backlog).toBe(1)
    // A run that left files for later does not record the commit, so the next run continues.
    expect(db.st.finished.at(-1).commit).toBeNull()
  })

  it('stops at once when switched off, and does nothing before 0056 is applied', async () => {
    const g = github({ files: [file(1, 9)] })
    expect(await runSync({ db: fakeDb({ enabled: false }), fetchImpl: g.fetchImpl })).toEqual({ status: 'paused' })
    expect(g.calls).toHaveLength(0)
    const missing = { ...fakeDb(), state: async () => ({ missing: true }) }
    expect(await runSync({ db: missing, fetchImpl: g.fetchImpl })).toEqual({ status: 'not_set_up' })
  })

  it('records a GitHub refusal as the last error and keeps the last commit', async () => {
    const db = fakeDb({ last_commit: SHA1 })
    const out = await runSync({ db, fetchImpl: github({ commitStatus: 403 }).fetchImpl })
    expect(out).toMatchObject({ status: 'error', error: 'GitHub is limiting requests for now.' })
    expect(db.st.finished.at(-1)).toMatchObject({ commit: null, result: { status: 'error' } })
    expect(db.st.last_commit).toBe(SHA1)
  })

  it('says so when the robot has pushed no match data yet', async () => {
    const db = fakeDb()
    expect(await runSync({ db, fetchImpl: github({ sha: null }).fetchImpl })).toEqual({ status: 'empty' })
  })

  it('sends only the pit load tests from battery-history.csv to the database', async () => {
    const db = fakeDb()
    const history = 'time,kind,battery,rest_v,resistance_mohm,min_v,amps_at_min,brownouts,verdict\n2026-10-28T08:00:00,load_test,B01,12.9,19.5,11.4,120,0,OK\n2026-10-28T09:00:00,match,B01,12.8,,10.9,200,0,OK\n'
    const out = await runSync({ db, fetchImpl: github({ files: [], history }).fetchImpl })
    expect(db.st.loadTests).toHaveLength(1)
    expect(db.st.loadTests[0].map((r) => r.kind)).toEqual(['load_test'])
    expect(out.load_tests).toMatchObject({ imported: 1 })
  })
})

describe('who may start a run', () => {
  const env = { ROBOT_MATCH_SYNC_SECRET: 's'.repeat(32), CRON_SECRET: 'cron-secret-value' }
  it('accepts the database secret and the Vercel cron bearer (positive controls)', () => {
    expect(caller({ 'x-sync-secret': 's'.repeat(32) }, env)).toBe('sync')
    expect(caller({ authorization: 'Bearer cron-secret-value' }, env)).toBe('cron')
  })
  it('refuses no header, a wrong one, and a secret shorter than 24 characters', () => {
    expect(caller({}, env)).toBeNull()
    expect(caller({ 'x-sync-secret': 's'.repeat(31) }, env)).toBeNull()
    expect(caller({ authorization: 'Bearer nope' }, env)).toBeNull()
    expect(caller({ 'x-sync-secret': 'short' }, { ROBOT_MATCH_SYNC_SECRET: 'short' })).toBeNull()
    expect(caller({ authorization: 'Bearer ' }, { CRON_SECRET: '' })).toBeNull()
  })
  it('adds the GitHub token to api.github.com calls only', async () => {
    const seen = []
    const f = githubFetch('tok', async (url, init) => { seen.push([url, init?.headers?.Authorization ?? null]); return {} })
    await f('https://api.github.com/repos/x/y/commits', { headers: { Accept: 'a' } })
    await f('https://raw.githubusercontent.com/x/y/main/z.json')
    expect(seen).toEqual([['https://api.github.com/repos/x/y/commits', 'Bearer tok'], ['https://raw.githubusercontent.com/x/y/main/z.json', null]])
  })
})

describe('every field of a robot file', () => {
  it('groups every schema 1 field with labels and units; not recorded is --, never 0', () => {
    const t = telemetrySections(SAMPLE)
    expect(t.schema).toBe(1)
    expect(t.groups.map((g) => g.key)).toEqual(['match', 'scoring', 'battery', 'drive', 'aim', 'climb', 'can'])
    const field = (k) => t.groups.flatMap((g) => g.rows).find((r) => r.field === k)
    expect(field('battery.min').text).toBe('13.5 V')
    expect(field('aim.aimOnPct').text).toBe('96.6%')
    expect(field('climb.liftAtSeconds').text).toBe('--')
    expect(field('scoring.launchRpmErrorMean').text).toBe('--')
    expect(field('climb.hangingAtEnd').text).toBe('no')
    expect(field('scoring.ballsTotal').text).toBe('0')
    expect(t.phases).toHaveLength(SAMPLE.phases.length)
    expect(t.events).toBe(SAMPLE.events.length)
  })

  it('every leaf of the sample file is shown somewhere (nothing dropped)', () => {
    const t = telemetrySections(SAMPLE)
    const shown = new Set(t.groups.flatMap((g) => g.rows.map((r) => r.field)))
    const skip = new Set(['schema', 'phases', 'events', 'scoring.notReadySecondsByReason'])
    const leaves = []
    for (const [k, v] of Object.entries(SAMPLE)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) for (const kk of Object.keys(v)) leaves.push(`${k}.${kk}`)
      else leaves.push(k)
    }
    expect(leaves.filter((l) => !skip.has(l) && !shown.has(l))).toEqual([])
  })

  it('keeps a field it does not know, under Other fields or in its group', () => {
    const t = telemetrySections({ ...SAMPLE, futureField: { kept: true }, battery: { ...SAMPLE.battery, newReading: 4 } })
    expect(t.groups.at(-1)).toMatchObject({ key: 'other', rows: [{ field: 'futureField', text: '{"kept":true}' }] })
    expect(t.groups.find((g) => g.key === 'battery').rows.some((r) => r.field === 'battery.newReading' && r.text === '4')).toBe(true)
  })

  it('answers null for a Match Sim record with no file', () => {
    expect(telemetrySections(null)).toBeNull()
    expect(telemetryText(null)).toBe('--')
    expect(telemetryText(Number.NaN)).toBe('--')
  })
})

describe('how the auto went', () => {
  it('reads auto.result or autoResult; schema 1 files carry none', () => {
    expect(autoResultOf(SAMPLE)).toBeNull()
    expect(autoResultOf({ auto: { result: 'Partial', problem: ' missed one ' } })).toEqual({ result: 'partial', problem: 'missed one' })
    expect(autoResultOf({ autoResult: 'success', autoProblem: 'x' })).toEqual({ result: 'success', problem: null })
    expect(autoResultOf({ auto: { result: 'great' } })).toBeNull()
  })
})

describe('the status summary', () => {
  const now = Date.parse('2026-12-07T12:00:00Z')
  it('lists failed files and imported files waiting on a choice; flags a stopped schedule', () => {
    const s = syncSummary({ enabled: true, last_checked_at: '2026-12-07T11:00:00Z', last_imported_at: '2026-12-07T10:00:00Z', last_imported_count: 2 }, [
      { file_name: 'a.json', status: 'failed', error: 'bad', last_tried_at: '2026-12-07T11:00:00Z' },
      { file_name: 'b.json', status: 'imported', needs: ['driver "Sam" could be two'], match_id: 'm1' },
      { file_name: 'c.json', status: 'imported', needs: [] },
    ], now)
    expect(s).toMatchObject({ enabled: true, stale: true, lastImportedCount: 2, failed: [{ file: 'a.json', error: 'bad' }], needs: [{ file: 'b.json', matchId: 'm1' }] })
    expect(syncSummary({ enabled: true, last_checked_at: '2026-12-07T11:55:00Z' }, [], now).stale).toBe(false)
    expect(syncSummary({ enabled: false }, [], now).stale).toBe(false)
    expect(syncSummary(null)).toBeNull()
  })
})

describe('the newest commit on match-data/', () => {
  it('reads a sha, an empty folder, and a refusal', async () => {
    const f = (status, body) => async () => ({ ok: status === 200, status, json: async () => body })
    expect(await latestDataCommit(f(200, [{ sha: SHA1 }]))).toEqual({ sha: SHA1 })
    expect(await latestDataCommit(f(200, []))).toEqual({ none: true })
    expect(await latestDataCommit(f(429, {}))).toEqual({ error: 'GitHub is limiting requests for now.' })
    expect(await latestDataCommit(async () => { throw new Error('x') })).toEqual({ error: 'GitHub could not be reached.' })
  })
})

describe('the connector reads', () => {
  let ctx, syncRows
  const MATCH = { id: 'rm-1', source: 'robot_file', file_name: 'rm-1.json', kind: 'practice', started_at: '2026-10-27T20:00:00Z', match_label: 'practice 1', raw: SAMPLE, schema_version: 1 }
  beforeEach(() => {
    const backend = memoryBackend({ rpcImpl: (s, fn, args, st, def) => (fn === 'admin_get_members' ? { data: [], error: null } : def(s, fn, args)) })
    syncRows = { robot_match_sync: [{ enabled: true, last_checked_at: '2026-12-07T11:55:00Z', last_imported_at: '2026-12-07T10:00:00Z', last_imported_count: 1 }],
      robot_match_sync_files: [{ file_name: 'bad.json', status: 'failed', error: 'This file is not valid JSON.', last_tried_at: '2026-12-07T11:55:00Z' }] }
    backend.select = async (_s, spec) => {
      if (spec.table === 'robot_matches') return { data: [MATCH], error: null }
      if (spec.table in syncRows) return syncRows[spec.table] ? { data: syncRows[spec.table], error: null } : { data: null, error: { code: 'PGRST205', message: 'no table' } }
      return { data: [], error: null }
    }
    ctx = { backend, session: { accessToken: 'minted', user: { id: 'u-admin' } }, token: { id: 't1' }, now: testClock(), random: testRandom(), cache: new Map() }
  })

  it('get_robot_match gives every field with its label, and the whole file', async () => {
    const one = await runTool(ctx, 'get_robot_match', { said: 'show practice 1', match: 'practice 1' })
    expect(one.status).toBe('ok')
    expect(one.telemetry.groups.find((g) => g.group === 'Battery').fields).toMatchObject({ Lowest: '13.5 V', Brownouts: '0' })
    expect(one.telemetry.groups.find((g) => g.group === 'Climb').fields['Lift started at']).toBe('--')
    expect(one.auto_result).toBeNull()
    expect(one.robot_file).toEqual(SAMPLE)
  })

  it('list_robot_matches carries the automatic import status, and null before 0056', async () => {
    const out = await runTool(ctx, 'list_robot_matches', { said: 'show the robot matches' })
    expect(out.auto_import).toMatchObject({ on: true, last_imported_count: 1, files_that_failed: [{ file: 'bad.json', reason: 'This file is not valid JSON.' }] })
    syncRows.robot_match_sync = null
    ctx.cache = new Map()
    const before = await runTool(ctx, 'list_robot_matches', { said: 'show the robot matches' })
    expect(before.status).toBe('ok')
    expect(before.auto_import).toBeNull()
  })
})
