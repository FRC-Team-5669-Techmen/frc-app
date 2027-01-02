import { pagedRead } from './fetchAllRows.js'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from './supabase'
import { writeVia } from './writeVia'
import { isSchemaMissing } from './schemaMissing'
import { syncSummary } from './robotMatches'

// The automatic import's status on /robot/matches (0056, ledger 0042): when
// GitHub was last checked, when a match last arrived, the files it could not
// read (with the reason) and the imported files whose typed crew name needs a
// choice. Writers turn it on or off and ask for a check now. Before 0056 is
// applied the tables are missing and this panel says so in one line; the
// manual import below it works either way.

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }) : 'never')

export default function RobotMatchAutoImport({ writer, onImported }) {
  const [s, setS] = useState({ loading: true })
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const [st, files] = await Promise.all([
      supabase.from('robot_match_sync').select('enabled, last_checked_at, last_change_at, last_commit, last_imported_at, last_imported_count, last_error, last_result').eq('id', true).maybeSingle(),
      pagedRead(() => supabase.from('robot_match_sync_files').select('file_name, status, error, needs, match_id, tries, last_tried_at').order('last_tried_at', { ascending: false }), 'file_name'),
    ])
    if (st.error) { setS({ missing: isSchemaMissing(st.error), error: isSchemaMissing(st.error) ? null : st.error.message }); return }
    setS({ summary: syncSummary(st.data, files.data ?? []) })
  }, [])
  useEffect(() => { load() }, [load])

  async function toggle(on) {
    setBusy('toggle'); setMsg('')
    const { error } = await writeVia(supabase, 'robot_match_sync_set', { p_enabled: on })
    setBusy('')
    if (error) { setMsg(error.message); return }
    setMsg(on ? 'Automatic import is on.' : 'Automatic import is off. Pull and Import below still work.')
    load()
  }

  async function checkNow() {
    setBusy('check'); setMsg('')
    const { data, error } = await writeVia(supabase, 'robot_match_sync_check_now', {})
    setBusy('')
    if (error) { setMsg(error.message); return }
    const st = data?.status
    setMsg(st === 'requested' ? 'Checking GitHub now. New matches appear here in under a minute.'
      : st === 'too_soon' ? 'A check started less than a minute ago. Give it a moment.'
        : st === 'paused' ? 'Turn the automatic import on first.'
          : 'The automatic import is not connected yet (docs/subsystems/robot-matches.md has the one-time setup).')
    if (st === 'requested') setTimeout(() => { load(); onImported?.() }, 20000)
  }

  if (s.loading) return null
  if (s.missing) return <p className="ba-muted" data-auto-import="missing">Automatic import is not set up yet (migration 0056). Use Pull new matches below.</p>
  if (s.error) return <p className="ba-muted" data-auto-import="error">Could not read the automatic import status: {s.error}</p>
  const x = s.summary
  if (!x) return null

  return (
    <section className="rm-section rm-auto" data-auto-import={x.enabled ? 'on' : 'off'} aria-labelledby="rm-auto-title">
      <h2 id="rm-auto-title">Automatic import · {x.enabled ? 'on' : 'off'}</h2>
      <p className="ba-muted" data-auto-status>
        {x.enabled ? 'New match files on GitHub arrive by themselves, checked every 10 minutes.' : 'Off: nothing arrives by itself until a writer turns it back on.'}
        {' '}Last checked <b data-last-checked>{when(x.lastChecked)}</b>. Last match imported <b data-last-imported>{when(x.lastImported)}</b>{x.lastImportedCount ? ` (${x.lastImportedCount})` : ''}.
      </p>
      {x.stale && <p className="ba-muted" data-auto-stale>No check in the last 30 minutes. The schedule may not be connected yet.</p>}
      {x.lastError && <p className="ba-muted" data-auto-error>Last check: {x.lastError}</p>}
      {x.failed.length > 0 && (
        <>
          <p className="ba-muted"><b>{x.failed.length}</b> {x.failed.length === 1 ? 'file' : 'files'} could not be imported. Each is tried again when the robot pushes new data.</p>
          <ul className="rm-auto-list" data-auto-failed>
            {x.failed.slice(0, 20).map((f) => <li key={f.file} className="rm-auto-fail"><b>{f.file}</b>{f.error}</li>)}
          </ul>
        </>
      )}
      {x.needs.length > 0 && (
        <>
          <p className="ba-muted">Imported, but a typed name or label needs a person to choose (open the match and use Edit this match):</p>
          <ul className="rm-auto-list" data-auto-needs>
            {x.needs.slice(0, 20).map((f) => <li key={f.file}><b>{f.matchId ? <Link to={`/robot/matches/${f.matchId}`}>{f.file}</Link> : f.file}</b>{f.needs.join('; ')}</li>)}
          </ul>
        </>
      )}
      {writer && (
        <div className="ba-row">
          <button type="button" className="ba-btn" disabled={!!busy || !x.enabled} onClick={checkNow} data-check-now>{busy === 'check' ? 'Asking…' : 'Check GitHub now'}</button>
          <button type="button" className="ba-btn" disabled={!!busy} onClick={() => toggle(!x.enabled)} data-auto-toggle>{x.enabled ? 'Turn off' : 'Turn on'}</button>
        </div>
      )}
      {msg && <p className="ba-msg" role="status">{msg}</p>}
    </section>
  )
}
