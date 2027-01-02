import { pagedRead } from '../../src/fetchAllRows.js'
/**
 * The automatic robot match import (0056, ledger 0042): one run.
 *
 * Asked by api/robot-match-sync.js, which pg_cron calls every 10 minutes (and
 * a writer's "Check now"). Every rule is the manual import's own, from
 * src/robotMatches.js: parseMatchFile, planImport, importLinks (exact crew
 * names only; a name that could be two members stays blank and is listed as
 * needing a choice), planLoadTests. The database side is
 * robot_match_auto_import, which runs robot_match_import as a staff account,
 * so dedupe by file name, the Match Sim merge, the battery run and the drive
 * time are 0038/0041's rules and nothing here repeats them.
 *
 * Cheap when nothing changed: one GitHub call for the newest commit touching
 * match-data/. Only when it differs from the last one recorded (or force)
 * does it list and download. A run that leaves files for later (more than
 * LIMIT new) does not record the commit, so the next run continues.
 *
 * db is injected so tests drive it without a database:
 *   state()                     -> { enabled, last_commit } | { missing: true }
 *   context()                   -> { existing: Set, members, batteries, routines, events, simRows, failed: Set }
 *   autoImport(file, raw, links, needs) -> { status, error? }
 *   loadTests(rows)             -> { imported: [], already, ... } | { status: 'failed', error }
 *   finish(commit, result, failures)
 */
import { parseMatchFile, planImport, importLinks, listRobotFiles, latestDataCommit, fetchBatteryHistory, parseBatteryHistory } from '../../src/robotMatches.js'

export const LIMIT = 40

export async function runSync({ db, fetchImpl = globalThis.fetch, force = false, githubHeaders = {} }) {
  const st = await db.state()
  if (st.missing) return { status: 'not_set_up' }
  if (st.enabled === false) return { status: 'paused' }

  const head = await latestDataCommit(fetchImpl, githubHeaders)
  if (head.error) {
    await db.finish(null, { status: 'error', error: head.error, imported: 0 }, [])
    return { status: 'error', error: head.error }
  }
  if (head.none) {
    await db.finish(null, { status: 'empty', imported: 0, message: 'The robot has not pushed any match data yet.' }, [])
    return { status: 'empty' }
  }
  if (!force && head.sha === st.last_commit) {
    await db.finish(head.sha, { status: 'unchanged', imported: 0 }, [])
    return { status: 'unchanged', commit: head.sha }
  }

  const list = await listRobotFiles(fetchImpl)
  if (list.error) {
    await db.finish(null, { status: 'error', error: list.error, imported: 0 }, [])
    return { status: 'error', error: list.error }
  }
  const ctx = await db.context()
  // A file that failed before goes after the never-tried ones, so a file that
  // can never be read cannot hold the queue: it is retried, but last.
  const failedBefore = ctx.failed ?? new Set()
  const fresh = (list.files ?? []).filter((f) => !ctx.existing.has(f.name))
    .sort((a, b) => Number(failedBefore.has(a.name)) - Number(failedBefore.has(b.name)))
  const take = fresh.slice(0, LIMIT)
  const counts = { imported: 0, merged: 0, already: 0, failed: 0, needs: 0 }
  const failures = []
  // Oldest first, so a Match Sim merge and the battery charge state follow match order.
  const parsed = []
  for (const f of take) {
    try {
      const r = await fetchImpl(f.url)
      parsed.push(r.ok ? parseMatchFile(await r.text(), f.name) : { ok: false, fileName: f.name, error: `GitHub answered ${r.status} for this file.` })
    } catch {
      parsed.push({ ok: false, fileName: f.name, error: 'Could not download this file.' })
    }
  }
  const planCtx = { members: ctx.members, batteries: ctx.batteries, routines: ctx.routines, events: ctx.events, simRows: ctx.simRows, existing: ctx.existing }
  const plans = parsed.map((p) => planImport(p, planCtx)).sort((a, b) => String(a.cols?.started_at ?? '').localeCompare(String(b.cols?.started_at ?? '')))
  for (const plan of plans) {
    if (plan.status === 'error') { failures.push({ file: plan.fileName, error: plan.error }); counts.failed += 1; continue }
    if (plan.status === 'already') { counts.already += 1; continue }
    // Exact names only (importLinks with no choices); a missing routine is added,
    // because the robot's auto name is the PathPlanner chooser's own name.
    const links = importLinks(plan, { addRoutine: true })
    // The missing routine is added, so it is not a choice left for a person.
    const needs = plan.confirm.filter((c) => !(links.new_routine && plan.routine?.status === 'missing' && c.startsWith('auto "')))
    const r = await db.autoImport(plan.fileName, plan.raw, links, needs)
    if (r.status === 'imported') counts.imported += 1
    else if (r.status === 'merged') counts.merged += 1
    else if (r.status === 'already') counts.already += 1
    else if (r.status === 'paused') return { status: 'paused' }
    else counts.failed += 1
    if ((r.status === 'imported' || r.status === 'merged') && needs.length) counts.needs += 1
  }

  // The pit load tests in battery-history.csv: the database dedupes on battery and time.
  let loadTests = null
  const hist = await fetchBatteryHistory(fetchImpl)
  if (hist.text) {
    const rows = (parseBatteryHistory(hist.text).rows ?? []).filter((r) => r.kind === 'load_test').slice(-500)
    if (rows.length) {
      const r = await db.loadTests(rows)
      loadTests = { imported: Array.isArray(r?.imported) ? r.imported.length : 0, already: r?.already ?? null, ...(r?.error ? { error: r.error } : {}) }
    }
  }

  const backlog = fresh.length - take.length
  const result = { status: 'ok', checked: (list.files ?? []).length, new: fresh.length, ...counts, imported: counts.imported + counts.merged, backlog, ...(loadTests ? { load_tests: loadTests } : {}) }
  await db.finish(backlog > 0 ? null : head.sha, result, failures)
  return { ...result, commit: head.sha }
}

