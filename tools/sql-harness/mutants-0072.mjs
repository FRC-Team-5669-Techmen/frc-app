#!/usr/bin/env node
/**
 * Mutation proof for 0072_standing_hold_once_rls_test.sql:
 *   node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/mutants-0072.mjs
 * Each mutant rewrites one clause of 0072, re-pastes it and requires the named
 * check to FAIL; the original text (held in memory) goes back at the end.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'supabase', 'migrations')
const ORIGINAL = readFileSync(path.join(DIR, '0072_standing_hold_once.sql'), 'utf8')
const TEST = path.join(DIR, '0072_standing_hold_once_rls_test.sql')
const PSQL = process.env.PSQL || 'psql'
const TMP = path.join(mkdtempSync(path.join(tmpdir(), 'mut0072-')), 'm.sql')
const paste = (text) => { writeFileSync(TMP, text); execFileSync(PSQL, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', TMP], { stdio: 'pipe' }) }
const fails = () => {
  const r = spawnSync(PSQL, ['-X', '-A', '-F', '\t', '-P', 'footer=off', '-f', TEST], { encoding: 'utf8' })
  const rows = r.stdout.split('\n').map((l) => l.split('\t')).filter((c) => /^(PASS|FAIL)$/.test(c[2]) && c[1] !== 'summary')
  if (rows.length !== 10) throw new Error(`expected 10 checks, got ${rows.length}: ${r.stderr}`)
  return rows.filter((c) => c[2] === 'FAIL').map((c) => Number(c[0]))
}
const CHANGED = "if h.id is null or (h.v_new, h.v_judged, h.limit_pct) is distinct from (v_new, v_judged, s.hold_over_pct) then"
const MUTANTS = [
  ['emails every day again', CHANGED, 'if true then', 2],
  ['never emails', CHANGED, 'if false then', 1],
  ['ignores a change', CHANGED, 'if h.id is null then', 3],
  ['does not remember the change', 'on conflict (id) do update set v_new = excluded.v_new, v_judged = excluded.v_judged,\n        limit_pct = excluded.limit_pct, emailed_at = now();', 'on conflict (id) do nothing;', 4],
  ['no longer holds', 'if v_limit is not null and v_new > v_limit then', 'if false then', 1],
  ['the held flag is lost', "perform set_config('techmen.standing_held', 'true', true);", 'null;', 5],
  ['never forgets a hold', 'delete from public._standing_hold_state where id;', 'perform 1 from public._standing_hold_state where id;', 7],
  ['clears silently', "perform public._notify_admins('standing_hold', 'Standing check running again',", "perform concat('Standing check running again',", 6],
  ['the memory is open', 'revoke all on public._standing_hold_state from public, anon, authenticated;', 'grant select on public._standing_hold_state to anon, authenticated;', 9],
]
if (fails().length) throw new Error('the test is not green before any mutant')
let caught = 0, run = 0
for (const [name, find, put, check] of MUTANTS) {
  if (!ORIGINAL.includes(find)) throw new Error(`anchor missing: ${name}`)
  run += 1
  paste(ORIGINAL.replace(find, put))
  const f = fails()
  const ok = f.includes(check)
  caught += ok
  console.log(`${ok ? 'caught' : 'MISSED'}  ${name}: check ${check}, failed ${f.join(', ') || 'none'}`)
  paste(ORIGINAL)
}
const clean = fails().length === 0
console.log(`mutants 0072: ${caught}/${run} caught, restored ${clean ? 'green' : 'RED'}`)
process.exit(caught === run && clean ? 0 : 1)
