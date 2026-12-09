#!/usr/bin/env node
// SEASON DAY DRILL. A build day and an event day, run against the throwaway
// harness database by many members at once, the way the real team will hit it.
//
//   node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/season-day.mjs
//   SEASON_DAY_STUDENTS=80 ... (default 48: 1.5x the ~32 who sign in on a build day)
//
// Why this shape (research, docs/testing/season-readiness.md): real journeys,
// not single endpoints (AWS performance-testing guidance); a mix of people and
// random think time; varied data; load at 1.5-2x the real peak; faults on
// purpose (Shopify's Game Days, Google DiRT): double taps on a tag, a scout's
// phone replaying its offline queue, two mentors approving on two phones.
//
// Every request goes through a pool sized like Supabase's PostgREST pool and
// runs as the member (request.jwt.claims + role authenticated), the way the
// app's requests do. Each scenario states what must be true afterwards and
// counts both directions (what must exist AND what must not).
import pg from 'pg'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

if (!process.env.PGHOST?.startsWith('/tmp/')) throw new Error('Run only through tools/sql-harness/run.mjs --node')
const STUDENTS = Number(process.env.SEASON_DAY_STUDENTS) || 48
const POOL = Number(process.env.SEASON_DAY_POOL) || 20
const admin = new pg.Client(); await admin.connect()
const pool = new pg.Pool({ max: POOL })
const q = async (sql, args = []) => (await admin.query(sql, args)).rows
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const think = (lo, hi) => sleep(lo + Math.random() * (hi - lo))

const lat = new Map() // op -> [ms]
const codes = new Map() // op:code -> n
let passed = 0, failed = 0
function check(label, ok, detail = '') {
  if (ok) { passed++; console.log(`PASS season day: ${label}`) }
  else { failed++; console.log(`FAIL season day: ${label} ${detail}`) }
}

// One request as one member, through the pool. Returns { ok, rows, code, ms }.
async function as(member, op, sql, args = []) {
  const c = await pool.connect(); const t = performance.now()
  try {
    await c.query('begin')
    await c.query("select set_config('statement_timeout','8000',true), set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)", [member, JSON.stringify({ sub: member, role: 'authenticated' })])
    await c.query('set local role authenticated')
    const r = await c.query(sql, args)
    await c.query('commit')
    return { ok: true, rows: r.rows, code: null, ms: performance.now() - t }
  } catch (e) {
    await c.query('rollback').catch(() => {})
    return { ok: false, rows: [], code: e.code || 'ERR', message: e.message, ms: performance.now() - t }
  } finally {
    const ms = performance.now() - t
    if (!lat.has(op)) lat.set(op, []); lat.get(op).push(ms)
    c.release()
  }
}
function tally(op, r) { const k = `${op}:${r.ok ? 'ok' : r.code}`; codes.set(k, (codes.get(k) || 0) + 1); return r }

