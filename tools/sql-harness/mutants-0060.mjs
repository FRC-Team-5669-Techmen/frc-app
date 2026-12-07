#!/usr/bin/env node
/**
 * Mutation proof for 0060_match_strategy_rls_test.sql, run by
 * tools/sql-harness/run.mjs --node against its live server:
 *
 *   node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/mutants-0060.mjs
 *
 * Each mutant rewrites ONE clause of 0060 in the PERMISSIVE direction, re-pastes
 * the file, runs the test and requires the named check(s) to turn FAIL; then it
 * re-pastes the ORIGINAL text (read once into memory, never git checkout) and
 * confirms the test is green again before the next mutant.
 *
 * Prints one line per mutant and `mutants 0060: N/N caught`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIG = path.join(REPO, 'supabase', 'migrations', '0060_match_strategy.sql');
const TEST = path.join(REPO, 'supabase', 'migrations', '0060_match_strategy_rls_test.sql');
const PSQL = process.env.PSQL || 'psql';
const ORIGINAL = readFileSync(MIG, 'utf8');
const TMP = mkdtempSync(path.join(tmpdir(), 'mut0060-'));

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
  return { fails, rows, errored: r.status !== 0 || /ERROR:/.test(r.stderr || '') }
}

// [name, find, replace, checks that must FAIL]
const MUTANTS = [
  ["any scout saves a plan", "if not scouting_private.strategy_can_edit(p_event, p_match) then", "if not scouting_private.caller_access() then", [4]],
  ["a parent-only account reads plans", " if not scouting_private.caller_access() then raise exception using errcode='42501', message='Match strategy is available to approved student and staff accounts.'; end if;", "", [2]],
  ["an asked drive coach counts", "and rr.role = 'drive_coach' and rr.status = 'assigned'", "and rr.role = 'drive_coach'", [9]],
  ["a ranged coach plans every match", "if n is not null and n between (r->>0)::integer and (r->>1)::integer then return true; end if;", "return true;", [10, 11]],
  ["a coach of any event", "where s.event_id = p_event and rr.member_id = auth.uid()", "where rr.member_id = auth.uid()", [14]],
  ["no version guard", " if p_expected is null or p_expected <> cur then raise exception using errcode='PT409', message='Someone else changed this plan. Your copy is kept on this device: look at theirs, then save again.'; end if;", "", [7]],
  ["any plan key accepted", " if exists (select 1 from jsonb_object_keys(p) k where k not in ('roles', 'autos', 'note', 'strokes')) then return 'A plan has roles, autos, a note and strokes only.'; end if;", "", [16]],
  ["strokes not checked", "  for s in select value from jsonb_array_elements(p->'strokes') loop", "  for s in select value from jsonb_array_elements('[]'::jsonb) loop", [17]],
  ["no stroke cap", "jsonb_array_length(p->'strokes') > 80", "jsonb_array_length(p->'strokes') > 8000", [18]],
  ["any event kind", "where id = p_event and kind in ('competition', 'training')) then raise exception using errcode='22023', message='Choose a competition or training event.'; end if;\n if p_match", "where id = p_event) then raise exception using errcode='22023', message='Choose a competition or training event.'; end if;\n if p_match", [19]],
  ["a drive coach edits the plays", "if not scouting_private.can_manage(p_event) then raise exception using errcode='42501', message='Only scouting managers can change the plays.'", "if not scouting_private.strategy_can_edit(p_event, 'qm12') then raise exception using errcode='42501', message='Only scouting managers can change the plays.'", [21]],
  ["the plan table opened to clients", "revoke all on table public.match_strategy from public, anon, authenticated, service_role;", "grant select on table public.match_strategy to authenticated;\ndrop policy if exists ms_open on public.match_strategy;\ncreate policy ms_open on public.match_strategy for select to authenticated using (true);", [24]],
  ["anon may call the functions", "  to authenticated;\n\n-- The security watch", "  to authenticated, anon;\n\n-- The security watch", [26]],
]

const base = runTest()
if (process.env.SHOW) console.log(spawnSync(PSQL, ['-X', '-A', '-F', '\t', '-P', 'footer=off', '-f', TEST], { encoding: 'utf8' }).stdout)
if (base.errored || base.fails.size || base.rows === 0) {
  console.log(`baseline not green: ${base.rows} rows, fails ${[...base.fails].join(',') || 'none'}`)
  process.exit(1)
}
let caught = 0
for (const [name, find, replace, want] of MUTANTS) {
  if (!ORIGINAL.includes(find)) { console.log(`MISSING  ${name}: the find text is not in 0060`); continue }
  // A grant mutant needs the revoke to stay first, so the whole file is
  // re-pasted with the one change; anon loses the grant again on restore.
  paste(ORIGINAL.replace(find, () => replace)) // a function: a $' in the replacement must stay literal
  const r = runTest()
  // A test that stops with an error under a mutant has not passed it: count it caught, and say so.
  const hit = want.every((n) => r.fails.has(n)) || (r.errored && r.rows < base.rows)
  if (hit) caught += 1
  console.log(`${hit ? 'CAUGHT ' : 'MISSED '} ${name}: failed ${[...r.fails].sort((a, b) => a - b).join(',') || 'none'} (want ${want.join(',')})`)
  paste(ORIGINAL)
  const back = runTest()
  if (back.fails.size || back.errored) { console.log(`restore not green after "${name}"`); process.exit(1) }
}
console.log(`mutants 0060: ${caught}/${MUTANTS.length} caught`)
process.exit(caught === MUTANTS.length ? 0 : 1)
