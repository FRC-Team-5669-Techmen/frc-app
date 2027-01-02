// node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/season-full.mjs
// Use the local server's LA day for now()-based RPCs. No migration, clock or role changes persist.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'
import { season, shift } from '../e2e/season-data.mjs'
import registry from '../../api/_lib/connector/registry.generated.js'
import { IDS } from '../../src/dev/fixture/personas.js'

if (!/^\/tmp\/frc-sqlh-[\w-]+$/.test(process.env.PGHOST) || process.env.PGDATABASE !== 'frc') throw Error('Requires disposable SQL harness')
const c = new pg.Client()
await c.connect()
const q = async (s, params) => (await c.query(s, params)).rows
const one = async (...args) => Object.values((await q(...args))[0])[0]
try {
  await q('begin')
  const end = await one('select public._la_today()::text')
  const { db, members, days, expected } = season(end)
  const first = shift(days[0], -10)
  await q("insert into auth.users(id,email,created_at) select u,u||'@example.invalid',$2 from unnest($1::uuid[]) u on conflict(id) do update set created_at=excluded.created_at", [db.profiles.map(p => p.id), first])
  await q('update standing_settings set starts_on=$1,build_season_start=$2,build_season_end=$3', [first, days[59], end])
  for (const [table, rows] of Object.entries(db)) {
    const cols = Object.keys(rows[0]).join(',')
    const conflict = table === 'profiles' ? 'on conflict(id) do update set approved=true, status=excluded.status' :
      ['member_roles', 'guardian_links'].includes(table) ? 'on conflict do nothing' : ''
    await q(`insert into public.${table}(${cols}) select ${cols} from json_populate_recordset(null::public.${table},$1) ${conflict}`, [JSON.stringify(rows)])
    console.log(table, rows.length)
  }
  await q('analyze')
  const event = db.events.at(-1).id
  const hub = await one('select id from hub_events limit 1')
  await q("insert into hub_days(event_id,day_date,venue_closes_at) values ($1,current_date+1,now()+interval '1 day') on conflict do nothing", [hub])
  for (const uid of members) {
    const counts = (await q('select * from _member_meetings($1,$2,$3)', [uid, days[0], end]))[0]
    assert.deepEqual(counts, { total: 120, counted: 114, attended: 114, lates: 0, misses: 0 })
  }
  const token = await one('select parent_token from member_applications limit 1')
  const member = members[0]
  const record = await one("insert into standing_records(member_id, kind,reason,opened_on,status) values($1,'hours','Fixture',$2,'dismissed') returning id", [member, days[30]])
  const params = { p_member: member, p_event: event, p_from: shift(end, -7), p_to: end, p_since: days[0], p_ids: [], p_role: 'scout',
    p_capability: 'signout.approve', p_record: record, p_version: 1, p_token: token, p_action: 'summary', p_days: 14,
    p_task: db.tasks[0].id, p_battery: db.batteries[0].id, p_entries: db.logged_hours.filter(l => l.status === 'pending').map(l => l.id),
    p_note: 'Fixture measurement', p_reason: 'Fixture measurement', p_type: 'in', p_category: 'build', p_hours: 1,
    p_day: end, p_date: end, p_week: days[0], p_source: 'nfc', p_location: 'shop', p_cleanup: true, p_body: 'Fixture note' }
  const overrides = { hub_staff_call: { p_action: 'invite_preview', p_args: { event_id: hub } },
    hub_join_info: { p_event: hub }, hub_member_board: { p_event: hub }, trip_join_contact: { p_event: hub },
    staff_parent_service: { p_event: hub }, family_call: { p_args: {} } }
  const names = new Set(['team_attendance_summary'])
  // Include names passed indirectly (job transitions, role board, accounts).
  for (const f of Object.values(registry.functions)) {
    if (f.called_from?.some(path => path.startsWith('src/'))) names.add(f.name)
  }
  for (const path of readdirSync('src', { recursive: true })) {
    if (path.startsWith('dev/') || !/\.jsx?$/.test(path)) continue
    const source = readFileSync('src/' + path, 'utf8')
    for (const m of source.matchAll(/(?:\.rpc\(|staffRpc\(|(?:\brpc|writeVia)\(\s*\w+\s*,)\s*['"]([\w]+)['"]/g)) names.add(m[1])
  }
  const funcs = await q(`select proname, proargnames[1:pronargs] as args, pronargs-pronargdefaults as required,
    array(select t::regtype::text from unnest(proargtypes) t) types from pg_proc
    where pronamespace='public'::regnamespace and proname=any($1) order by proname`, [[...names]])
  const asAdmin = async () => {
    await q("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)", [IDS.admin, JSON.stringify({ sub: IDS.admin, role: 'authenticated' })])
    await q('set local role authenticated')
  }
  await asAdmin()
  await q("set local statement_timeout='30s'")
  const timings = [], bad = []
  for (const { proname: name, args, required, types } of funcs) {
    const vals = types.map((type, i) => overrides[name]?.[args[i]] ?? params[args[i]] ?? null)
    while (vals.length > required && vals.at(-1) === null) vals.pop()
    const sql = `select * from public.${name}(${vals.map((v, i) => '$' + (i + 1) + '::' + types[i]).join(',')})`
    const samples = []
    let outcome = 'ok'
    for (let round = 0; round < 3; round++) {
      await q('savepoint probe')
      const start = performance.now()
      try { await q(sql, vals) } catch (e) { outcome = e.code; bad.push(name) }
      samples.push(performance.now() - start)
      await q('rollback to probe')
      if (outcome !== 'ok') break
    }
    samples.sort((a,b) => a-b)
    const ms = +samples[Math.floor(samples.length / 2)].toFixed(2)
    timings.push({ name, ms, outcome })
    console.log('RPC', name, ms, outcome)
  }
  console.log('Timings', end, timings.length, 'including', bad.length, 'refusals or invalid arguments. Missing:', [...names].filter(n => !funcs.some(f => f.proname === n)))
  const board = await q('select * from staff_standing_overview()')
  const totals = await q('select * from team_attendance_summary($1)', [days[0]])
  for (const [i, uid] of members.entries()) {
    const x = expected[i], b = board.find(r => r.member_id === uid), t = totals.find(r => r.member_id === uid)
    const mine = await one('select member_standing($1)', [uid])
    const extra = await one('select member_extras($1)', [uid])
    const vol = extra.letter.find(l => l.key === 'volunteer')
    assert.deepEqual([+t.hours_total, +t.hours_since, +t.logged_hours_verified, t.check_ins], [x.signed, x.signed, x.manual, x.checks], 'attendance ' + i)
    assert.deepEqual([+b.week_hours, +mine.week.hours, b.month_counted, b.month_attended, b.month_lates],
      [x.standing, x.standing, x.counted, x.counted, 0], 'standing ' + i)
    assert.deepEqual([parseFloat(vol.detail), vol.met], [x.varsity, x.varsity >= 10], 'letter ' + i)
  }
  console.log('60 attendance, standing and letter comparisons passed')
} finally {
  await q('rollback')
  await c.end()
}