// ── the team ────────────────────────────────────────────────────────────────
async function member(role, label) {
  const [{ id }] = await q('select gen_random_uuid()::text as id')
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${label}.${id.slice(0, 8)}@boscotech.edu`])
  await q("insert into public.profiles(id,approved,full_name) values($1,true,$2) on conflict(id) do update set approved=true, full_name=excluded.full_name", [id, label])
  await q('insert into public.member_roles(member_id,role) values($1,$2) on conflict do nothing', [id, role])
  return id
}
const students = []
for (let i = 0; i < STUDENTS; i++) students.push(await member('student', `Drill Student ${i + 1}`))
const mentors = [await member('mentor', 'Drill Mentor A'), await member('mentor', 'Drill Mentor B')]
console.log(`season day: ${STUDENTS} students, ${mentors.length} mentors, pool ${POOL}`)

try {
  // ── 1. The 3:10 bell: everyone taps in within a few seconds ─────────────
  // 20% of students double-tap (two requests ~30 ms apart, a common NFC habit).
  const doubleIn = new Set(students.filter(() => Math.random() < 0.2))
  await Promise.all(students.map(async (s) => {
    await think(0, 4000)
    const tap = async () => tally('check_in', await as(s, 'check_in', "select public.attendance_record('in','shop','nfc','build',true,null,null)"))
    if (doubleIn.has(s)) await Promise.all([tap(), think(10, 40).then(tap)])
    else await tap()
  }))
  const opens = await q("select user_id, count(*)::int n from public.attendance_events where user_id = any($1) and type='in' group by user_id", [students])
  check(`every one of ${STUDENTS} students has exactly one IN after the bell rush (${doubleIn.size} double taps)`,
    opens.length === STUDENTS && opens.every((r) => r.n === 1), JSON.stringify(opens.filter((r) => r.n !== 1).slice(0, 3)))

  // ── 2. 5:00 PM: everyone asks to sign out with a note; double taps again ──
  const doubleOut = new Set(students.filter(() => Math.random() < 0.25))
  const outErrors = []
  await Promise.all(students.map(async (s, i) => {
    await think(0, 3000)
    const ask = async () => {
      const r = tally('request_signout', await as(s, 'request_signout', "select (public.request_signout($1,true,'shop','nfc')).id", [`Drill note ${i}: deburred the gearbox plate`]))
      if (!r.ok) outErrors.push(r.code + ' ' + r.message)
      return r
    }
    if (doubleOut.has(s)) await Promise.all([ask(), think(5, 30).then(ask)])
    else await ask()
  }))
  const pend = await q("select member_id, count(*)::int n from public.signout_requests where member_id = any($1) and status='pending' group by member_id", [students])
  check(`every student has exactly one pending sign-out (${doubleOut.size} double taps)`,
    pend.length === STUDENTS && pend.every((r) => r.n === 1), `pending rows for ${pend.length}`)
  check(`no student saw an error on a sign-out double tap (errors: ${outErrors.length})`, outErrors.length === 0, outErrors.slice(0, 3).join(' | '))

  // Two mentors press Approve all on two phones at the same moment, while the
  // last few students are still tapping in to ask.
  const [a, b] = await Promise.all(mentors.map((m) => as(m, 'approve_all', 'select public.approve_all_signouts() as n')))
  tally('approve_all', a); tally('approve_all', b)
  check('both mentors\' Approve all finished without an error or deadlock', a.ok && b.ok, `${a.code} ${a.message || ''} / ${b.code} ${b.message || ''}`)
  const approvedCount = (a.rows[0]?.n || 0) + (b.rows[0]?.n || 0)
  check(`Approve all approved each request once across both phones (${approvedCount} of ${STUDENTS})`, approvedCount === STUDENTS)
  const outs = await q("select user_id, count(*)::int n from public.attendance_events where user_id = any($1) and type='out' group by user_id", [students])
  check(`every student has exactly one OUT (present: ${outs.length}, any doubled: ${outs.filter((r) => r.n !== 1).length})`,
    outs.length === STUDENTS && outs.every((r) => r.n === 1))
  const leftPending = await q("select count(*)::int n from public.signout_requests where member_id = any($1) and status='pending'", [students])
  check('no request is left pending after Approve all', leftPending[0].n === 0, String(leftPending[0].n))

  // ── 3. Event day: scouting at match pace with flaky Wi-Fi ───────────────
  const event = randomUUID()
  await q("insert into public.events(id,title,kind,starts_at,ends_at) values($1,'Drill District Event','competition',now(),now()+interval '1 day')", [event])
  const scouts = students.slice(0, Math.min(18, STUDENTS)) // three crews of six
  const MATCHES = Number(process.env.SEASON_DAY_MATCHES) || 24
  const ops = [] // { scout, id, op, payload }
  const scoutErrors = []
  for (let m = 1; m <= MATCHES; m++) {
    const crew = scouts.slice(((Math.floor((m - 1) / 6)) % 3) * 6, ((Math.floor((m - 1) / 6)) % 3) * 6 + 6)
    await Promise.all(crew.map(async (s, slot) => {
      await think(0, 400) // every scout submits within seconds of the match ending
      const id = randomUUID(), op = randomUUID(), team = 1000 + ((m * 7 + slot * 13) % 60)
      const payload = { source: 'live', answers: { trench: ['yes', 'no', 'did_not_see'][(m + slot) % 3] }, notes: `Drill match ${m} slot ${slot}` }
      const save = () => as(s, 'scouting_save', 'select public.scouting_save($1,$2,$3,$4,$5,$6,$7,$8,$9) as r', [id, event, 'observation', team, `qm${m}`, payload, 0, op, s])
      let r = tally('scouting_save', await save())
      // 30% of phones lose Wi-Fi mid-request and replay the same operation,
      // sometimes while the first is still in flight.
      if (Math.random() < 0.3) {
        const replays = await Promise.all([save(), think(0, 50).then(save)])
        for (const x of replays) { tally('scouting_replay', x); if (!x.ok) scoutErrors.push(`replay ${x.code} ${x.message}`) }
        if (!r.ok) r = replays.find((x) => x.ok) || r
      }
      if (!r.ok) scoutErrors.push(`${r.code} ${r.message}`)
      ops.push({ id, op })
    }))
    await think(20, 60) // the next match starts (compressed from ~7 minutes)
  }
  const saved = await q('select count(*)::int n, count(distinct id)::int d from public.scouting_records where event_id=$1', [event])
  check(`every observation landed once (${saved[0].n} rows for ${ops.length} saves)`, saved[0].n === ops.length && saved[0].d === ops.length)
  check(`no scout saw an error, including offline replays (errors: ${scoutErrors.length})`, scoutErrors.length === 0, scoutErrors.slice(0, 3).join(' | '))
  const revs = await q('select count(*)::int n from public.scouting_revisions where event_id=$1', [event])
  check(`a replayed save made no extra revision (${revs[0].n} revisions)`, revs[0].n === ops.length)

  // Positive control: the same drill's checks DO see a double. Insert a second
  // IN for one student directly and require the bell-rush check to notice it.
  await q("insert into public.attendance_events(user_id,type,method,category,event_time) values($1,'in','nfc','build',now()-interval '3 hours')", [students[0]])
  const ctrl = await q("select count(*)::int n from public.attendance_events where user_id=$1 and type='in'", [students[0]])
  check('positive control: a planted duplicate IN is counted as 2', ctrl[0].n === 2)
} finally {
  const pct = (xs, p) => { const s = [...xs].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] }
  for (const [op, xs] of lat) console.log(`season day latency ${op}: n=${xs.length} p50=${pct(xs, 0.5).toFixed(1)}ms p95=${pct(xs, 0.95).toFixed(1)}ms max=${Math.max(...xs).toFixed(1)}ms`)
  console.log('season day outcomes: ' + [...codes].map(([k, v]) => `${k}=${v}`).join(' '))
  await pool.end(); await admin.end()
}
console.log(`season day: ${passed}/${passed + failed} checks passed`)
if (failed) process.exit(1)
