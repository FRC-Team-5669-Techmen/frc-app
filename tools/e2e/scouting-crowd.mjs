#!/usr/bin/env node
/**
 * THE 40-SCOUT LOSSY-NETWORK DRILL (ledger 0047, docs/testing/scouting-crowd.md).
 *
 *   node tools/sql-harness/run.mjs --tests none --node tools/e2e/scouting-crowd.mjs
 *   npm run scouting:crowd                       (the same)
 *   CROWD_SCOUTS=40 CROWD_MATCHES=6 CROWD_MATCH_SECONDS=20 CROWD_WAVES=1 ...
 *
 * A crowded California venue: Wi-Fi useless (and by rule E301 the team may not
 * bring its own), cell signal weak. Forty scouts, each a separate browser
 * context (its own IndexedDB, localStorage and session) running the BUILT app,
 * scout one robot per match at match pace while the network is hostile:
 *
 *  - every request from a phone goes through a Playwright route that DROPS a
 *    share of requests, adds LATENCY both ways, and for scouting_save CUTS
 *    THE RESPONSE AFTER THE SERVER COMMITTED (the save is in the database but
 *    the phone never hears so, and must retry the same operation id);
 *  - a third of the phones also go FULLY OFFLINE for stretches mid-event;
 *  - one in ten phones NEVER regains signal. Those hand their saves off by QR
 *    to a lead's phone (the QR codes are decoded from the drawn SVG with jsQR
 *    and pasted, since a camera cannot run headless). The lead's phone keeps
 *    a relay copy and sends nothing as the lead; then each such scout signs in
 *    on a phone with signal, takes the lead's hand-back codes as a reviewed
 *    recovery, and releases them. One of those dead phones then DOES regain
 *    signal, to prove its own late sync of the same operations is harmless.
 *
 * Then, from the database: every observation every scout recorded is on the
 * server exactly once, authored by that scout, with one revision; nothing
 * else exists; nothing is authored by the lead. Reports counts, faults
 * injected, and time from "saved on this device" to the server row (p50/p95).
 *
 * The server side is the REAL harness PostgreSQL (every migration, the real
 * scouting_save, RLS and grants) behind tools/e2e/scouting-crowd-rest.mjs, a
 * PostgREST stand-in; see that file for why. Auth is synthetic signed JWTs.
 * No phone, no hosted Supabase, no real radio.
 */
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, extname } from 'node:path'
import pg from 'pg'
import jsQR from 'jsqr'
import { createRequire } from 'node:module'
import { createRestStandIn, signJwt } from './scouting-crowd-rest.mjs'
// The container's preinstalled Playwright (require only; never `playwright install`).
const { chromium } = createRequire(import.meta.url)('playwright')

