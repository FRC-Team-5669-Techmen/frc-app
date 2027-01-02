#!/usr/bin/env node
// Permissive mutants for 0071. Each widens one rule through run.mjs --mutate
// (in memory, no file is rewritten) and must turn its NAMED check red.
// Four at a time, each on its own port.
//   node tools/sql-harness/mutants-0071.mjs
import { spawn } from 'node:child_process'
const TEST = 'supabase/migrations/0071_hours_true_rls_test.sql'
const CHECKS = 32
const mutants = [
  ['the 13 hour reading window is back', "event_time >= p_from - interval '1 day'\n    window", "event_time >= p_from - interval '1 day' and event_time < p_to + interval '13 hours'\n    window", 1],
  ['staff may double tap in', "if not coalesce(new.manual_entry,false) and v_last.type='in' then", "if not public.is_staff() and v_last.type='in' then", 5],
  ['staff may sign out twice', "if v_last.type is distinct from 'in' then\n      raise exception 'You are not signed in' using errcode='P0002';", "if false then\n      raise exception 'You are not signed in' using errcode='P0002';", 10],
  ['a request from an ended session is reused', "and status = 'pending' and in_event_id is distinct from v_last.id;", "and status = 'pending' and false;", 14],
  ['anyone pulses', "if not public.is_staff() then raise exception 'Permission denied: staff role required' using errcode='42501'; end if;\n  if p_member is null", 'if p_member is null', 18],
  ['anon may call the pulse', 'revoke all on function public.staff_pulse(uuid,text,uuid) from public, anon;', 'grant execute on function public.staff_pulse(uuid,text,uuid) to anon;', 19],
  ['the pulse ignores what the screen read', 'if v_last.id is distinct from p_expect then', 'if false then', 23],
  ['the pulse signs in twice', "if coalesce(v_open,false) then raise exception 'Already signed in.'", "if false then raise exception 'Already signed in.'", 22],
  ['the pulse skips a waiting note', "if exists (select 1 from public.signout_requests where in_event_id = v_last.id and status = 'pending') then", 'if false then', 24],
  ['the pulse signs out someone who is out', "if not coalesce(v_open,false) then raise exception 'Not signed in.'", "if false then raise exception 'Not signed in.'", 26],
  ['the pulse leaves a forgotten session open', "if v_last.type = 'in' then perform public._close_stale_session(v_last.id); end if;", '', 27],
  ['the merge check is off', "if v_unknown is not null then\n    raise exception 'These two accounts", "if false then\n    raise exception 'These two accounts", 28],
  ['the overlap rule sees nothing', 'and o.event_time > s.event_time and o.event_time < s.ntime))', 'and false))', 29],
]
function run(port, args) {
  return new Promise((resolve, reject) => {
    const p = spawn('node', ['tools/sql-harness/run.mjs', '--port', String(port), '--tests', TEST, ...args])
    let out = ''
    p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { out += d })
    p.on('close', () => {
      if (!new RegExp(`sql harness: \\d+/${CHECKS} checks`).test(out)) return reject(new Error(`Invalid run:\n${out.slice(-1500)}`))
      // The summary row counts as a second FAIL line, so only the check rows are read.
      resolve(out.split('\n').filter((l) => /^FAIL .*#\d+ /.test(l) && !/#999 /.test(l)))
    })
  })
}
if ((await run(54380, [])).length) throw new Error('Baseline is not green')
let caught = 0
const queue = mutants.map((m, i) => [m, i])
await Promise.all([0, 1, 2, 3].map(async (lane) => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const [[name, find, replace, check], i] = job
    const red = await run(54381 + lane, ['--mutate', `71:${find}=>${replace}`])
    const hit = red.some((l) => l.includes(`#${check} `))
    console.log(`${hit ? 'CAUGHT' : 'MISSED'} ${i + 1} ${name} (need ${check}): ${red.map((l) => l.trim().slice(0, 90)).join(' | ')}`)
    if (hit) caught += 1
  }
}))
console.log(`mutants 0071: ${caught}/${mutants.length} caught`)
process.exitCode = caught === mutants.length ? 0 : 1
