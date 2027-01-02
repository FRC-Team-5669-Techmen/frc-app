import { withSessionPauses } from './attendanceRead'
import { useState, useEffect, useCallback } from 'react'
import { visiblePoll } from './visiblePoll'
import { supabase } from './supabase'
import { displayName } from './names'
import { computePresenceDetail, presenceSinceISO, startOfTodayISO } from './presence'
import { fetchAllRows, pagedRead } from './fetchAllRows'
import { canApproveSignouts, approveSignout, approveAllSignouts, returnSignout } from './signout'
import { isDropped } from './readRetry'
import { isSchemaMissing } from './schemaMissing'
import CheckinNetwork from './CheckinNetwork'
import './SignoutsPage.css'

// /signouts: the approver's queue (handbook Section 7). Mentors and the
// students Mr. Pina names (the signout.approve capability on /roster) approve
// by tapping the waiting name once, or Approve all. Hours stop at the approval. Nobody approves
// their own. Today's decisions name who decided, so Mr. Pina can see each
// day's student approvals. Before 0014 is pasted the page says so.

const POLL_MS = 15000

function fmtClock(iso) {
  return iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }) : ''
}
function fmtLen(ms) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const m = Math.round(ms / 60000)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}
export default function SignoutsPage({ session, hasRole = () => false }) {
  const isStaff = hasRole('mentor') || hasRole('lead') || hasRole('admin')
  const uid = session?.user?.id
  const [allowed, setAllowed] = useState(undefined)   // undefined loading, null not set up, bool
  const [pending, setPending] = useState([])
  const [decided, setDecided] = useState([])
  const [present, setPresent] = useState(new Map())
  const [names, setNames] = useState(new Map())
  const [busy, setBusy] = useState(null)              // request id, or 'all'
  const [returning, setReturning] = useState(null)    // request id with the reason box open
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState(null)
  const [loadErr, setLoadErr] = useState(null)
  // True once every read of one load has answered. Until then there is no list
  // to keep, and an empty one would read as an empty shop.
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    let ok
    try { ok = await canApproveSignouts(supabase) }
    catch (error) { setLoadErr(isDropped(error) ? 'no signal' : (error.code || error.message)); return }
    setAllowed(ok)
    if (!ok) { setLoadErr(null); return }
    const today = startOfTodayISO()
    const [pend, dec, profs, evs] = await Promise.all([
      pagedRead(() => supabase.from('signout_requests')
        .select('id, member_id, note, cleanup_confirmed, requested_at, source, location, in_event_id')
        .eq('status', 'pending').order('requested_at', { ascending: true })),
      pagedRead(() => supabase.from('signout_requests')
        .select('id, member_id, status, note, decided_by, decided_at, reason')
        .in('status', ['approved', 'returned']).gte('decided_at', today)
        .order('decided_at', { ascending: false })),
      pagedRead(() => supabase.from('profiles').select('id, full_name, nickname', { count: 'exact' })),
      withSessionPauses((pauseFields) => fetchAllRows(() => supabase.from('attendance_events')
        .select("id, user_id, type, event_time, category" + pauseFields)
        .gte('event_time', presenceSinceISO()).order('event_time', { ascending: true }).order('id'))),
    ])
    const err = pend.error || dec.error || profs.error || evs.error
    if (err) { setLoadErr(isSchemaMissing(err) ? 'missing' : (err.code || err.message)); return }
    setLoadErr(null)
    setLoaded(true)
    setPending(pend.data ?? [])
    setDecided(dec.data ?? [])
    setNames(new Map((profs.data ?? []).map((p) => [p.id, displayName(p)])))
    setPresent(computePresenceDetail(evs?.data ?? []))
  }, [])

  useEffect(() => {
    load()
    return visiblePoll(load, POLL_MS)
  }, [load])

  async function act(id, fn, done) {
    if (busy) return
    setBusy(id)
    setMsg(null)
    try {
      const r = await fn()
      setMsg(done(r))
    } catch (err) {
      if (isDropped(err)) setMsg('No signal. Check the decision before trying again.')
      else setMsg(`Not done${err?.code ? ` (${err.code})` : ''}: ${err?.message ?? 'try again'}`)
    }
    setReturning(null)
    setReason('')
    await load()
    setBusy(null)
  }

  const nameOf = (id) => names.get(id) ?? 'Member'

  // A first load that failed has nothing to show. A later refresh that failed
  // keeps the list (and a reason being typed) under a line that says so.
  if (!loaded && loadErr && loadErr !== 'missing') {
    return <div className="sop-wrap"><p className="sop-error" role="alert">Could not load ({loadErr}). Trying again.</p></div>
  }
  if (allowed === undefined) return <div className="sop-wrap"><p className="sop-muted">Loading…</p></div>
  if (allowed === null || loadErr === 'missing') {
    return (
      <div className="sop-wrap">
        <h1 className="sop-title">Sign-outs</h1>
        <p className="sop-note">Not set up yet. Sign-out approval starts when migration 0014 is pasted; until then students check out with one tap, as before.</p>
      </div>
    )
  }
  if (!allowed) {
    return (
      <div className="sop-wrap">
        <h1 className="sop-title">Sign-outs</h1>
        <p className="sop-muted">Only mentors and students Mr. Pina names approve sign-outs.</p>
      </div>
    )
  }

  const others = pending.filter((r) => r.member_id !== uid)
  const pendingIds = new Set(pending.map((r) => r.member_id))
  const signedIn = [...present.entries()]
    .map(([id, d]) => ({ id, since: d.since, kind: d.kind, paused: d.paused, name: nameOf(id), waiting: pendingIds.has(id) }))
    .sort((a, b) => a.name.localeCompare(b.name))

  return (
    <div className="sop-wrap">
      <div className="sop-head">
        <h1 className="sop-title">Sign-outs</h1>
        <p className="sop-sub">Check the area, then tap a waiting name to approve. Hours stop when you approve. You never approve your own.</p>
      </div>
      {loadErr && <p className="sop-error" role="alert">Could not refresh ({loadErr}). This list may be out of date.</p>}
      {msg && <p className="sop-msg" role="status">{msg}</p>}

      <section className="sop-card">
        <div className="sop-card-head">
          <h2 className="sop-h2">Waiting <span className="sop-count hud-tnum">{others.length}</span></h2>
          {others.length > 1 && (
            <button className="sop-btn sop-btn-primary" disabled={!!busy}
              onClick={() => act('all', () => approveAllSignouts(supabase), (n) => `Approved ${n}.`)}>
              {busy === 'all' ? 'Approving…' : `Approve all ${others.length}`}
            </button>
          )}
        </div>
        {others.length === 0 ? (
          <p className="sop-muted">Nobody is waiting.</p>
        ) : (
          <ul className="sop-list">
            {others.map((r) => {
              const since = present.get(r.member_id)?.since
              return (
                <li key={r.id} className="sop-row" data-request={r.id}>
                  <div className="sop-row-main">
                    <div className="sop-row-top">
                      <button className="sop-btn sop-btn-primary sop-name" disabled={!!busy}
                        aria-label={`Approve sign-out for ${nameOf(r.member_id)}`}
                        onClick={() => act(r.id, () => approveSignout(supabase, r.id), () => `Approved ${nameOf(r.member_id)}.`)}>
                        {nameOf(r.member_id)}
                      </button>
                      <span className="sop-meta hud-mono">
                        asked {fmtClock(r.requested_at)}{since ? ` · in ${fmtLen(Date.now() - Date.parse(since))}` : ''}
                      </span>
                    </div>
                    <p className="sop-text">{r.note}</p>
                    <span className={`sop-chip ${r.cleanup_confirmed ? 'sop-chip-ok' : 'sop-chip-warn'}`}>
                      {r.cleanup_confirmed ? 'Area clean' : 'Cleanup not confirmed'}
                    </span>
                    {returning === r.id && (
                      <div className="sop-return">
                        <input className="sop-input" value={reason} onChange={(e) => setReason(e.target.value)}
                          placeholder="What to finish first" aria-label="Reason" autoFocus />
                        <button className="sop-btn" disabled={!!busy}
                          onClick={() => act(r.id, () => returnSignout(supabase, r.id, reason), () => `Sent back to ${nameOf(r.member_id)}.`)}>
                          Send back
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="sop-actions">
                    <button className="sop-btn" disabled={!!busy}
                      onClick={() => { setReturning(returning === r.id ? null : r.id); setReason('') }}>
                      {returning === r.id ? 'Cancel' : 'Not yet'}
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <div className="sop-grid">
        <section className="sop-card">
          <h2 className="sop-h2">Signed in now <span className="sop-count hud-tnum">{signedIn.length}</span></h2>
          {signedIn.length === 0 ? <p className="sop-muted">Nobody is signed in.</p> : (
            <ul className="sop-mini">
              {signedIn.map((m) => (
                <li key={m.id} data-member={m.id} data-kind={m.kind.key}>
                  <span className="sop-who">
                    <span>{m.name}</span>
                    <span className={`sop-chip sop-kind sop-kind-${m.kind.key}`} style={{ '--sop-kind': m.kind.color }}>{m.kind.label}</span>{m.paused && <span className="sop-chip">Hours paused</span>}
                  </span>
                  <span className="hud-mono sop-meta">{m.waiting ? 'waiting · ' : ''}since {fmtClock(m.since)}</span>
                  {isStaff && m.id !== uid && <VoidIdle member={m} onDone={(t) => { setMsg(t); load() }} />}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="sop-card">
          <h2 className="sop-h2">Decided today <span className="sop-count hud-tnum">{decided.length}</span></h2>
          {decided.length === 0 ? <p className="sop-muted">Nothing decided yet today.</p> : (
            <ul className="sop-mini">
              {decided.map((d) => (
                <li key={d.id} data-decision={d.status}>
                  <span>{nameOf(d.member_id)} <span className={`sop-chip ${d.status === 'approved' ? 'sop-chip-ok' : 'sop-chip-warn'}`}>{d.status === 'approved' ? 'Approved' : 'Sent back'}</span></span>
                  <span className="hud-mono sop-meta">{fmtClock(d.decided_at)} by {nameOf(d.decided_by)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {(hasRole('mentor') || hasRole('admin')) && <CheckinNetwork nameOf={nameOf} />}
      </div>
    </div>
  )
}

// Handbook Section 7: idle time is voided. A lead or mentor ends the session
// and voids it, and the reason goes to the student (staff_void_session, 0015).
function VoidIdle({ member, onDone }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  if (!open) return <button className="sop-link" onClick={() => setOpen(true)}>Void</button>
  async function go() {
    if (reason.trim().length < 3) return
    setBusy(true)
    const { error } = await supabase.rpc('staff_void_session', { p_member: member.id, p_reason: reason.trim() })
    setBusy(false)
    onDone(error ? `Not voided${error.code ? ` (${error.code})` : ''}: ${error.message}` : `${member.name}: session voided, reason sent.`)
    if (!error) { setOpen(false); setReason('') }
  }
  return (
    <span className="sop-void">
      <input className="sop-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why (sent to the student)" aria-label={`Reason to void ${member.name}`} />
      <button className="sop-btn" onClick={go} disabled={busy || reason.trim().length < 3}>Void session</button>
    </span>
  )
}