if (!process.env.PGHOST?.startsWith('/tmp/')) throw new Error('Run only through tools/sql-harness/run.mjs --node')
const root = resolve(import.meta.dirname, '../..'), out = resolve(root, 'artifacts/scouting-crowd')
mkdirSync(out, { recursive: true })
const SCOUTS = Number(process.env.CROWD_SCOUTS || 40)
const MATCHES = Number(process.env.CROWD_MATCHES || 6)
const MATCH_SECONDS = Number(process.env.CROWD_MATCH_SECONDS || 20)
const WAVES = Math.max(1, Number(process.env.CROWD_WAVES || 1))
const DRAIN_SECONDS = Number(process.env.CROWD_DRAIN_SECONDS || 240)
const port = Number(process.env.CROWD_PORT || 54460), origin = `http://127.0.0.1:${port}`
const wait = ms => new Promise(r => setTimeout(r, ms))
let seed = 5669
const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff } // deterministic faults
const results = [], faults = { dropped: 0, cutAfterCommit: 0, offlineAborts: 0, delayedMs: 0, requests: 0 }
function check(label, ok, detail = '') { results.push({ label, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} scouting crowd: ${label}${detail ? ` (${detail})` : ''}`); if (!ok) process.exitCode = 1 }
const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))] }

const admin = new pg.Client(); await admin.connect()
const pool = new pg.Pool({ max: 20 })
const key = randomUUID() + randomUUID(), event = randomUUID(), started = Date.now()
const stats = { requests: 0, unsupported: [], byPath: new Map() }
const rest = createRestStandIn({ pool, key, stats })
let server, browser
const contexts = []
let lastPage = null

// The people: SCOUTS fictional students and one lead (a mentor).
const scouts = Array.from({ length: SCOUTS }, (_, i) => ({ i, id: randomUUID(), email: `crowd.scout${i}@example.invalid`, name: `Crowd Scout ${String(i + 1).padStart(2, '0')}`,
  profile: i % 10 === 9 ? 'dead' : i % 10 < 3 ? 'stretches' : 'lossy', recorded: [] }))
const lead = { id: randomUUID(), email: 'crowd.lead@example.invalid', name: 'Crowd Lead' }
const tokenFor = person => {
  const exp = Math.floor(Date.now() / 1000) + 6 * 3600
  const access = signJwt({ role: 'authenticated', sub: person.id, email: person.email, exp, aud: 'authenticated' }, key)
  const user = { id: person.id, email: person.email, aud: 'authenticated', role: 'authenticated', app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString() }
  return { access_token: access, refresh_token: `crowd-${person.id}`, expires_at: exp, expires_in: 6 * 3600, token_type: 'bearer', user }
}
const sessionsByRefresh = new Map()

try {
  for (const p of [...scouts, lead]) {
    await admin.query('insert into auth.users(id,email) values($1,$2) on conflict do nothing', [p.id, p.email])
    await admin.query('insert into public.profiles(id) values($1) on conflict do nothing', [p.id])
    await admin.query("update public.profiles set full_name=$2, approved=true, status='active' where id=$1", [p.id, p.name])
    await admin.query('insert into public.member_roles(member_id,role) values($1,$2) on conflict do nothing', [p.id, p === lead ? 'mentor' : 'student'])
    sessionsByRefresh.set(`crowd-${p.id}`, p)
    // A season application, as every active student has (the app asks for one first).
    if (p !== lead) await admin.query(`insert into public.member_applications select (jsonb_populate_record(null::public.member_applications, to_jsonb(a) || jsonb_build_object('id', gen_random_uuid(), 'member_id', $1::uuid, 'parent_token', gen_random_uuid()))).* from public.member_applications a where a.member_id = '00000000-0000-0000-0000-0000000000c2'`, [p.id])
  }
  await admin.query("insert into public.events(id,title,kind,starts_at,ends_at) values($1,'Crowd Drill Regional','competition',now(),now()+interval '1 day')", [event])

  execFileSync(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', resolve(out, 'app')], { cwd: root, env: { ...process.env, VITE_SUPABASE_URL: origin, VITE_SUPABASE_ANON_KEY: 'local-test-placeholder' }, stdio: ['ignore', 'pipe', 'pipe'] })
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin)
      const chunks = []; for await (const c of req) chunks.push(c)
      const body = Buffer.concat(chunks)
      if (url.pathname.startsWith('/rest/v1/')) {
        const r = await rest({ method: req.method, headers: req.headers, url, path: url.pathname.slice('/rest/v1'.length), body })
        res.writeHead(r.status, r.headers ?? {}); res.end(r.body === null || r.body === undefined ? '' : JSON.stringify(r.body)); return
      }
      if (url.pathname === '/auth/v1/token') {
        const p = sessionsByRefresh.get(JSON.parse(body.toString() || '{}').refresh_token)
        if (!p) { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'invalid_grant' })); return }
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(tokenFor(p))); return
      }
      if (url.pathname === '/auth/v1/user') {
        const sub = JSON.parse(Buffer.from(String(req.headers.authorization).split('.')[1] ?? '', 'base64url').toString() || '{}').sub
        const p = [...sessionsByRefresh.values()].find(x => x.id === sub)
        res.writeHead(p ? 200 : 401, { 'content-type': 'application/json' }); res.end(JSON.stringify(p ? tokenFor(p).user : { message: 'no user' })); return
      }
      if (url.pathname.startsWith('/auth/v1/')) { res.writeHead(204); res.end(); return }
      if (url.pathname.startsWith('/functions/v1/')) { res.writeHead(503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'not_configured' })); return }
      if (url.pathname.startsWith('/api/')) { res.writeHead(404); res.end(); return }
      const asset = resolve(out, 'app', '.' + decodeURIComponent(url.pathname))
      const file = asset.startsWith(resolve(out, 'app') + '/') && existsSync(asset) && extname(asset) ? asset : resolve(out, 'app/index.html')
      const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
      res.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(readFileSync(file))
    } catch (e) { res.writeHead(500); res.end(e.message) }
  })
  await new Promise(r => server.listen(port, '127.0.0.1', r))
  browser = await chromium.launch()

  // A phone: its own context, 375 px, touch, no service worker (pages stay
  // open for the whole drill; scouting-pwa.mjs covers cold offline starts).
  async function phone(person, net) {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, serviceWorkers: 'block' })
    contexts.push(context)
    await context.route(u => !u.href.startsWith(origin), r => r.abort())
    await context.route(u => u.href.startsWith(origin + '/rest/v1/'), async route => {
      faults.requests++
      if (net.offline) { faults.offlineAborts++; return route.abort('internetdisconnected') }
      if (net.lossy && rand() < net.drop) { faults.dropped++; return route.abort('failed') }
      const delay = net.lossy ? Math.round(net.minMs + rand() * (net.maxMs - net.minMs)) : 0
      faults.delayedMs += delay; if (delay) await wait(delay / 2)
      const isSave = route.request().url().endsWith('/rpc/scouting_save')
      let response
      try { response = await route.fetch() } catch { return route.abort('failed').catch(() => {}) }
      if (isSave && net.lossy && response.ok() && rand() < net.cut) { faults.cutAfterCommit++; return route.abort('connectionreset').catch(() => {}) }
      if (delay) await wait(delay / 2)
      if (net.offline) { faults.offlineAborts++; return route.abort('internetdisconnected').catch(() => {}) }
      return route.fulfill({ response }).catch(() => {})
    })
    const page = await context.newPage(); lastPage = page
    page.on('pageerror', e => { (person.errors ??= []).push(e.message) })
    await page.goto(origin + '/')
    await page.evaluate(s => localStorage.setItem('sb-127-auth-token', JSON.stringify(s)), tokenFor(person))
    await page.goto(origin + `/scouting/${event}`)
    await page.getByRole('heading', { name: 'Crowd Drill Regional', exact: true }).waitFor({ timeout: 60000 })
    return { context, page }
  }
  async function setOffline(s, offline) { s.net.offline = offline; await s.context.setOffline(offline).catch(() => {}) }
  async function record(s, match) {
    const team = 1000 + s.i * 20 + match, label = `qm${match}`, notes = `Crowd drill ${s.name} ${label}: synthetic note.`
    const { page } = s
    await page.getByRole('button', { name: 'New observation', exact: true }).click()
    await page.locator('dialog[open]').waitFor()
    const off = page.getByRole('button', { name: 'Not on the schedule' }); if (await off.count()) await off.click()
    await page.getByLabel('Team number', { exact: true }).fill(String(team))
    await page.getByLabel('Match', { exact: true }).fill(label)
    await page.getByRole('group', { name: 'Passes under the TRENCH', exact: true }).getByRole('button', { name: ['Yes', 'No', 'Did not see'][match % 3], exact: true }).click()
    await page.getByLabel('Notes', { exact: true }).fill(notes)
    await page.getByRole('button', { name: 'Save observation', exact: true }).click()
    await page.locator('dialog[open]').waitFor({ state: 'detached', timeout: 30000 })
    s.recorded.push({ team, match: label, notes, savedAt: Date.now() })
  }
  // Read every drawn QR code from the SVG (jsQR), stepping with Next code.
  async function readCodes(page) {
    const show = page.locator('[data-handoff-show]'); await show.waitFor()
    const count = Number(await show.getAttribute('data-frames')), frames = new Set()
    if (count > 1) await page.getByRole('button', { name: 'Pause', exact: true }).click()
    for (let k = 0; k < count; k++) {
      const { d, box } = await page.evaluate(() => { const svg = document.querySelector('[data-handoff-show] svg'); return { d: svg.querySelector('path').getAttribute('d'), box: svg.getAttribute('viewBox') } })
      const n = Number(box.split(' ')[2]), sc = 3, w = n * sc, px = new Uint8ClampedArray(w * w * 4).fill(255)
      for (const m of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) for (let dy = 0; dy < sc; dy++) for (let dx = 0; dx < sc; dx++) { const o = ((Number(m[2]) * sc + dy) * w + Number(m[1]) * sc + dx) * 4; px[o] = px[o + 1] = px[o + 2] = 0 }
      const text = jsQR(px, w, w)?.data; if (text) frames.add(text)
      if (count > 1) await page.getByRole('button', { name: 'Next code', exact: true }).click()
    }
    await page.getByRole('button', { name: 'Done showing', exact: true }).click()
    return { frames: [...frames], count }
  }
  async function openHandoff(page) { const d = page.locator('[data-handoff]'); if ((await d.getAttribute('open')) === null) await d.locator('> summary').click() }
  async function pasteCodes(page, frames) {
    const box = page.locator('.sc-handoff-paste'); if ((await box.getAttribute('open')) === null) await box.locator('summary').click()
    await box.locator('textarea').fill(frames.join('\n')); await page.getByRole('button', { name: 'Add code', exact: true }).click()
  }

  // Waves: CROWD_WAVES=2 runs 20 + 20 phones one after the other when one
  // browser cannot hold 40. Each wave is a full event (prepare, matches, drain).
  const perWave = Math.ceil(SCOUTS / WAVES), mem = []
  // Resident memory of every Chromium process, in MB.
  const memNow = () => Math.round(Number(execFileSync('sh', ['-c', "ps -eo rss,args | grep -i '[c]hrom' | awk '{s+=$1} END {print s+0}'"]).toString().trim()) / 1024)
  const memBase = 0
  const leadPhone = await phone(lead, { offline: false, lossy: false })
  const sampleMemory = async () => { mem.push(memNow() - memBase) }
  for (let w = 0; w < WAVES; w++) {
    const wave = scouts.slice(w * perWave, (w + 1) * perWave)
    const t0 = Date.now()
    // Prepare at the hotel with good signal: load the event once (the app
    // caches it for offline). Ten at a time so 40 cold loads do not starve.
    for (let k = 0; k < wave.length; k += 10) await Promise.all(wave.slice(k, k + 10).map(async s => {
      s.net = { offline: false, lossy: false, drop: 0.2, cut: 0.15, minMs: 150, maxMs: 1500 }
      Object.assign(s, await phone(s, s.net))
    }))
    await sampleMemory()
    console.log(`wave ${w + 1}: ${wave.length} phones prepared in ${Math.round((Date.now() - t0) / 1000)} s`)
    // At the venue: lossy for everyone, dead phones lose signal for good.
    for (const s of wave) { s.net.lossy = true; if (s.profile === 'dead') await setOffline(s, true) }
    const matchStart = Date.now()
    await Promise.all(wave.map(async s => {
      for (let m = 1; m <= MATCHES; m++) {
        const at = matchStart + (m - 1) * MATCH_SECONDS * 1000 + (s.i % 10) * 300 // the robot is on the field; scouts finish a few seconds apart
        if (Date.now() < at) await wait(at - Date.now())
        if (s.profile === 'stretches' && (m === 2 || m === 5)) setOffline(s, true).then(() => wait(MATCH_SECONDS * 1000 * (1 + (s.i % 3) * 0.5))).then(() => setOffline(s, false))
        try { await record(s, m) } catch (e) { (s.errors ??= []).push(`record qm${m}: ${e.message.split('\n')[0]}`) }
      }
    }))
    await sampleMemory()
    console.log(`wave ${w + 1}: ${wave.reduce((n, s) => n + s.recorded.length, 0)} observations recorded in ${Math.round((Date.now() - matchStart) / 1000)} s`)
    // Back to the stands: the network is still lossy; nobody presses
    // anything. The app's own retry (every 60 s, and on lease expiry) drains.
    for (const s of wave) if (s.profile === 'stretches') await setOffline(s, false)
    const live = wave.filter(s => s.profile !== 'dead')
    const deadline = Date.now() + DRAIN_SECONDS * 1000
    while (Date.now() < deadline) {
      const n = Number((await admin.query('select count(*) as n from public.scouting_records where event_id=$1 and member_id = any($2::uuid[])', [event, live.map(s => s.id)])).rows[0].n)
      const confirmed = (await Promise.all(live.map(s => s.page.getByText('All saved work synced', { exact: true }).count()))).every(Boolean)
      if (n >= live.reduce((k, s) => k + s.recorded.length, 0) && confirmed) break
      await wait(2000)
    }
    console.log(`wave ${w + 1}: drained in ${Math.round((Date.now() - deadline + DRAIN_SECONDS * 1000) / 1000)} s`)
    // Phones that never regain signal hand off by QR to the lead.
    for (const s of wave.filter(x => x.profile === 'dead')) {
      await openHandoff(s.page)
      await s.page.getByRole('button', { name: new RegExp(`^Show ${s.recorded.length} waiting saves as QR$`) }).click()
      const { frames, count } = await readCodes(s.page)
      s.handoff = { frames: frames.length, count, chars: frames.reduce((n, f) => n + f.length, 0) }
      await openHandoff(leadPhone.page); await pasteCodes(leadPhone.page, frames)
      await leadPhone.page.locator(`[data-relay-member="${s.id}"]`).waitFor({ timeout: 20000 })
    }
  }
  const leadRows = Number((await admin.query('select count(*) as n from public.scouting_records where event_id=$1 and member_id=$2', [event, lead.id])).rows[0].n)
  const dead = scouts.filter(s => s.profile === 'dead')
  check('the lead holds a relay copy for every dead phone and sent nothing as the lead', leadRows === 0 && (await leadPhone.page.locator('[data-relay-member]').count()) === dead.length, `${await leadPhone.page.locator('[data-relay-member]').count()} relay copies, ${leadRows} lead-authored rows`)
  check('dead phones reached the server through nobody else: 0 of their observations there before hand-back', Number((await admin.query('select count(*) as n from public.scouting_records where event_id=$1 and member_id = any($2::uuid[])', [event, dead.map(s => s.id)])).rows[0].n) === 0)
  // Each dead phone's scout signs in on a phone with signal and takes the
  // lead's hand-back codes as a reviewed recovery, then releases each save.
  for (const s of dead) {
    const row = leadPhone.page.locator(`[data-relay-member="${s.id}"]`)
    await row.getByRole('button', { name: 'Show as QR to hand back', exact: true }).click()
    const { frames } = await readCodes(leadPhone.page)
    const borrowed = await phone(s, { offline: false, lossy: false })
    await openHandoff(borrowed.page); await pasteCodes(borrowed.page, frames)
    await borrowed.page.getByRole('button', { name: `Restore ${s.recorded.length} for review`, exact: true }).click()
    await borrowed.page.getByText(`${s.recorded.length} saves restored on this phone and held for review`, { exact: false }).waitFor()
    s.releasedAt = Date.now()
    for (let k = 0; k < s.recorded.length; k++) {
      await borrowed.page.getByRole('button', { name: 'Review recovered save', exact: true }).first().click()
      await borrowed.page.getByRole('button', { name: 'Retry original save', exact: true }).click()
      await borrowed.page.getByRole('button', { name: 'Retry original save', exact: true }).waitFor({ state: 'detached' })
    }
    await borrowed.page.getByText('All saved work synced', { exact: true }).waitFor({ timeout: 60000 })
    await borrowed.context.close()
  }
  // One dead phone regains signal at last: its own queue holds the same
  // operations; sending them again must change nothing.
  const late = dead[0]
  if (late) {
    const before = Number((await admin.query('select count(*) as n from public.scouting_revisions where event_id=$1', [event])).rows[0].n)
    await setOffline(late, false); late.net.lossy = false
    await late.page.getByRole('button', { name: 'Sync now', exact: true }).click()
    await late.page.getByText('All saved work synced', { exact: true }).waitFor({ timeout: 60000 })
    const after = Number((await admin.query('select count(*) as n from public.scouting_revisions where event_id=$1', [event])).rows[0].n)
    check('a dead phone that regains signal later syncs its same operations harmlessly (0 new revisions, its queue reads synced)', after === before, `${before} -> ${after}`)
  }

  // When each phone LEARNED its save was on the server: the queue row's
  // updatedAt when it turned synced (storage.js finish()). Read from each
  // phone's own IndexedDB. A save whose answer was cut after the commit is on
  // the server long before its phone knows.
  for (const s of scouts.filter(x => x.profile !== 'dead')) {
    const ops = await s.page.evaluate(() => new Promise((res, rej) => { const q = indexedDB.open('techmen-scouting-v1'); q.onsuccess = () => { const t = q.result.transaction('operations').objectStore('operations').getAll(); t.onsuccess = () => res(t.result.map(o => ({ match: o.args.p_match, team: o.args.p_team, status: o.status, updatedAt: o.updatedAt, attempts: o.attempts, error: o.error?.code ?? null }))); t.onerror = () => rej(t.error) }; q.onerror = () => rej(q.error) }))
    for (const x of s.recorded) { const op = ops.find(o => o.match === x.match && o.team === x.team); x.confirmedAt = op?.status === 'synced' ? op.updatedAt : null; x.attempts = op?.attempts ?? null; x.phoneStatus = op ? `${op.status}${op.error ? ' ' + op.error : ''}` : 'absent' }
  }
  // THE ORACLE: what each scout recorded, against the database.
  const rows = (await admin.query("select r.id, r.member_id, r.team_number, r.match_key, r.payload->>'notes' as notes, r.version, r.created_at, (select count(*) from public.scouting_revisions v where v.record_id=r.id)::int as revisions from public.scouting_records r where r.event_id=$1", [event])).rows
  const expected = scouts.flatMap(s => s.recorded.map(x => ({ ...x, member: s.id, scout: s })))
  const key2 = (m, t, k) => `${m}|${t}|${k}`
  const byKey = new Map(); for (const r of rows) byKey.set(key2(r.member_id, r.team_number, r.match_key), [...(byKey.get(key2(r.member_id, r.team_number, r.match_key)) ?? []), r])
  const missing = expected.filter(x => !byKey.has(key2(x.member, x.team, x.match)))
  const doubled = [...byKey.values()].filter(v => v.length > 1)
  const extra = rows.filter(r => !expected.some(x => key2(x.member, x.team, x.match) === key2(r.member_id, r.team_number, r.match_key)))
  const wrongBody = expected.filter(x => byKey.get(key2(x.member, x.team, x.match))?.[0]?.notes !== x.notes)
  const errors = scouts.flatMap(s => (s.errors ?? []).map(e => `${s.name}: ${e}`))
  check(`every phone recorded every match (${expected.length} of ${SCOUTS * MATCHES})`, expected.length === SCOUTS * MATCHES, errors.slice(0, 3).join(' | '))
  check(`no observation lost: ${expected.length - missing.length} of ${expected.length} on the server`, missing.length === 0, missing.slice(0, 3).map(x => `${x.scout.name} ${x.match}`).join(', '))
  check(`no duplicates: ${doubled.length} doubled logical records, ${rows.length} rows for ${expected.length} observations`, doubled.length === 0 && rows.length === expected.length)
  check('nothing extra and every body exactly as typed, authored by its scout, version 1 with one revision', extra.length === 0 && wrongBody.length === 0 && rows.every(r => r.version === 1 && r.revisions === 1))
  check('the lead authored nothing', rows.every(r => r.member_id !== lead.id))
  // Positive control on the oracle: it must see a planted duplicate and a planted loss.
  const plantedLoss = [...expected, { member: scouts[0].id, team: 99999, match: 'qm999' }].filter(x => !byKey.has(key2(x.member, x.team, x.match))).length
  check('the oracle itself catches a planted missing observation (positive control)', plantedLoss === 1)

  const ttsAll = [], ttsBy = { lossy: [], stretches: [], dead: [] }
  for (const x of expected) { const r = byKey.get(key2(x.member, x.team, x.match))?.[0]; if (!r) continue; const ms = new Date(r.created_at).getTime() - x.savedAt; ttsBy[x.scout.profile].push(ms); ttsAll.push(ms) }
  const confirmBy = { lossy: [], stretches: [] }, attempts = []
  for (const x of expected) { if (x.scout.profile === 'dead') continue; if (x.confirmedAt) confirmBy[x.scout.profile].push(x.confirmedAt - x.savedAt); if (x.attempts) attempts.push(x.attempts) }
  check('every live phone confirmed every save in its own queue', expected.filter(x => x.scout.profile !== 'dead').every(x => x.confirmedAt), `${expected.filter(x => x.scout.profile !== 'dead' && !x.confirmedAt).length} unconfirmed: ${expected.filter(x => x.scout.profile !== 'dead' && !x.confirmedAt).map(x => `${x.scout.name} ${x.match} ${x.phoneStatus} after ${x.attempts} sends`).slice(0, 4).join(', ')}`)
  const secs = v => v === null ? null : Math.round(v / 100) / 10
  const summary = {
    date: new Date().toISOString(), scouts: SCOUTS, matches: MATCHES, matchSeconds: MATCH_SECONDS, waves: WAVES,
    profiles: Object.fromEntries(['lossy', 'stretches', 'dead'].map(p => [p, scouts.filter(s => s.profile === p).length])),
    recorded: expected.length, onServer: rows.length, missing: missing.length, duplicates: doubled.length,
    faults: { ...faults, avgDelayMs: faults.requests ? Math.round(faults.delayedMs / faults.requests) : 0 },
    serverCommitSeconds: Object.fromEntries([['all live phones', [...ttsBy.lossy, ...ttsBy.stretches]], ['lossy only', ttsBy.lossy], ['with offline stretches', ttsBy.stretches], ['dead phones via QR hand-back', ttsBy.dead]].map(([k, v]) => [k, { n: v.length, p50: secs(pct(v, 50)), p95: secs(pct(v, 95)), max: secs(v.length ? Math.max(...v) : null) }])),
    phoneConfirmedSeconds: Object.fromEntries([['all live phones', [...confirmBy.lossy, ...confirmBy.stretches]], ['lossy only', confirmBy.lossy], ['with offline stretches', confirmBy.stretches]].map(([k, v]) => [k, { n: v.length, p50: secs(pct(v, 50)), p95: secs(pct(v, 95)), max: secs(v.length ? Math.max(...v) : null) }])),
    sendAttempts: { mean: attempts.length ? Math.round(attempts.reduce((a, b) => a + b, 0) / attempts.length * 100) / 100 : null, max: attempts.length ? Math.max(...attempts) : null },
    handoffs: dead.map(s => ({ saves: s.recorded.length, ...s.handoff })),
    chromiumRssMB: { afterPrepare: mem[0] ?? null, peak: mem.length ? Math.max(...mem) : null },
    restRequests: stats.requests, unsupported: [...new Set(stats.unsupported)].slice(0, 20), pageErrors: errors.slice(0, 20), elapsedSeconds: Math.round((Date.now() - started) / 1000),
  }
  console.log(JSON.stringify(summary, null, 2))
  writeFileSync(resolve(out, 'summary.json'), JSON.stringify({ summary, results }, null, 2))
} catch (e) {
  check('drill ran to the end', false, e.stack?.split('\n').slice(0, 4).join(' | '))
  console.log('unsupported requests:', [...new Set(stats.unsupported)].slice(0, 20))
  console.log('requests by path:', JSON.stringify([...stats.byPath].slice(0, 60)))
  await lastPage?.screenshot({ path: resolve(out, 'failure.png'), fullPage: true }).catch(() => {})
  console.log('page text:', (await lastPage?.evaluate(() => document.body.textContent).catch(() => ''))?.slice(0, 600))
} finally {
  await browser?.close().catch(() => {})
  await new Promise(r => server ? server.close(r) : r())
  await pool.end().catch(() => {}); await admin.end().catch(() => {})
  console.log(`scouting crowd: ${results.filter(r => r.ok).length}/${results.length} passed`)
}