/** The db object over a service-role Supabase client (api/robot-match-sync.js). */
export function supabaseSyncDb(client, { displayName }) {
  const missing = (e) => e && ['42P01', 'PGRST205', '42883', 'PGRST202', '42703', 'PGRST204'].includes(e.code)
  return {
    async state() {
      const { data, error } = await client.from('robot_match_sync').select('enabled, last_commit').eq('id', true).maybeSingle()
      if (error) { if (missing(error)) return { missing: true }; throw new Error(error.message) }
      return data ?? { missing: true }
    },
    async context() {
      const [m, f, p, b, r, e] = await Promise.all([
        pagedRead(() => client.from('robot_matches').select('id, file_name, source, started_at, alliance, battery_run_id')),
        pagedRead(() => client.from('robot_match_sync_files').select('file_name, status'), 'file_name'),
        pagedRead(() => client.from('profiles').select('id, full_name, nickname, approved, status', { count: 'exact' })),
        client.from('batteries').select('id, label, status'),
        client.from('auto_routines').select('id, name, active'),
        client.from('events').select('id, title, kind, starts_at, ends_at').eq('kind', 'competition').order('starts_at', { ascending: false }).limit(60),
      ])
      for (const x of [m, p, b, r, e]) if (x.error) throw new Error(x.error.message)
      const rows = m.data ?? []
      return {
        existing: new Set(rows.map((x) => x.file_name).filter(Boolean)),
        failed: new Set((f.data ?? []).filter((x) => x.status === 'failed').map((x) => x.file_name)),
        members: (p.data ?? []).filter((x) => x.approved !== false && (x.status ?? 'active') === 'active').map((x) => ({ ...x, name: displayName(x) })),
        batteries: b.data ?? [], routines: (r.data ?? []).filter((x) => x.active !== false), events: e.data ?? [],
        simRows: rows.filter((x) => x.source === 'sim_page' && !x.file_name),
      }
    },
    async autoImport(file, raw, links, needs) {
      const { data, error } = await client.rpc('robot_match_auto_import', { p_file_name: file, p_raw: raw, p_links: links, p_needs: needs ?? [] })
      return error ? { status: 'failed', error: error.message } : data
    },
    async loadTests(rows) {
      const { data, error } = await client.rpc('robot_match_auto_load_tests', { p_rows: rows })
      return error ? { status: 'failed', error: error.message } : data
    },
    async finish(commit, result, failures) {
      const { error } = await client.rpc('robot_match_sync_finish', { p_commit: commit, p_result: result, p_failures: failures ?? [] })
      if (error && !missing(error)) throw new Error(error.message)
    },
  }
}
