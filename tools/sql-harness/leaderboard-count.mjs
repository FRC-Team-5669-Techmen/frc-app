// node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/leaderboard-count.mjs
// Holds migration 0073's printed totals against the app's own pairing code, on a
// seeded team in a disposable database. Rolled back.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { createServer } from 'vite'

if (!/^\/tmp\/frc-sqlh-[\w-]+$/.test(process.env.PGHOST) || process.env.PGDATABASE !== 'frc') throw Error('Requires disposable SQL harness')
// The app's modules import each other without extensions, which only Vite resolves.
const vite = await createServer({ configFile: false, root: new URL('../..', import.meta.url).pathname, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const { sessionsFromEvents, isSessionCounted } = await vite.ssrLoadModule('/src/hoursUtils.js')
const c = new pg.Client()
const notices = []
c.on('notice', (n) => notices.push(n.message))
await c.connect()
const q = async (s, p) => (await c.query(s, p)).rows
try {
  await q('begin')
  await q("update seasons set start_date = '2000-01-01', end_date = '2000-06-01'")
  await q("insert into seasons(name, start_date, end_date) values ('Fixture', (now() at time zone 'America/Los_Angeles')::date - 60, (now() at time zone 'America/Los_Angeles')::date + 60)")
  const sql = readFileSync(new URL('../../supabase/migrations/0073_leaderboard_count.sql', import.meta.url), 'utf8')
  const run = async () => { notices.length = 0; await q(sql); return notices.filter((n) => n.startsWith('0073 leaderboard')).map((n) => n.match(/[\d.]+(?= (?:of|go down|hours))/g).map(Number)) }
  const [s0, a0] = await run()

  const people = ['voided', 'pending', 'approved', 'plain', 'long', 'paused', 'mentor'].map((kind) => ({ kind, id: randomUUID() }))
  await q("insert into auth.users(id, email) select u, u||'@example.invalid' from unnest($1::uuid[]) u", [people.map((p) => p.id)])
  await q("insert into profiles(id, full_name, approved, status) select u, 'Fixture', true, 'active' from unnest($1::uuid[]) u on conflict(id) do update set approved=true, status='active'", [people.map((p) => p.id)])
  await q("insert into member_roles(member_id, role) values ($1, 'mentor') on conflict do nothing", [people.at(-1).id])
  const day = Date.now() - 20 * 864e5
  const drop = {}
  for (const p of people) {
    const mk = (type, h, pauses = []) => ({ id: randomUUID(), user_id: p.id, type, event_time: new Date(day + h * 36e5).toISOString(), category: 'build', pauses })
    const pause = p.kind === 'paused' ? [{ start: new Date(day + 36e5).toISOString(), end: new Date(day + 2 * 36e5).toISOString() }] : []
    const ev = [mk('in', 0, pause), mk('out', p.kind === 'long' ? 30 : 4), mk('in', 72), mk('out', 75)]
    for (const e of ev) await q('insert into attendance_events(id, user_id, type, event_time, category, pauses) values ($1,$2,$3,$4,$5,$6)', [e.id, e.user_id, e.type, e.event_time, e.category, JSON.stringify(e.pauses)])
    const status = { approved: 'approved', plain: null, pending: 'pending' }[p.kind] ?? (p.kind === 'plain' ? null : 'voided')
    if (status) await q('insert into session_reviews(user_id, checkin_id, checkout_id, status) values ($1,$2,$3,$4)', [p.id, ev[0].id, ev[1].id, status])
    const out = new Set(['pending', 'voided'].includes(status) ? [ev[1].id] : [])
    const sum = (list) => list.reduce((n, s) => n + s.ms, 0) / 36e5
    const all = sessionsFromEvents(ev)
    drop[p.kind] = sum(all) - sum(all.filter((s) => isSessionCounted(s, out)))
  }
  console.log(drop)
  const students = Object.entries(drop).filter(([k]) => k !== 'mentor').map(([, v]) => v)
  const [s1, a1] = await run()
  console.log(notices)
  assert.equal(s1[0] - s0[0], students.filter((v) => v > 0).length)
  assert.equal(s1[1] - s0[1], 6)
  assert.equal(s1[2], Math.max(s0[2], ...students))
  assert.equal(a1[0] - a0[0], 1)
  assert.equal(a1[2], Math.max(a0[2], drop.mentor))
  console.log('leaderboard count: matches the app')
} catch (e) { console.log("FAILED", e.message, e.detail ?? "", e.where ?? ""); throw e
} finally { await q('rollback').catch(() => {}); await c.end(); await vite.close() }
