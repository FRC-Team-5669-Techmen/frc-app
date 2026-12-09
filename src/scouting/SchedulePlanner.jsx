import { useEffect, useRef, useState } from 'react'
import { assignmentFingerprint, parseSchedule, planAssignments, scheduleText, validateSchedule, PAIR_MIN } from './schedule'
import { shiftBlocks, blockRange, matchNumber, DEFAULT_BLOCK } from './shifts'
import { autoPlanConfig, plannerMatches, crewUnavailable } from './autoPlan'
import { writeVia } from '../writeVia'

const initial = { text: '', matches: [], scouts: [], unavailable: {}, targets: '', start: '0', end: '', mode: 'live', source: 'manual', fetchedAt: null, coverage: 'auto', supers: [], superPer: '0', blockSize: String(DEFAULT_BLOCK) }
export default function SchedulePlanner({ store, uid, eventId, members, records, imported, onSaveBatch, client, schedule }) {
  const [config, setConfig] = useState(initial)
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(null), [error, setError] = useState(''), [status, setStatus] = useState('Loading saved schedule…')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [board, setBoard] = useState(null), [autoNotes, setAutoNotes] = useState([])
  const writes = useRef(Promise.resolve()), alive = useRef(true), sequence = useRef(0)
  useEffect(() => {
    alive.current = true
    store.getDraft(uid, eventId, 'assignment-planner-v1').then(saved => {
      if (!alive.current) return
      if (saved) setConfig({ ...initial, ...saved })
      setReady(true); setStatus(saved ? 'Schedule restored on this device.' : 'Paste a schedule or use an imported preview.')
    }).catch(e => { if (alive.current) { setError(`Your planner draft could not be read. Retry before editing. ${e.message || ''}`); setStatus('Planner draft could not be loaded.'); setReady(false) } })
    return () => { alive.current = false }
  }, [store, uid, eventId, loadAttempt])
  // The role board says who is a scout and who drives (autoPlan.suggestScouts).
  // A board that cannot be read only means the suggestion falls back to everyone.
  useEffect(() => {
    if (!client || !eventId) return
    let live = true
    client.rpc('role_board', { p_event: eventId }).then(r => { if (live && !r.error) setBoard(r.data ?? null) }, () => {})
    return () => { live = false }
  }, [client, eventId])
  function change(next) {
    setConfig(next); setPreview(null); setStatus('Saving planner draft…')
    const request = ++sequence.current
    writes.current = writes.current.catch(() => {}).then(() => store.saveDraft(uid, eventId, 'assignment-planner-v1', next)).then(() => {
      if (alive.current && request === sequence.current) { setStatus('Planner draft saved on this device.'); setError('') }
    }).catch(e => { if (alive.current && request === sequence.current) { setStatus('Planner draft is not saved.'); setError(e.message) } })
  }
  function planForMe() {
    setError(''); setAutoNotes([])
    const r = autoPlanConfig({ config, schedule, members, board })
    if (r.error) { setError(r.error); return }
    change(r.config); setAutoNotes(r.notes); prepare(r.config)
  }
  function prepare(cfg) {
    const plan = cfg?.scouts ? cfg : config
    setError(''); setPreview(null)
    try {
      const matches = plan.matches.length ? validateSchedule(plan.matches) : parseSchedule(plan.text)
      const supers = (plan.supers ?? []).filter(id => members.some(m => m.id === id))
      const robotIds = plan.scouts.filter(id => members.some(m => m.id === id) && !supers.includes(id))
      // Crews from "Plan it for me" rest outside their own shifts; a scout
      // list changed since then drops the crews (press it again to rebuild).
      const off = crewUnavailable(plan.crews, matches, robotIds) ?? {}
      if (plan.crews && !crewUnavailable(plan.crews, matches, robotIds)) setAutoNotes(['The scouts changed since Plan it for me, so this preview has no crew breaks. Press Plan it for me again to rebuild the crews.'])
      const row = id => ({ id, unavailable: [...(plan.unavailable[id] || '').split(/[\s,;]+/).filter(Boolean), ...(off[id] ?? [])] })
      const scoutRows = robotIds.map(row)
      if (plan.targets.trim() && plan.targets.split(/[\s,;]+/).filter(Boolean).some(t => !/^\d+$/.test(t) || Number(t) < 1 || Number(t) > 99999)) throw new Error('Use team numbers separated by commas for target teams.')
      const result = planAssignments({ matches, scouts: scoutRows, records, start: Number(plan.start), end: plan.end === '' ? undefined : Number(plan.end), mode: plan.mode, coverage: plan.coverage ?? 'auto', supers: supers.map(row), superPerAlliance: Number(plan.superPer ?? 0), teams: plan.targets.split(/[\s,;]+/).filter(Boolean).map(Number) })
      setPreview(result)
    } catch (e) { setError(e.message) }
  }
  async function apply() {
    if (busy || !preview) return
    if (preview.fingerprint !== assignmentFingerprint(records)) { setError('Assignments or observations changed. Preview again before saving.'); return }
    setBusy(true); setError('')
    try {
      await onSaveBatch(preview.proposals)
      // Crew shifts line up with the Now panel's blocks, so "who is on shift" names one crew.
      let blockNote = ''
      if (config.crews?.size && client && eventId) {
        const r = await writeVia(client, 'scouting_now_set', { p_event: eventId, p_match: null, p_delta: null, p_block: config.crews.size }).catch(e => ({ error: e }))
        blockNote = r?.error ? ' The Now panel\'s shift size was not changed; set Block to 6 there.' : ` The Now panel shows shifts of ${config.crews.size}.`
      }
      if (alive.current) { setStatus(`${preview.proposals.length} assignments saved locally. Each server result appears in Sync status.${blockNote}`); setPreview(null) }
    } catch (e) { if (alive.current) setError(e.message || 'The plan could not be saved.') }
    finally { if (alive.current) setBusy(false) }
  }
  const name = id => { const m = members.find(row => row.id === id); return m?.nickname || m?.full_name || 'Unavailable member' }
  let matches = []
  try { matches = config.matches.length ? validateSchedule(config.matches) : parseSchedule(config.text) } catch { /* validation shown by preview action */ }
  const lastQual = Math.max(0, ...matches.map(m => matchNumber(m.key) ?? 0))
  const blocks = shiftBlocks(lastQual, Number(config.blockSize ?? DEFAULT_BLOCK))
  const stale = preview && preview.fingerprint !== assignmentFingerprint(records)
  return <section className="sc-stack sc-planner" aria-label="Assignment planner">
    <div><h3>Plan a scouting shift</h3><p className="sc-help">One tap plans the rest of the event, or choose a shift block by match number, the robot scouts and any super scouts, then review the rotation. Existing assignments and observations are kept. A scout gets at most one robot per match; lighter workloads go first. With 12 or more robot scouts, Auto puts two on every robot.</p></div>
    <div className="sc-autoplan">
      <button type="button" className="sc-primary" disabled={!ready || busy} onClick={planForMe}>Plan it for me</button>
      <p className="sc-help">{plannerMatches(schedule).length ? `Uses The Blue Alliance schedule (${plannerMatches(schedule).length} qualification matches) from the first match without a score, and the role board's scouts, split into crews that take 45-minute shifts with breaks. Change anything below, then preview again.` : 'Fills the scouts from the role board, in crews that take turns. The schedule fills itself once The Blue Alliance posts it.'}</p>
      {autoNotes.length > 0 && <ul className="sc-autoplan-notes">{autoNotes.map(n => <li key={n}>{n}</li>)}</ul>}
    </div>
    <fieldset disabled={!ready || busy} className="sc-planner-fields">
      {imported?.matches?.length > 0 && <button type="button" onClick={() => change({ ...config, matches: imported.matches, text: scheduleText(imported.matches), start: '0', end: '', source: `TBA ${imported.event_key}`, fetchedAt: imported.fetched_at })}>Use imported schedule ({imported.matches.length} matches)</button>}
      <label>Match schedule<textarea aria-label="Match schedule" rows={5} maxLength={150000} value={config.text} placeholder={'qm1, 5669, 4414, 254, 1678, 3476, 330\nqm2, 987, 973, 696, 3309, 589, 114'} onChange={e => change({ ...config, text: e.target.value, matches: [], source: 'manual', fetchedAt: null, start: '0', end: '' })} /></label>
      <p className="sc-help">One match per line: match label, then up to six team numbers. Use the same full match keys as existing observations. Editing this text makes it a manual schedule and clears imported video links.</p>
      <p className="sc-help">Source: {config.source}{config.fetchedAt ? ` · retrieved ${new Date(config.fetchedAt).toLocaleString()}` : ''}. The schedule draft stays on this account and device; saved assignments sync to scouts.</p>
      {blocks.length > 0 && <label>Shift block (by match number)<select aria-label="Shift block" value="" onChange={e => { const b = blocks[Number(e.target.value)], r = b && blockRange(matches, b); if (r) change({ ...config, start: String(r.start), end: String(r.end) }) }}><option value="">Choose a block to fill the range below</option>{blocks.map(b => <option key={b.index} value={b.index}>{b.label}</option>)}</select></label>}
      {blocks.length > 0 && <label>Block size<select aria-label="Block size" value={config.blockSize ?? String(DEFAULT_BLOCK)} onChange={e => change({ ...config, blockSize: e.target.value })}>{[6, 8, 10, 12, 15, 20].map(n => <option key={n} value={n}>{n} matches</option>)}</select></label>}
      <p className="sc-help">Shifts are match numbers, not clock times, so a late field never breaks them. Use the same block size as the current-match panel.</p>
      <div className="sc-fields"><label>First match<select aria-label="First match" value={config.start} onChange={e => change({ ...config, start: e.target.value })}>{matches.map((m, i) => <option key={m.key} value={i}>{m.key}</option>)}</select></label><label>Last match<select aria-label="Last match" value={config.end} onChange={e => change({ ...config, end: e.target.value })}><option value="">Through last match</option>{matches.map((m, i) => <option key={m.key} value={i}>{m.key}</option>)}</select></label></div>
      <div className="sc-fields"><label>Coverage<select aria-label="Coverage" value={config.mode} onChange={e => change({ ...config, mode: e.target.value })}><option value="live">Live matches</option><option value="video">Footage review</option></select></label><label>Scouts per robot<select aria-label="Scouts per robot" value={config.coverage ?? 'auto'} onChange={e => change({ ...config, coverage: e.target.value })}><option value="auto">Auto: pairs at {PAIR_MIN}+ scouts</option><option value="single">One per robot (6 per match)</option><option value="pairs">Two per robot (needs {PAIR_MIN}+)</option></select></label><label>Super scouts per alliance<select aria-label="Super scouts per alliance" value={config.superPer ?? '0'} onChange={e => change({ ...config, superPer: e.target.value })}><option value="0">None</option><option value="1">1 per alliance</option><option value="2">2 per alliance</option></select></label><label>Target teams (optional)<input value={config.targets} maxLength={4000} placeholder="Blank means all scheduled teams" onChange={e => change({ ...config, targets: e.target.value })} /></label></div>
      <fieldset className="sc-choice"><legend>Robot scouts</legend><div className="sc-choice-options">{members.map(m => <button key={m.id} type="button" aria-pressed={config.scouts.includes(m.id)} onClick={() => change({ ...config, scouts: config.scouts.includes(m.id) ? config.scouts.filter(id => id !== m.id) : [...config.scouts, m.id], supers: (config.supers ?? []).filter(id => id !== m.id) })}>{name(m.id)}</button>)}</div>{!members.length && <p>No eligible scouts are loaded. Refresh the event online.</p>}</fieldset>
      {Number(config.superPer ?? 0) > 0 && <fieldset className="sc-choice"><legend>Super scouts (qualitative only, not robot scouts)</legend><div className="sc-choice-options">{members.map(m => <button key={m.id} type="button" aria-pressed={(config.supers ?? []).includes(m.id)} onClick={() => { const supers = config.supers ?? []; change({ ...config, supers: supers.includes(m.id) ? supers.filter(id => id !== m.id) : [...supers, m.id], scouts: config.scouts.filter(id => id !== m.id) }) }}>{name(m.id)}</button>)}</div></fieldset>}
      <p className="sc-help">{config.scouts.filter(id => !(config.supers ?? []).includes(id)).length} robot scouts selected{Number(config.superPer ?? 0) > 0 ? ` · ${(config.supers ?? []).length} super scouts` : ''}. {config.scouts.length >= PAIR_MIN ? 'Enough for two per robot.' : `Two per robot needs ${PAIR_MIN}.`}</p>
      {[...new Set([...config.scouts, ...(Number(config.superPer ?? 0) > 0 ? config.supers ?? [] : [])])].filter(id => members.some(m => m.id === id)).map(id => <label key={id}>Unavailable matches for {name(id)}<input value={config.unavailable[id] || ''} maxLength={4000} placeholder="For example: qm3, qm4" onChange={e => change({ ...config, unavailable: { ...config.unavailable, [id]: e.target.value } })} /></label>)}
      <button type="button" onClick={() => prepare()}>Preview assignment plan</button>
    </fieldset>
    {error && <p role="alert" className="sc-error">{error}</p>}<p role="status" className="sc-help">{status}</p>
    {!ready && error && <button onClick={() => { setError(''); setStatus('Loading saved schedule…'); setLoadAttempt(value => value + 1) }}>Retry loading planner draft</button>}
    {preview && <div className="sc-preview sc-stack"><h4>Review before assigning</h4><p>{preview.proposals.length} new assignments · {preview.existing.length} already covered · {preview.gaps.length} uncovered</p>
      <p className="sc-help">{preview.perRobot === 2 ? 'Two scouts per robot: redundant pairs, reconciled in the pairs spreadsheet.' : preview.perRobot === 1 ? 'One scout per robot.' : 'Super scouts only.'}{preview.proposals.some(p => p.payload.role === 'super') ? ` ${preview.proposals.filter(p => p.payload.role === 'super').length} super-scout alliance assignments.` : ''}</p>
      <p className="sc-help">Workload in this range: {preview.loads.map(s => `${name(s.id)} ${s.count}`).join(' · ')}</p>
      {preview.conflicts.length > 0 && <p role="alert">Existing assignments double-book {preview.conflicts.length} scout/match slots. Review those assignments before the shift.</p>}
      {preview.gaps.length > 0 && <details open><summary>Uncovered robots</summary><ul>{preview.gaps.map(g => <li key={`${g.match}:${g.team}:${g.alliance ?? ''}:${g.reason}`}>{g.match} · {g.alliance ? `${g.alliance} alliance` : `Team ${g.team}`}: {g.reason}</li>)}</ul></details>}
      <details open={preview.proposals.length <= 12}><summary>Proposed assignments ({preview.proposals.length})</summary><ol>{preview.proposals.map(p => <li key={`${p.match_key}:${p.team_number}:${p.payload.assignee}`}>{p.match_key} · <strong>{p.payload.role === 'super' ? `${p.payload.alliance} alliance (super)` : p.team_number}</strong> → {name(p.payload.assignee)}{p.payload.video_url ? ' · video' : ''}</li>)}</ol></details>
      <p className="sc-help">Saving creates in-app assignment notices after sync. It does not send Discord messages. Two leads planning simultaneously must refresh and coordinate; this preview is not a server reservation.</p>
      {stale && <p role="status">Event evidence changed. Generate a fresh preview.</p>}
      <div className="sc-actions"><button disabled={busy} onClick={() => setPreview(null)}>Cancel assignment plan</button><button className="sc-primary" disabled={busy || stale || !preview.proposals.length} onClick={apply}>{busy ? 'Saving assignments…' : `Save ${preview.proposals.length} assignments`}</button></div>
    </div>}
  </section>
}
