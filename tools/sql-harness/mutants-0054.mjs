#!/usr/bin/env node
/**
 * Mutation proof for 0054_security_watch_rls_test.sql, run by
 * tools/sql-harness/run.mjs --node against its live server:
 *
 *   node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/mutants-0054.mjs
 *
 * Each mutant rewrites ONE clause of 0054 in the PERMISSIVE direction (the
 * log, the ring, a helper or a hidden body opened to browser roles, the staff
 * checks dropped, the refusal swallowed, a logging fault let through, a single
 * refusal alerting), unwraps every watched function (so a changed wrapper
 * template takes effect), re-pastes the rewritten file, runs the test and
 * requires the named check(s) to turn FAIL. Then it unwraps and re-pastes the
 * ORIGINAL text, read once at start into memory (never restored from the
 * repository), and confirms the test is green again before the next mutant.
 * Same shape as mutants-0040.mjs.
 *
 * Prints one line per mutant and `mutants 0054: N/N caught`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIG = path.join(REPO, 'supabase', 'migrations', '0054_security_watch.sql');
const TEST = path.join(REPO, 'supabase', 'migrations', '0054_security_watch_rls_test.sql');
const PSQL = process.env.PSQL || 'psql';
const ORIGINAL = readFileSync(MIG, 'utf8');
const TMP = mkdtempSync(path.join(tmpdir(), 'mut0054-'));

function paste(text) {
  const f = path.join(TMP, 'm.sql');
  // Unwrap first: the migration never re-wraps a watched function, so a
  // changed wrapper template only takes effect on a clean catalog.
  writeFileSync(f, 'select public.security_watch_unwrap_all();\n' + text);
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
  ['the log is readable by any signed-in member',
    'revoke all on sequence public.security_attempts_id_seq',
    'grant select on table public.security_attempts to authenticated;\nrevoke all on sequence public.security_attempts_id_seq', [1]],
  ['the ring head is usable by any signed-in member',
    "  for k in 0..63 loop\n",
    "  execute 'grant usage, select, update on sequence public.security_watch_head to authenticated';\n  for k in 0..63 loop\n", [3]],
  ['the note helper is executable by any signed-in member',
    'revoke all on function public._security_watch_note(int, int, uuid) from public, anon, authenticated, service_role;',
    'revoke all on function public._security_watch_note(int, int, uuid) from public, anon, authenticated, service_role;\ngrant execute on function public._security_watch_note(int, int, uuid) to authenticated;', [4]],
  ['a hidden body stays open to signed-in members',
    "from public, anon, authenticated, service_role', v_inner, v_ident);",
    "from public, anon, service_role', v_inner, v_ident);", [6]],
  ['the summary has no staff check',
    "  if not public.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;\n  v_since :=",
    '  v_since :=', [13]],
  ['the harvest has no staff check',
    "  if not public.is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;\n  return public._security_watch_harvest();",
    '  return public._security_watch_harvest();', [23]],
  ['the wrapper swallows the refusal (the caller no longer gets it as it was)',
    '      perform public._security_watch_note(%4$s, %5$s, %6$s);\n    end if;\n    raise;',
    '      perform public._security_watch_note(%4$s, %5$s, %6$s);\n    end if;\n    null;', [8]],
  ['a logging fault reaches the caller',
    '  exception when others then\n    null;  -- a read-only',
    '  exception when division_by_zero then\n    null;  -- a read-only', [15]],
  ['a single refusal alerts',
    'group by 1 having count(*) >= 5', 'group by 1 having count(*) >= 1', [17]],
  ['any signed-in member may record connector misuse',
    'grant execute on function public.security_watch_record(text, uuid, text) to service_role;',
    'grant execute on function public.security_watch_record(text, uuid, text) to service_role, authenticated;', [21]],
];

const base = runTest();
if (base.errored || base.fails.size || base.rows === 0) {
  console.log(`baseline not green: ${base.rows} rows, fails ${[...base.fails].join(',') || 'none'}`);
  process.exit(1);
}
let caught = 0;
for (const [name, find, replace, want] of MUTANTS) {
  if (!ORIGINAL.includes(find)) { console.log(`MISSING  ${name}: the find text is not in 0054`); continue; }
  paste(ORIGINAL.replace(find, () => replace));
  const r = runTest();
  const hit = want.every((n) => r.fails.has(n));
  if (hit) caught += 1;
  console.log(`${hit ? 'CAUGHT ' : 'MISSED '} ${name}: failed ${[...r.fails].sort((a, b) => a - b).join(',') || 'none'} (want ${want.join(',')})`);
  paste(ORIGINAL);
  const back = runTest();
  if (back.fails.size || back.errored) { console.log(`restore not green after "${name}"`); process.exit(1); }
}
console.log(`mutants 0054: ${caught}/${MUTANTS.length} caught`);
process.exit(caught === MUTANTS.length ? 0 : 1);
