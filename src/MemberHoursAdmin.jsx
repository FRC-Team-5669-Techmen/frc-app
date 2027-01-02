import { withSessionPauses } from './attendanceRead'
import { useState, useEffect, useRef } from 'react'
import { supabase } from './supabase'
import { displayName } from './names'
import { CATEGORIES, categoryLabel, categoryColor, compareEvents, isSessionCounted, sessionsFromEvents, fmtHours, laDateKey } from './hoursUtils'
import { DURATION_PRESETS, STEP_MINUTES, fmtSpanMins, stepMinutes, setPreset, endInstantMs, minutesFromInstant, resolveReadout } from './hoursResolve'
import { fetchAllRows, pagedRead } from './fetchAllRows'
import './MemberHoursAdmin.css'

// Per-member admin hours management, embedded in the staff VerifyHoursPage (the
// same view as the correction-request queues — not a parallel screen). Staff pick
// a member, then edit/delete their logged_hours rows, add/edit/delete individual
// attendance_events (sessions recompute downstream — nothing is stored), and post
// labeled signed hour_adjustments. Every mutation goes through a SECURITY DEFINER
// RPC (admin_hours_management.sql); RLS would silently drop a direct client write.

// The Attendance Anomalies list on this same page deep-links in here via
// `initialMemberId` + `focusEventIds`, which skip the search step and highlight
// the flagged event row. No timestamp is ever pre-filled by that path.

// IN events with no check-out before the next check-in (or before the end of the
// ledger) — the same sequential pairing detectAnomalies uses. These are the rows
// an anomaly Resolve lands on and the only rows offered a missing-check-out
// field. sessionsFromEvents cannot answer this: it overwrites an open IN when a
// second IN arrives, so the orphaned first IN produces no session at all.
function unclosedInIds(events) {
  const sorted = [...events].sort(compareEvents)
  const ids = new Set()
  let openIn = null
  for (const e of sorted) {
    if (e.type === 'in') {
      if (openIn) ids.add(openIn.id)
      openIn = e
    } else if (e.type === 'out') {
      openIn = null
    }
  }
  if (openIn) ids.add(openIn.id)
  return ids
}

