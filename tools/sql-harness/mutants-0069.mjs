#!/usr/bin/env node
// Permissive mutants for 0069. Each widens one guard through run.mjs --mutate
// (in memory, no file is rewritten) and must turn its NAMED check red.
//   node tools/sql-harness/mutants-0069.mjs
import { spawnSync } from 'node:child_process'
const TEST = 'supabase/migrations/0069_fll_hours_paths_rls_test.sql'
const mutants = [
  ['anyone signed in switches', "if v_uid is null or not exists (select 1 from public.profiles where id=v_uid and approved) then", 'if v_uid is null then', 8],
  ['anon may call the switch', 'grant execute on function public.switch_to_fll(text,boolean,text) to authenticated;', 'grant execute on function public.switch_to_fll(text,boolean,text) to authenticated, anon;', 9],
  ['any direct OUT is a switch', "if current_setting('app.signout_switch', true) = 'on' then return new; end if;", 'return new;', 6],
  ['the switch flag stays on', "perform set_config('app.signout_switch','off',true);", '', 7],
  ['a note is optional', 'if new.note is null or length(btrim(new.note)) not between 3 and 1000 then', 'if false then', 1],
  ['a forgotten session is worked until now', "and now() - v_last.event_time > interval '12 hours' then\n    perform", 'and false then\n    perform', 10],
  ['unreviewed volunteer hours count', "r.checkout_id = ev.nid and r.status in ('pending', 'voided')", "r.checkout_id = ev.nid and r.status in ('voided')", 11],
  ['voided volunteer hours count', "r.checkout_id = ev.nid and r.status in ('pending', 'voided')", "r.checkout_id = ev.nid and r.status in ('pending')", 12],
  ['breaks count against FLL mentors', "c_find || ' and public._fll_weeks_held(wk)'", "c_find || ' and coalesce(public._fll_weeks_held(wk), true) is not null'", 15],
]
function fails(args) {
  const r = spawnSync('node', ['tools/sql-harness/run.mjs', '--port', '54369', '--tests', TEST, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 })
  const out = `${r.stdout}\n${r.stderr}`
  const m = out.match(/0069_fll_hours_paths_rls_test\.sql: (\d+) PASS, (\d+) FAIL/)
  // The summary row counts as a second FAIL line, so only the check rows are read.
  if (!m || !/sql harness: \d+\/20 checks/.test(out)) throw new Error(`Invalid run:\n${out.slice(-1500)}`)
  return out.split('\n').filter((l) => /^FAIL .*#\d+ /.test(l) && !/#999 /.test(l))
}
if (fails([]).length) throw new Error('Baseline is not green')
let caught = 0
for (const [name, find, replace, check] of mutants) {
  const red = fails(['--mutate', `69:${find}=>${replace}`])
  const hit = red.some((l) => l.includes(`#${check} `))
  console.log(`${hit ? 'CAUGHT' : 'MISSED'} ${name} (need ${check}): ${red.map((l) => l.trim().slice(0, 90)).join(' | ')}`)
  if (hit) caught += 1
}
console.log(`mutants 0069: ${caught}/${mutants.length} caught`)
process.exitCode = caught === mutants.length ? 0 : 1
