#!/usr/bin/env node
/**
 * Mutation proof for 0053_scout_shift_pings_rls_test.sql, run by
 * tools/sql-harness/run.mjs --node against its live server:
 *
 *   node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/mutants-0053.mjs
 *
 * Each mutant rewrites ONE clause of 0053 in the PERMISSIVE direction (who
 * reads and sets ping settings, the forward-only and 3-match field rules, the
 * event window, pings off ignored, cancelled assignments counted, the dedupe,
 * the start and end windows, the shift gap, the webhook key and direction,
 * the service-role-only run, the table and anon grants), re-pastes the file,
 * runs the test and requires the named check(s) to turn FAIL. Then it
 * re-pastes the ORIGINAL text, read once at start (never git checkout), and
 * confirms the test is green again.
 *
 * Prints one line per mutant and `mutants 0053: N/N caught`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIG = path.join(REPO, 'supabase', 'migrations', '0053_scout_shift_pings.sql');
const TEST = path.join(REPO, 'supabase', 'migrations', '0053_scout_shift_pings_rls_test.sql');
const PSQL = process.env.PSQL || 'psql';
const ORIGINAL = readFileSync(MIG, 'utf8');
const TMP = mkdtempSync(path.join(tmpdir(), 'mut0053-'));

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
  return { fails, rows, errored: r.status !== 0 }
}

// [name, find, replace, checks that must FAIL]
const MUTANTS = [
  ['any scout changes ping settings', " if not scouting_private.can_manage(p_event) then raise exception using errcode='42501',message='Only scouting managers can change shift pings.'; end if;", "", [3]],
  ['a parent reads ping settings', " if not scouting_private.caller_access() then raise exception using errcode='42501',message='Scouting is available to approved student and staff accounts.'; end if;\n select * into r from public.scouting_now where event_id = p_event;\n if not found then return jsonb_build_object", " select * into r from public.scouting_now where event_id = p_event;\n if not found then return jsonb_build_object", [2]],
  ['a student jumps the field far ahead', "p_match > v_cur + 3", "false", [7]],
  ['a manager cannot undo a bad report', " if p_match > coalesce(r.field_match, 0) or v_manager then", " if p_match > coalesce(r.field_match, 0) then", [25]],
  ['a report moves the field backwards', " if p_match > coalesce(r.field_match, 0) or v_manager then", " if true then", [6]],
  ['a report outside the event window', "\n                and now() between starts_at - interval '1 day' and coalesce(ends_at, starts_at) + interval '1 day') then", ") then", [8]],
  ['pings off ignored', "where n0.pings_on and", "where true and", [17]],
  ['a cancelled assignment counted', " and coalesce(r.payload->>'status','') <> 'cancelled'", "", [16]],
  ['the one-ping dedupe dropped', "   continue when not found;", "", [11]],
  ['a stale end ping sent', "ev.cur between sh.en + 1 and sh.en + 2", "ev.cur > sh.en", [13, 14]],
  ['every gap merged into one shift', "<= ev.lead + 2 then 0 else 1 end", "<= 100 then 0 else 1 end", [13]],
  ['a start ping at any distance', "ev.cur between sh.st - ev.lead and sh.st", "ev.cur <= sh.st", [10]],
  ['members run the pings and push the field', "revoke all on function public.scouting_field_push(text,integer,text), public.scouting_shift_pings_run(timestamptz) from public, anon, authenticated;", "grant execute on function public.scouting_field_push(text,integer,text), public.scouting_shift_pings_run(timestamptz) to authenticated;", [20, 21]],
  ['the webhook ignores the event key', "where n0.tba_key = p_key and", "where true and", [19]],
  ['the webhook moves the field backwards', "coalesce(n0.field_match, 0) < p_match", "true", [19]],
  ['the table opened to clients', "revoke all on table public.scouting_now from public, anon, authenticated;", "grant select, update on table public.scouting_now to authenticated; drop policy if exists mut0053 on public.scouting_now; create policy mut0053 on public.scouting_now for all to authenticated using (true);", [22]],
  ['anon reports the field', "  public.scouting_field_seen(uuid,integer,text,text) from public, anon;", "  public.scouting_field_seen(uuid,integer,text,text) from public; grant execute on function public.scouting_field_seen(uuid,integer,text,text) to anon;", [21]],
]

const base = runTest()
if (base.errored || base.fails.size || base.rows === 0) {
  console.log(`baseline not green: ${base.rows} rows, fails ${[...base.fails].join(',') || 'none'}`)
  process.exit(1)
}
let caught = 0
for (const [name, find, replace, want] of MUTANTS) {
  if (!ORIGINAL.includes(find)) { console.log(`MISSING  ${name}: the find text is not in 0053`); continue }
  // A grant mutant needs the revoke to stay first, so the whole file is
  // re-pasted with the one change; anon loses the grant again on restore.
  paste(ORIGINAL.replace(find, () => replace)) // a function: a $' in the replacement must stay literal
  const r = runTest()
  const hit = want.every((n) => r.fails.has(n))
  if (hit) caught += 1
  console.log(`${hit ? 'CAUGHT ' : 'MISSED '} ${name}: failed ${[...r.fails].sort((a, b) => a - b).join(',') || 'none'} (want ${want.join(',')})`)
  paste(ORIGINAL)
  const back = runTest()
  if (back.fails.size || back.errored) { console.log(`restore not green after "${name}"`); process.exit(1) }
}
console.log(`mutants 0053: ${caught}/${MUTANTS.length} caught`)
process.exit(caught === MUTANTS.length ? 0 : 1)