// Today in the shop's zone. Both uses are calendar dates a person reads -- the
// latest date a logged-hours entry may carry, and the day a new event's time
// field starts on -- and after 5 PM PDT the UTC date is already tomorrow.
const todayStr = () => laDateKey(Date.now())
const fmtDate = s => new Date(s + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const fmtDT = iso => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const toLocalInput = iso => {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const toLocalInputMs = ms => toLocalInput(new Date(ms).toISOString())

// Default reason offered by the anomaly block's void button. A static sentence
// about why staff voided the row — never a claim about the student's session,
// which is why it may be pre-filled where a timestamp may not.
const VOID_REASON = 'Anomaly resolve: no reliable check-out time, session voided'

export default function MemberHoursAdmin({ reviews, initialMemberId = null, focusEventIds = null }) {
  const [profiles,    setProfiles]    = useState([])
  const [q,           setQ]           = useState('')
  const [sel,         setSel]         = useState(initialMemberId ? { id: initialMemberId } : null)
  const [logged,      setLogged]      = useState(null)
  const [events,      setEvents]      = useState(null)
  const [adjustments, setAdjustments] = useState(null)
  const [highlightId, setHighlightId] = useState(null)
  const [excluded, setExcluded] = useState(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const generation = useRef(0)
  const listRef = useRef(null)

  useEffect(() => {
    pagedRead(() => supabase.from('profiles').select('id, full_name, nickname', { count: 'exact' }))
      .then(({ data }) => setProfiles((data ?? []).map(p => ({ ...p, name: displayName(p) }))))
  }, [])

  // Deep-linked entry: load the member straight away rather than waiting on the
  // roster query, so the panel is populated by the time the name resolves.
  useEffect(() => {
    if (!initialMemberId) return
    setLogged(null); setEvents(null); setAdjustments(null)
    loadMember(initialMemberId)
  }, [initialMemberId]) // eslint-disable-line react-hooks/exhaustive-deps

  // An approval or void in the adjacent queue changes the counted total.
  useEffect(() => {
    if (sel && reviews) loadMember(sel.id)
  }, [reviews])

  async function loadMember(id) {
    const request = ++generation.current
    setLoadFailed(false)
    const results = await Promise.all([
      fetchAllRows(() => supabase.from('logged_hours').select('id, date, hours, type, description, status').eq('member_id', id).order('date', { ascending: false }).order('id')),
      // Every page (src/fetchAllRows.js): the pairing below needs the whole
      // ledger, and an unranged read stops at the API's row cap.
      withSessionPauses((pauseFields) => fetchAllRows(() => supabase.from('attendance_events').select("id, type, event_time, category, location, method, manual_entry" + pauseFields).eq('user_id', id).order('event_time', { ascending: false }).order('id'))),
      fetchAllRows(() => supabase.from('hour_adjustments').select('id, category, hours, reason, created_at').eq('member_id', id).order('created_at', { ascending: false }).order('id')),
      fetchAllRows(() => supabase.from('session_reviews').select('id, checkout_id').eq('user_id', id).in('status', ['pending', 'voided']).order('id')),
    ])
    if (request !== generation.current) return
    if (results.some(r => r.error)) { setLoadFailed(true); setEvents(null); return }
    const [{ data: lh }, { data: ae }, { data: adj }, { data: reviews }] = results
    setExcluded(new Set(reviews.map(r => r.checkout_id)))
    setLogged(lh ?? []); setEvents(ae ?? []); setAdjustments(adj ?? [])
  }

  function pick(p) {
    setSel(p); setQ('')
    setLogged(null); setEvents(null); setAdjustments(null)
    loadMember(p.id)
  }
  const reload = () => { if (sel) loadMember(sel.id) }

  const matches = q.trim()
    ? profiles.filter(p => p.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8)
    : []

  // Computed sessions for the selected member — proves the events recompute
  // through the shared sessionsFromEvents path (no stored session rows).
  const sessions = events ? sessionsFromEvents(events) : []
  const sessionMs = sessions.filter(s => isSessionCounted(s, excluded)).reduce((s, x) => s + x.ms, 0)

  // The event row an anomaly Resolve points at: the first id the anomaly listed
  // that is actually in this member's ledger. Derived rather than stored so the
  // row mounts already knowing it is the target (a post-mount effect would set
  // it one render too late for EventRow's initial edit state).
  const focusTargetId = (events && focusEventIds?.length)
    ? (focusEventIds.find(id => events.some(e => e.id === id)) ?? null)
    : null
  // Only an unclosed IN gets the missing-check-out field. A capped session that
  // already has an OUT is fixed by editing that OUT's real stored time.
  const openIns = events ? unclosedInIds(events) : new Set()

  useEffect(() => {
    if (!focusTargetId) return
    setHighlightId(focusTargetId)
    listRef.current?.querySelector(`[data-event-id="${focusTargetId}"]`)
      ?.scrollIntoView({ block: 'center', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    const t = setTimeout(() => setHighlightId(null), 2000)
    return () => clearTimeout(t)
  }, [focusTargetId])

  const selName = sel ? (profiles.find(p => p.id === sel.id)?.name ?? sel.name ?? 'Loading…') : ''

  return (
    <div className="mha">
      <div className="mha-picker">
        {sel ? (
          <div className="mha-selected">
            <span className="mha-selected-name">{selName}</span>
            <button className="mha-change" onClick={() => { generation.current++; setSel(null); setLogged(null); setEvents(null); setAdjustments(null) }}>Change member</button>
          </div>
        ) : (
          <div className="mha-search-wrap">
            <input
              className="mha-search"
              aria-label="Search a member by name"
              placeholder="Search a member by name…"
              value={q}
              onChange={e => setQ(e.target.value)}
            />
            {matches.length > 0 && (
              <ul className="mha-results">
                {matches.map(p => (
                  <li key={p.id}><button className="mha-result" onClick={() => pick(p)}>{p.name}</button></li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {sel && loadFailed && <p role="alert">Hours could not load. Reload to try again.</p>}
      {sel && !loadFailed && (logged === null || events === null || adjustments === null) && (
        <div className="mha-loading"><div className="vh-spinner" /></div>
      )}

      {sel && logged !== null && events !== null && adjustments !== null && (
        <div className="mha-panels">

          {/* ── Logged hours ── */}
          <div className="mha-panel">
            <div className="mha-panel-head">Logged hours <span className="mha-count">{logged.length}</span></div>
            {logged.length === 0 ? (
              <p className="mha-empty">No logged-hours entries.</p>
            ) : (
              <div className="mha-list">
                {logged.map(row => <LoggedRow key={row.id} row={row} onDone={reload} />)}
              </div>
            )}
          </div>

          {/* ── Attendance events ── */}
          <div className="mha-panel">
            <div className="mha-panel-head">
              Attendance events <span className="mha-count">{events.length}</span>
              <span className="mha-head-note">{sessions.length} session{sessions.length === 1 ? '' : 's'} · {fmtHours(sessionMs / 3600000)} computed</span>
            </div>
            <AddEventForm memberId={sel.id} onDone={reload} />
            {events.length === 0 ? (
              <p className="mha-empty">No attendance events.</p>
            ) : (
              <div className="mha-list" ref={listRef}>
                {events.map(ev => (
                  <EventRow
                    key={ev.id}
                    ev={ev}
                    memberId={sel.id}
                    onDone={reload}
                    autoFocusEmpty={ev.id === focusTargetId && openIns.has(ev.id)}
                    highlight={ev.id === highlightId}
                  />
                ))}
              </div>
            )}
          </div>

          {/* ── Hour adjustments ── */}
          <div className="mha-panel">
            <div className="mha-panel-head">Hour adjustments <span className="mha-count">{adjustments.length}</span></div>
            <AddAdjustForm memberId={sel.id} onDone={reload} />
            {adjustments.length === 0 ? (
              <p className="mha-empty">No adjustments.</p>
            ) : (
              <div className="mha-list">
                {adjustments.map(a => (
                  <div key={a.id} className="mha-adj">
                    <span className="mha-dot" style={{ background: categoryColor(a.category) }} />
                    <span className="mha-adj-cat">{categoryLabel(a.category)}</span>
                    <span className={`mha-adj-amt ${a.hours >= 0 ? 'mha-credit' : 'mha-debit'}`}>
                      {a.hours >= 0 ? '+' : '−'}{fmtHours(Math.abs(a.hours))}
                    </span>
                    <span className="mha-adj-reason">{a.reason}</span>
                    <span className="mha-adj-date">{fmtDate(laDateKey(a.created_at))}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>
      )}
    </div>
  )
}

// ── Logged-hours row: edit (category/hours/date) or delete ──
function LoggedRow({ row, onDone }) {
  const [edit, setEdit] = useState(false)
  const [type, setType] = useState(row.type)
  const [hours, setHours] = useState(String(parseFloat(row.hours)))
  const [date, setDate] = useState(row.date)
  const [confirmDel, setConfirmDel] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  async function save() {
    const hrs = parseFloat(hours)
    if (!hrs || hrs <= 0 || hrs > 24) { setErr('Hours must be 0.25–24.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('staff_edit_logged_hours', { p_entry: row.id, p_type: type, p_hours: hrs, p_date: date })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setEdit(false); onDone()
  }
  async function del() {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('staff_delete_logged_hours', { p_entry: row.id })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onDone()
  }

  if (edit) {
    return (
      <div className="mha-row mha-row-edit">
        <select className="mha-input" value={type} onChange={e => setType(e.target.value)}>
          {CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <input className="mha-input mha-input-sm" type="number" min="0.25" max="24" step="0.25" value={hours} onChange={e => setHours(e.target.value)} />
        <input className="mha-input" type="date" max={todayStr()} value={date} onChange={e => setDate(e.target.value)} />
        {err && <span className="mha-err">{err}</span>}
        <div className="mha-row-actions">
          <button className="mha-btn" onClick={() => { setEdit(false); setErr('') }} disabled={busy}>Cancel</button>
          <button className="mha-btn mha-btn-go" onClick={save} disabled={busy}>{busy ? '…' : 'Save'}</button>
        </div>
      </div>
    )
  }

  return (
    <div className="mha-row">
      <span className="mha-dot" style={{ background: categoryColor(row.type) }} />
      <span className="mha-row-main">{categoryLabel(row.type)} · {parseFloat(row.hours)}h · {fmtDate(row.date)}</span>
      <span className={`mha-status mha-status-${row.status}`}>{row.status}</span>
      {err && <span className="mha-err">{err}</span>}
      <div className="mha-row-actions">
        {confirmDel ? (
          <>
            <button className="mha-btn" onClick={() => setConfirmDel(false)} disabled={busy}>Cancel</button>
            <button className="mha-btn mha-btn-danger" onClick={del} disabled={busy}>{busy ? '…' : 'Confirm delete'}</button>
          </>
        ) : (
          <>
            <button className="mha-btn" onClick={() => setEdit(true)}>Edit</button>
            <button className="mha-btn mha-btn-danger" onClick={() => setConfirmDel(true)}>Delete</button>
          </>
        )}
      </div>
    </div>
  )
}

// ── Attendance event row: edit (type/time/category, reason) or delete (reason) ──
// `autoFocusEmpty` is set only by the anomaly Resolve path, and only on an IN
// that has no check-out (a stale capped session, or the orphaned IN of a
// double_in). It opens the row in its existing edit mode and adds one extra
// field: the missing check-out time.
//
// THAT FIELD IS ALWAYS EMPTY. It is never seeded with the session's capped
// effectiveOut, with the auto-close cutoff, or with any other computed or
// guessed instant — a written-down hours ledger must record what a staff member
// actually knows, and a pre-filled plausible time is the fastest way to get a
// wrong one saved. The capped value stays a read-only display elsewhere.
//
// What that field costs is precision nobody has: picking an exact minute for a
// session months old. So the block offers two ways out that do not require one.
// A half-hour STEPPER builds the check-out as an offset from the check-in,
// starting from nothing entered — the offset only ever moves because someone
// clicked. And a one-click VOID, for when no honest check-out exists at all.
// Both are additive to this block; the normal edit path for a row is unchanged.
function EventRow({ ev, memberId, onDone, autoFocusEmpty = false, highlight = false }) {
  const [edit, setEdit] = useState(autoFocusEmpty)
  const [type, setType] = useState(ev.type)
  const [time, setTime] = useState(toLocalInput(ev.event_time))
  const [cat, setCat] = useState(ev.category ?? 'build')
  const [reason, setReason] = useState('')
  const [outTime, setOutTime] = useState('')
  const [voidArmed, setVoidArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const outRef = useRef(null)

  const inMs = new Date(ev.event_time).getTime()
  const outMs = outTime ? new Date(outTime).getTime() : null

  // Duration controls for the missing check-out. The math and the readout live
  // in hoursResolve.js, shared with the inline anomaly cards on
  // /verify-hours so the two surfaces cannot drift apart.
  //
  // `outTime` stays the single source of truth HERE, because this surface also
  // keeps a datetime-local fallback: the offset is re-derived from the field on
  // every render, so a click and a direct edit can never disagree — typing a
  // time simply becomes the baseline the next click adjusts from. A null offset
  // means the field is empty, which is the state it mounts in.
  const outMins = minutesFromInstant(inMs, outMs)
  const applyMins = mins => setOutTime(mins == null ? '' : toLocalInputMs(endInstantMs(inMs, mins)))
  const readout = resolveReadout(inMs, outMins)

  useEffect(() => { if (autoFocusEmpty) setEdit(true) }, [autoFocusEmpty])
  useEffect(() => { if (autoFocusEmpty && edit) outRef.current?.focus() }, [autoFocusEmpty, edit])

  async function save() {
    if (!reason.trim()) { setErr('A reason is required.'); return }
    if (!time) { setErr('A time is required.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('staff_set_event', {
      p_event: ev.id, p_type: type, p_event_time: new Date(time).toISOString(), p_category: cat, p_reason: reason.trim(),
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setEdit(false); onDone()
  }
  async function del() {
    if (!reason.trim()) { setErr('A reason is required to delete.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('staff_void_event', { p_event: ev.id, p_reason: reason.trim() })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onDone()
  }
  // Supply the check-out this IN never got. Same staff_add_event RPC the
  // "+ Add event" form uses — no new write path.
  async function addCheckout() {
    if (!reason.trim()) { setErr('A reason is required.'); return }
    if (!outTime) { setErr('Enter the real check-out time.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('staff_add_event', {
      p_member: memberId, p_type: 'out', p_event_time: new Date(outTime).toISOString(),
      p_category: cat, p_reason: reason.trim(),
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setEdit(false); setReason(''); setOutTime(''); onDone()
  }
  // No honest check-out exists for this IN, so record none: void the check-in.
  // Same staff_void_event RPC the row's own Delete button already calls — no new
  // write path, no schema change. The first click fills the shared reason field
  // with a default instead of voiding, so that required field is the
  // confirmation step, exactly as it already is for Delete, rather than a second
  // dialog on top of it. The default is editable before it is submitted.
  async function voidSession() {
    if (!reason.trim()) { setReason(VOID_REASON); setVoidArmed(true); setErr(''); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('staff_void_event', { p_event: ev.id, p_reason: reason.trim() })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onDone()
  }

  if (edit) {
    return (
      <div className={`mha-row mha-row-edit mha-row-edit-col${highlight ? ' mha-row-focus' : ''}`} data-event-id={ev.id}>
        <div className="mha-edit-fields">
          <select className="mha-input mha-input-sm" value={type} onChange={e => setType(e.target.value)}>
            <option value="in">in</option>
            <option value="out">out</option>
          </select>
          <input className="mha-input" type="datetime-local" value={time} onChange={e => setTime(e.target.value)} />
          <select className="mha-input" value={cat} onChange={e => setCat(e.target.value)}>
            {CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </div>
        {autoFocusEmpty && (
          <div className="mha-fix">
            <span className="mha-fix-label">This check-in has no check-out</span>
            <div className="mha-step">
              {DURATION_PRESETS.map(m => (
                <button
                  key={m}
                  className={`mha-btn${outMins === m ? ' mha-btn-on' : ''}`}
                  onClick={() => applyMins(setPreset(m))}
                  disabled={busy}
                >{fmtSpanMins(m)}</button>
              ))}
            </div>
            <div className="mha-step">
              <button className="mha-btn" onClick={() => applyMins(stepMinutes(outMins, -STEP_MINUTES))} disabled={busy || !outTime}>&minus;30m</button>
              <button className="mha-btn" onClick={() => applyMins(stepMinutes(outMins, STEP_MINUTES))} disabled={busy}>+30m</button>
              <span className="mha-readout">{readout}</span>
            </div>
            <div className="mha-edit-fields">
              <input
                ref={outRef}
                className="mha-input"
                type="datetime-local"
                value={outTime}
                onChange={e => setOutTime(e.target.value)}
              />
              <button className="mha-btn mha-btn-go" onClick={addCheckout} disabled={busy}>
                {busy ? '…' : 'Add check-out'}
              </button>
            </div>
            <p className="mha-hint">
              Blank on purpose — nothing is guessed or pre-filled. Step in half hours from the
              check-in, or type the exact time in if it is actually known.
            </p>
            <div className="mha-fix-void">
              <button className="mha-btn mha-btn-danger" onClick={voidSession} disabled={busy}>
                {busy ? '…' : 'Cancel — don\u2019t count this session'}
              </button>
              <span className="mha-hint">
                {voidArmed
                  ? 'Reason filled in below — edit it if you like, then click again to void this check-in.'
                  : 'Voids the check-in when no reliable check-out time exists.'}
              </span>
            </div>
          </div>
        )}
        <input className="mha-input" type="text" maxLength={300} placeholder="Reason (required)…" value={reason} onChange={e => setReason(e.target.value)} />
        {err && <span className="mha-err">{err}</span>}
        <div className="mha-row-actions">
          <button className="mha-btn" onClick={() => { setEdit(false); setErr(''); setReason(''); setVoidArmed(false) }} disabled={busy}>Cancel</button>
          <button className="mha-btn mha-btn-danger" onClick={del} disabled={busy}>{busy ? '…' : 'Delete'}</button>
          <button className="mha-btn mha-btn-go" onClick={save} disabled={busy}>{busy ? '…' : 'Save'}</button>
        </div>
      </div>
    )
  }

  return (
    <div className={`mha-row${highlight ? ' mha-row-focus' : ''}`} data-event-id={ev.id}>
      <span className={`mha-evt-type mha-evt-${ev.type}`}>{ev.type}</span>
      <span className="mha-row-main">{fmtDT(ev.event_time)} · {categoryLabel(ev.category)}{ev.manual_entry ? ' · manual' : ''}</span>
      <div className="mha-row-actions">
        <button className="mha-btn" onClick={() => setEdit(true)}>Edit / delete</button>
      </div>
    </div>
  )
}

// ── Add a single attendance event (e.g. a forgotten OUT) ──
function AddEventForm({ memberId, onDone }) {
  const [openF, setOpenF] = useState(false)
  const [type, setType] = useState('out')
  const [time, setTime] = useState(`${todayStr()}T18:00`)
  const [cat, setCat] = useState('build')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  async function add() {
    if (!reason.trim()) { setErr('A reason is required.'); return }
    if (!time) { setErr('A time is required.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('staff_add_event', {
      p_member: memberId, p_type: type, p_event_time: new Date(time).toISOString(), p_category: cat, p_reason: reason.trim(),
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setOpenF(false); setReason('')
    onDone()
  }

  if (!openF) return <button className="mha-add-toggle" onClick={() => setOpenF(true)}>+ Add event</button>

  return (
    <div className="mha-addform">
      <div className="mha-edit-fields">
        <select className="mha-input mha-input-sm" value={type} onChange={e => setType(e.target.value)}>
          <option value="in">in</option>
          <option value="out">out</option>
        </select>
        <input className="mha-input" type="datetime-local" value={time} onChange={e => setTime(e.target.value)} />
        <select className="mha-input" value={cat} onChange={e => setCat(e.target.value)}>
          {CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
      </div>
      <input className="mha-input" type="text" maxLength={300} placeholder="Reason (required)…" value={reason} onChange={e => setReason(e.target.value)} />
      {err && <span className="mha-err">{err}</span>}
      <div className="mha-row-actions">
        <button className="mha-btn" onClick={() => { setOpenF(false); setErr(''); setReason('') }} disabled={busy}>Cancel</button>
        <button className="mha-btn mha-btn-go" onClick={add} disabled={busy}>{busy ? '…' : 'Add event'}</button>
      </div>
    </div>
  )
}

// ── Add a labeled signed hour adjustment (credit or debit) ──
function AddAdjustForm({ memberId, onDone }) {
  const [openF, setOpenF] = useState(false)
  const [cat, setCat] = useState('build')
  const [hours, setHours] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  async function add() {
    const hrs = parseFloat(hours)
    if (!hrs || hrs === 0) { setErr('Enter non-zero hours (negative debits a member).'); return }
    if (!reason.trim()) { setErr('A reason is required.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('staff_add_hour_adjustment', {
      p_member: memberId, p_category: cat, p_hours: hrs, p_reason: reason.trim(),
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setOpenF(false); setHours(''); setReason('')
    onDone()
  }

  if (!openF) return <button className="mha-add-toggle" onClick={() => setOpenF(true)}>+ Add adjustment</button>

  return (
    <div className="mha-addform">
      <div className="mha-edit-fields">
        <select className="mha-input" value={cat} onChange={e => setCat(e.target.value)}>
          {CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <input className="mha-input mha-input-sm" type="number" step="0.25" placeholder="±hours" value={hours} onChange={e => setHours(e.target.value)} />
      </div>
      <input className="mha-input" type="text" maxLength={300} placeholder="Reason (required)…" value={reason} onChange={e => setReason(e.target.value)} />
      <p className="mha-hint">Positive credits, negative debits. Folds into the member's category totals.</p>
      {err && <span className="mha-err">{err}</span>}
      <div className="mha-row-actions">
        <button className="mha-btn" onClick={() => { setOpenF(false); setErr(''); setHours(''); setReason('') }} disabled={busy}>Cancel</button>
        <button className="mha-btn mha-btn-go" onClick={add} disabled={busy}>{busy ? '…' : 'Add adjustment'}</button>
      </div>
    </div>
  )
}
