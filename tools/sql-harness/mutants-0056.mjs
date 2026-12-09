#!/usr/bin/env node
/**
 * Mutation proof for 0056_robot_match_auto_import_rls_test.sql, run by
 * tools/sql-harness/run.mjs --node against its live server:
 *
 *   node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/mutants-0056.mjs
 *
 * Each mutant rewrites ONE clause of 0056 in the PERMISSIVE direction (the
 * service-only grants, the claims put back, the on/off switch, the writer
 * check, the read policy, an anon read, the failed-only overwrite, the
 * once-a-minute check, an auto run with no result, the open helper),
 * re-pastes the rewritten file, runs the test and
 * requires the named check(s) to turn FAIL. Then it re-pastes the ORIGINAL
 * text, read once at start into memory (never restored from the repository),
 * and confirms the test is green again before the next mutant. Same shape as
 * mutants-0040.mjs.
 *
 * Prints one line per mutant and `mutants 0056: N/N caught`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIG = path.join(REPO, 'supabase', 'migrations', '0056_robot_match_auto_import.sql');
const TEST = path.join(REPO, 'supabase', 'migrations', '0056_robot_match_auto_import_rls_test.sql');
const PSQL = process.env.PSQL || 'psql';
const ORIGINAL = readFileSync(MIG, 'utf8');
const TMP = mkdtempSync(path.join(tmpdir(), 'mut0056-'));

function paste(text) {
  const f = path.join(TMP, 'm.sql');
  writeFileSync(f, text);
  execFileSync(PSQL, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', f], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function runTest() {
  const r = spawnSync(PSQL, ['-X', '-A', '-F', '\t', '-P', 'footer=off', '-f', TEST], { encoding: 'utf8' });
  const fails = new Set();
  let rows = 0;
  for (const line of (r.stdout || '').split('\n')) {
    const c = line.split('\t');
    if (c.length >= 4 && /^(PASS|FAIL|SKIP)$/.test(c[2]) && c[1] !== 'summary') {
      rows += 1;
      if (c[2] === 'FAIL') fails.add(Number(c[0]));
    }
  }
  return { fails, rows, errored: r.status !== 0 };
}

// [name, find, replace, checks that must FAIL]
const MUTANTS = [
  ['the automatic import is open to signed-in members',
    'grant execute on function public.robot_match_auto_import(text, jsonb, jsonb, jsonb) to service_role;',
    'grant execute on function public.robot_match_auto_import(text, jsonb, jsonb, jsonb) to service_role, authenticated;', [2]],
  ['the request keeps acting as the mentor after the call',
    '    perform public._rm_sync_restore(v_old);\n  end if;', '  end if;', [7]],
  ['the off switch is ignored',
    "if not exists (select 1 from public.robot_match_sync where enabled) then return jsonb_build_object('status', 'paused'); end if;\n  v_actor := public._rm_sync_actor();\n  if v_actor is null then\n",
    "v_actor := public._rm_sync_actor();\n  if v_actor is null then\n", [13]],
  ['anyone signed in may turn it off',
    "if not public._robot_match_writer() then raise exception 'Only staff or a drive-team lead can change the automatic import.'",
    "if false then raise exception 'Only staff or a drive-team lead can change the automatic import.'", [12]],
  ['every signed-in account reads the per-file outcomes',
    'for select to authenticated using ((select public._driver_member_ok()));\n\ncreate schema',
    'for select to authenticated using (true);\n\ncreate schema', [15]],
  ['anon may read the sync state',
    'grant select on public.robot_match_sync, public.robot_match_sync_files to authenticated;',
    'grant select on public.robot_match_sync, public.robot_match_sync_files to authenticated, anon;', [16]],
  ['a signed-in member may record a run',
    'grant execute on function public.robot_match_sync_finish(text, jsonb, jsonb) to service_role;',
    'grant execute on function public.robot_match_sync_finish(text, jsonb, jsonb) to service_role, authenticated;', [18]],
  ['a failure report overwrites a file that imported',
    "\n      where public.robot_match_sync_files.status = 'failed';", ';', [19]],
  ['check now has no once-a-minute limit',
    "if s.requested_at is not null and s.requested_at > now() - interval '60 seconds' then return jsonb_build_object('status', 'too_soon'); end if;", '', [23]],
  ['an auto run is logged as a success when the file says nothing',
    "if v_result not in ('success', 'partial', 'fail') then return new; end if;",
    "if v_result not in ('success', 'partial', 'fail') then v_result := 'success'; end if;", [10]],
  ['the act-as-staff helper is open to signed-in members',
    'revoke all on function public._rm_sync_become(uuid) from public, anon, authenticated, service_role;',
    'revoke all on function public._rm_sync_become(uuid) from public, anon, authenticated, service_role;\ngrant execute on function public._rm_sync_become(uuid) to authenticated;', [25]],
  ['the trigger function is left callable by the service role',
    'revoke all on function public._rm_auto_run() from public, anon, authenticated, service_role;',
    'revoke all on function public._rm_auto_run() from public, anon, authenticated;\ngrant execute on function public._rm_auto_run() to service_role;', [25]],
];

const base = runTest();
if (base.errored || base.fails.size || base.rows === 0) {
  console.log(`baseline not green: ${base.rows} rows, fails ${[...base.fails].join(',') || 'none'}`);
  process.exit(1);
}
let caught = 0;
for (const [name, find, replace, want] of MUTANTS) {
  if (!ORIGINAL.includes(find)) { console.log(`MISSING  ${name}: the find text is not in 0056`); continue; }
  paste(ORIGINAL.replace(find, () => replace));
  const r = runTest();
  const hit = want.every((n) => r.fails.has(n));
  if (hit) caught += 1;
  console.log(`${hit ? 'CAUGHT ' : 'MISSED '} ${name}: failed ${[...r.fails].sort((a, b) => a - b).join(',') || 'none'} (want ${want.join(',')})`);
  paste(ORIGINAL);
  const back = runTest();
  if (back.fails.size || back.errored) { console.log(`restore not green after "${name}"`); process.exit(1); }
}
console.log(`mutants 0056: ${caught}/${MUTANTS.length} caught`);
process.exit(caught === MUTANTS.length ? 0 : 1);
