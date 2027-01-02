import { withSessionPauses } from './attendanceRead'
import { useState, useEffect, useMemo } from 'react'
import { DialogPanel } from './Dialog'
import { supabase } from './supabase'
import { fmtHours, CATEGORIES, categoryLabel, categoryColor, DEFAULT_CATEGORY } from './hoursUtils'
import { myHoursModel } from './myHoursModel'
import { fetchAllRows, pagedRead } from './fetchAllRows'
import './MyHoursPage.css'

const DAY_MS = 86_400_000
// Session dates and times read in the shop's zone whatever zone the phone is
// in, so a row's date is the Los Angeles day its hours are counted on.
const LA = 'America/Los_Angeles'
const fmtSessionDate = d => d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: LA })
const fmtClock = d => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: LA })

export default function MyHoursPage({ session }) {
  const [loadFailed, setLoadFailed] = useState(false)
  const [seasons,  setSeasons]  = useState(null)
  const [events,   setEvents]   = useState(null)
  const [logged,   setLogged]   = useState(null)
  const [reviews,  setReviews]  = useState(null)  // user's session_reviews rows
  const [corrections, setCorrections] = useState([]) // user's session_corrections
  const [goals,    setGoals]    = useState([])    // hour_goals (team default + own override)
  const [adjustments, setAdjustments] = useState([]) // staff hour_adjustments for this member
  const [flagFor,  setFlagFor]  = useState(null)  // session being flagged for correction

  function loadCorrections(uid) {
    return pagedRead(() => supabase.from('session_corrections')
      .select('id, checkin_id, checkout_id, note, status, resolution_note, created_at')
      .eq('member_id', uid)
      .order('created_at', { ascending: false }))
      .then(({ data }) => setCorrections(data ?? []))
  }

  useEffect(() => {
    let live = true
    const uid = session.user.id
    setEvents(null)
    Promise.all([
      supabase.from('seasons').select('*').order('start_date', { ascending: false }),
      // Paged: an unranged select stops silently at the API's max rows, which
      // would drop the newest check-ins from the list and every total at once.
      withSessionPauses((pauseFields) => fetchAllRows(() => supabase.from('attendance_events').select("id, type, event_time, category, manual_entry" + pauseFields).eq('user_id', uid).order('event_time').order('id'))),
      fetchAllRows(() => supabase.from('logged_hours').select('id, type, hours, date').eq('member_id', uid).eq('status', 'verified').order('id')),
      fetchAllRows(() => supabase.from('session_reviews').select('id, checkout_id, status').eq('user_id', uid).in('status', ['pending', 'voided']).order('id')),
      pagedRead(() => supabase.from('hour_goals').select('member_id, season_id, target_hours, categories')),
      fetchAllRows(() => supabase.from('hour_adjustments').select('id, category, hours, reason, created_at').eq('member_id', uid).order('created_at', { ascending: false }).order('id')),
    ]).then(results => {
      if (!live) return
      if (results.some(r => r.error)) { setLoadFailed(true); return }
      setLoadFailed(false)
      const [{ data: s }, { data: ae }, { data: lh }, { data: sr }, { data: hg }, { data: adj }] = results
      setSeasons(s ?? [])
      setEvents(ae ?? [])
      setLogged(lh ?? [])
      setReviews(sr ?? [])
      setGoals(hg ?? [])
      setAdjustments(adj ?? [])
    })
    loadCorrections(uid)
    return () => { live = false }
  }, [session.user.id])

  // Every number and every session row on the page comes out of one pure
  // computation (src/myHoursModel.js), so the totals and the session list are
  // derived from the same rows.
  const model = useMemo(
    () => seasons && events && logged && reviews
      ? myHoursModel({ seasons, events, logged, reviews, goals, adjustments, corrections, memberId: session.user.id })
      : null,
    [seasons, events, logged, reviews, goals, adjustments, corrections, session.user.id]
  )

  if (loadFailed) return <div className="mh-loading" role="alert">Hours could not load. Reload to try again.</div>
  if (!model) {
    return <div className="mh-loading"><div className="mh-spinner" role="status" aria-label="Loading your hours" /></div>
  }

  const { allTime, cards, grandTotal, trend, goalProgress, recent, pendingCount, pendingMs } = model
  const typeMax = allTime ? Math.max(...CATEGORIES.map(t => allTime[t.key] || 0), 0.01) : 0.01

  return (
    <div className="mh-wrap">
      <div className="mh-body">

        {grandTotal >= 0.01 && (
          <div className="mh-summary">
            <div className="mh-stat">
              <span className="mh-stat-value">{fmtHours(grandTotal)}</span>
              <span className="mh-stat-label">All Time</span>
            </div>
            <div className="mh-stat-divider" />
            <div className="mh-stat">
              <span className="mh-stat-value">{fmtHours(trend?.thisWeek ?? 0)}</span>
              <span className="mh-stat-label">This Week</span>
            </div>
            <div className="mh-stat-divider" />
            <div className="mh-stat">
              <span className="mh-stat-value">{cards.length}</span>
              <span className="mh-stat-label">{cards.length === 1 ? 'Season' : 'Seasons'}</span>
            </div>
          </div>
        )}

        {pendingCount > 0 && (
          <div className="mh-pending-notice">
            <span className="mh-pending-icon">⚠</span>
            <span>
              {pendingCount} session{pendingCount !== 1 ? 's' : ''}
              {pendingMs > 0 && ` (${fmtHours(pendingMs / 3600000)})`}
              {' '}pending mentor review — not counted in your totals yet.
            </span>
          </div>
        )}

        {/* Two independent stacks at a desk, so a short card never leaves a hole beside a tall one (2026-12-06). On a phone both are display: contents and read top to bottom. */}
        <div className="mh-col mh-col-a">
        {goalProgress && (
          <div className="mh-card">
            <div className="mh-card-head">
              <span className="mh-card-title">Season goal</span>
              <span className="mh-card-sub">{goalProgress.season.name}</span>
            </div>
            <div className="mh-goal-row">
              <span className="mh-goal-nums hud-tnum">
                {fmtHours(goalProgress.hours)} <span className="mh-goal-of">of {fmtHours(goalProgress.target)}</span>
              </span>
              <span className={`mh-goal-state ${goalProgress.met ? 'mh-goal-met' : 'mh-goal-behind'}`}>
                {goalProgress.met ? '✓ Goal met' : `${fmtHours(goalProgress.target - goalProgress.hours)} to go`}
              </span>
            </div>
            <div className="mh-goal-track">
              <span className="mh-goal-fill" style={{ width: `${goalProgress.pct}%` }} />
            </div>
            <div className="mh-goal-meta">
              <span>{goalProgress.allCats ? 'All categories count' : `Counts: ${goalProgress.catKeys.map(categoryLabel).join(', ')}`}</span>
              <span className="mh-goal-days" title="Distinct days you checked in this season — tracked separately from hours">
                {goalProgress.days} day{goalProgress.days === 1 ? '' : 's'} present
              </span>
            </div>
          </div>
        )}

        {corrections.length > 0 && (
          <div className="mh-card">
            <div className="mh-card-head">
              <span className="mh-card-title">Correction requests</span>
            </div>
            <ul className="mh-corrections">
              {corrections.slice(0, 6).map(c => (
                <li key={c.id} className="mh-correction">
                  <span className={`mh-corr-status mh-corr-${c.status}`}>{c.status}</span>
                  <span className="mh-corr-note">{c.note}</span>
                  {c.resolution_note && <span className="mh-corr-resolution">“{c.resolution_note}”</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {adjustments.length > 0 && (
          <div className="mh-card">
            <div className="mh-card-head">
              <span className="mh-card-title">Hour adjustments</span>
              <span className="mh-card-sub">Staff corrections</span>
            </div>
            <ul className="mh-adjustments">
              {adjustments.map(a => (
                <li key={a.id} className="mh-adjustment">
                  <span className="mh-type-dot" style={{ background: categoryColor(a.category) }} />
                  <span className="mh-adj-cat">{categoryLabel(a.category)}</span>
                  <span className={`mh-adj-amt ${a.hours >= 0 ? 'mh-adj-credit' : 'mh-adj-debit'}`}>
                    {a.hours >= 0 ? '+' : '−'}{fmtHours(Math.abs(a.hours))}
                  </span>
                  <span className="mh-adj-reason">{a.reason}</span>
                  <span className="mh-adj-date hud-mono">{new Date(a.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: LA })}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {grandTotal >= 0.01 && allTime && (
          <>
            {/* All-time breakdown by hour type */}
            <div className="mh-card">
              <div className="mh-card-head">
                <span className="mh-card-title">By category</span>
                <span className="mh-card-sub">All time</span>
              </div>
              <div className="mh-types">
                {CATEGORIES.filter(t => (allTime[t.key] || 0) >= 0.01).map(t => (
                  <div key={t.key} className="mh-type-row">
                    <span className="mh-type-dot" style={{ background: t.color }} />
                    <span className="mh-type-label">{t.label}</span>
                    <span className="mh-type-bar">
                      <span className="mh-type-fill" style={{ width: `${Math.min(100, (allTime[t.key] / typeMax) * 100)}%`, background: t.color }} />
                    </span>
                    <span className="mh-type-val">{fmtHours(allTime[t.key])}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Weekly trend (last 6 weeks) */}
            {trend && (
              <div className="mh-card">
                <div className="mh-card-head">
                  <span className="mh-card-title">Weekly trend</span>
                  <span className="mh-card-sub">Last 6 weeks</span>
                </div>
                <div className="mh-trend">
                  {trend.weeks.map((w, i) => {
                    const max = Math.max(...trend.weeks.map(x => x.hours), 0.01)
                    return (
                      <div key={i} className="mh-trend-col" title={`${fmtHours(w.hours)} · week ending ${new Date(w.end).toLocaleDateString()}`}>
                        <span className="mh-trend-bar-track">
                          <span className="mh-trend-bar" style={{ height: `${Math.max(3, (w.hours / max) * 100)}%` }} />
                        </span>
                        <span className="mh-trend-x">{new Date(w.end - DAY_MS).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

          </>
        )}

        {cards.length === 0 && (
          <p className="mh-empty">No hours recorded yet.</p>
        )}

        </div>

        <div className="mh-col mh-col-b">
        {grandTotal >= 0.01 && allTime && recent.length > 0 && (
          <div className="mh-card">
            <div className="mh-card-head">
              <span className="mh-card-title">Recent sessions</span>
            </div>
            <ul className="mh-sessions">
              {recent.map((s, i) => (
                <li key={i} className="mh-session">
                  <span className="mh-session-date">{fmtSessionDate(s.inTime)}</span>
                  <span className="mh-session-time hud-mono">{fmtClock(s.inTime)} – {s.open ? 'open' : fmtClock(s.outTime)}</span>
                  <span className="mh-session-dur">{s.open ? 'in progress' : fmtHours(s.ms / 3600000)}</span>
                  {s.category !== DEFAULT_CATEGORY && (
                    <span className="mh-session-flag" style={{ color: categoryColor(s.category) }}>{categoryLabel(s.category)}</span>
                  )}
                  {s.manual && <span className="mh-session-flag" style={{ color: 'var(--steel)' }}>manual</span>}
                  {s.pausedMs > 0 && <span className="mh-session-flag">{fmtHours(s.pausedMs / 3600000)} paused, excluded</span>}
                  {s.wasCapped && <span className="mh-session-flag" style={{ color: 'var(--gold-dim)' }} title="Capped: over the longest session allowed (likely a missed check-out)">capped</span>}
                  {s.pending && <span className="mh-session-flag">review</span>}
                  {s.voided && <span className="mh-session-flag" title="Voided by a mentor, not counted in your totals">not counted</span>}
                  {s.flagged
                    ? <span className="mh-session-flag" style={{ color: 'var(--gold)' }}>flagged</span>
                    : (s.inId || s.outId) && (
                      <button className="mh-session-flagbtn" onClick={() => setFlagFor(s)} title="Report a problem with this session">flag</button>
                    )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {cards.length > 0 && (
          <p className="mh-section-label">By season</p>
        )}

        {cards.map(({ key, label, b }) => (
          <div key={key} className="mh-season-card">
            <div className="mh-season-header">
              <span className="mh-season-name">{label}</span>
              <span className="mh-season-total">{fmtHours(b.total)}</span>
            </div>
            <div className="mh-breakdown">
              {CATEGORIES.filter(t => (b[t.key] || 0) >= 0.01).map(t => (
                <BreakdownRow key={t.key} color={t.color} label={t.label} value={fmtHours(b[t.key])} />
              ))}
            </div>
          </div>
        ))}
        </div>

      </div>

      {flagFor && (
        <FlagModal
          session={flagFor}
          onClose={() => setFlagFor(null)}
          onSubmitted={() => { setFlagFor(null); loadCorrections(session.user.id) }}
        />
      )}
    </div>
  )
}

// Student-facing form to flag a wrong derived session for mentor correction.
// References the underlying attendance_events row(s); note required, proposed
// corrected times/category optional.
function FlagModal({ session, onClose, onSubmitted }) {
  const toLocalInput = d => {
    if (!d) return ''
    const t = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    return t.toISOString().slice(0, 16)
  }
  const [note, setNote] = useState('')
  const [inT, setInT]   = useState(toLocalInput(session.inTime))
  const [outT, setOutT] = useState(session.outTime ? toLocalInput(session.outTime) : '')
  const [cat, setCat]   = useState(session.category)
  const [busy, setBusy] = useState(false)
  const [err, setErr]   = useState('')

  async function submit() {
    if (!note.trim()) { setErr('Please describe what is wrong.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('request_session_correction', {
      p_checkin: session.inId ?? null,
      p_checkout: session.outId ?? null,
      p_note: note.trim(),
      p_proposed_in:  inT  ? new Date(inT).toISOString()  : null,
      p_proposed_out: outT ? new Date(outT).toISOString() : null,
      p_proposed_category: cat || null,
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onSubmitted()
  }

  return (
    <div className="mh-modal-backdrop" onClick={onClose}>
      <DialogPanel className="mh-modal" onClose={onClose}>
        <div className="mh-modal-head">
          <h2 className="mh-modal-title">Flag this session</h2>
          <button className="mh-modal-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        <p className="mh-modal-sub hud-mono">
          {fmtSessionDate(session.inTime)} · {fmtClock(session.inTime)} – {session.outTime ? fmtClock(session.outTime) : 'open'}
        </p>
        <label className="mh-modal-label" htmlFor="mh-flag-note">What's wrong? <span className="mh-req">*</span></label>
        <textarea id="mh-flag-note" className="mh-modal-input mh-modal-textarea" rows={3} maxLength={500}
          placeholder="e.g. I forgot to sign out — I actually left at 6:30." value={note}
          onChange={e => setNote(e.target.value)} />
        <p className="mh-modal-hint">Optional — suggest the correct values:</p>
        <div className="mh-modal-row">
          <div className="mh-modal-field">
            <label className="mh-modal-label" htmlFor="mh-flag-in">Check-in</label>
            <input id="mh-flag-in" className="mh-modal-input" type="datetime-local" value={inT} onChange={e => setInT(e.target.value)} />
          </div>
          <div className="mh-modal-field">
            <label className="mh-modal-label" htmlFor="mh-flag-out">Check-out</label>
            <input id="mh-flag-out" className="mh-modal-input" type="datetime-local" value={outT} onChange={e => setOutT(e.target.value)} />
          </div>
        </div>
        <div className="mh-modal-field">
          <label className="mh-modal-label" htmlFor="mh-flag-cat">Category</label>
          <select id="mh-flag-cat" className="mh-modal-input" value={cat} onChange={e => setCat(e.target.value)}>
            {CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </div>
        {err && <p className="mh-modal-error">{err}</p>}
        <div className="mh-modal-actions">
          <button className="mh-modal-cancel" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="mh-modal-submit" onClick={submit} disabled={busy}>{busy ? 'Sending…' : 'Submit request'}</button>
        </div>
      </DialogPanel>
    </div>
  )
}

function BreakdownRow({ label, value, color }) {
  return (
    <div className="mh-breakdown-row">
      <span className="mh-breakdown-label">
        {color && <span className="mh-type-dot" style={{ background: color }} />}{label}
      </span>
      <span className="mh-breakdown-value">{value}</span>
    </div>
  )
}
