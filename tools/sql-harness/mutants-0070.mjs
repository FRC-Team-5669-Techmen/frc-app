#!/usr/bin/env node
// Permissive mutants for 0070. Each widens one guard through run.mjs --mutate
// (in memory, no file is rewritten) and must turn its NAMED check red.
//   node tools/sql-harness/mutants-0070.mjs
import { spawnSync } from 'node:child_process'
const TEST = 'supabase/migrations/0070_checkin_network_rls_test.sql'
const mutants = [
  ['anyone names the network', "if not public._ops_mentor() then raise exception 'Only mentors can set the school network' using errcode = '42501'; end if;\n  if v is null", 'if v is null', 2],
  ['anyone reads the report', "if not public._ops_mentor() then raise exception 'Only mentors can see this'", "if false then raise exception 'Only mentors can see this'", 16],
  ['a lead reads the report', "if not public._ops_mentor() then raise exception 'Only mentors can see this'", "if not public.is_staff() then raise exception 'Only mentors can see this'", 16],
  ['anyone removes a network', "if not public._ops_mentor() then raise exception 'Only mentors can set the school network' using errcode = '42501'; end if;\n  delete", 'delete', 18],
  ['the first forwarded address is trusted', "'^.*,', '')", "',.*$', '')", 9],
  ['a private address is accepted', 'if a is null or a << any', 'if a is null or false and a << any', 4],
  ['everyone reads as school', "then 'school'\n              else 'other' end", "then 'school'\n              else 'school' end", 7],
  ['an error stops the scan', 'exception when others then return null;', "exception when others then raise;", 10],
  ['staff-written rows are noted', "new.user_id = auth.uid() and", '', 13],
  ['the tables are open', 'revoke all on public.school_networks, public.checkin_signals from public, anon, authenticated;', 'alter table public.checkin_signals disable row level security;', 17],
  ['marks are kept for ever', "interval '45 days';", "interval '450 days';", 20],
]
function fails(args) {
  const r = spawnSync('node', ['tools/sql-harness/run.mjs', '--port', '54370', '--tests', TEST, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 })
  const out = `${r.stdout}\n${r.stderr}`
  const m = out.match(/0070_checkin_network_rls_test\.sql: (\d+) PASS, (\d+) FAIL/)
  // The summary row counts as a second FAIL line, so only the check rows are read.
  if (!m || !/sql harness: \d+\/21 checks/.test(out)) throw new Error(`Invalid run:\n${out.slice(-1500)}`)
  return out.split('\n').filter((l) => /^FAIL .*#\d+ /.test(l) && !/#999 /.test(l))
}
if (fails([]).length) throw new Error('Baseline is not green')
let caught = 0
for (const [name, find, replace, check] of mutants) {
  const red = fails(['--mutate', `70:${find}=>${replace}`])
  const hit = red.some((l) => l.includes(`#${check} `))
  console.log(`${hit ? 'CAUGHT' : 'MISSED'} ${name} (need ${check}): ${red.map((l) => l.trim().slice(0, 90)).join(' | ')}`)
  if (hit) caught += 1
}
console.log(`mutants 0070: ${caught}/${mutants.length} caught`)
process.exitCode = caught === mutants.length ? 0 : 1
