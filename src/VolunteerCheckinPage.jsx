import { useState, useEffect, useRef } from 'react'
import { useSearchParams, useLocation, useNavigate, Link } from 'react-router-dom'
import { supabase } from './supabase'
import { writeVia } from './writeVia'
import { recordAttendance } from './attendanceRecord'
import { verifyAtFLL, LOCATION_REQUIRED } from './geo'
import { DEFAULT_CATEGORY } from './categories'
import {
  DUPLICATE_WINDOW_MS, ARRIVAL_HANDLED, isRevisit, nextNfcAction, statusWindowStartISO,
  readLocalTap, receiptHolds, recordLocalTap, whenForeground,
} from './attendanceState'
import { loadMySignout, insertOutWithNote, switchToFll, newestEvent, maybeLanded } from './signout'
import { retryRead, isDropped, DROPPED_FAULT, NO_SIGNAL, NO_SIGNAL_NOTE } from './readRetry'
import SignoutForm from './SignoutForm'
import './CheckinPage.css'

// Volunteer check-in fast path for summer FLL-room volunteering. Structured like
// CheckinPage (minimal layout, no NavBar) but every session it opens is tagged
// category = 'volunteer' so those hours filter separately on the boards. Tapping
// while build hours are open offers the switch (handbook Section 7): a note ends the
// build session there, with credit, and FLL hours start in the same step.

const CATEGORY = 'volunteer'

// Same resting screens and refresh-on-return as CheckinPage: a tab brought back
// after a minute away re-reads, never writing; a receipt stays up while the
// status still agrees with it, anything else shows the current status.
const RESTING = new Set(['success', 'duplicate', 'confirm', 'confirm-out', 'unknown', 'signout', 'switch'])

function deviceStore() {
  try { return window.localStorage } catch { return null }
}

function fmtClockLA(t) {
  return new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' })
}

const GEO_MESSAGES = {
  denied:      { heading: 'Location denied',      detail: 'Allow location access in your browser settings, then tap Confirm again.' },
  unavailable: { heading: 'Location unavailable', detail: 'Location services must be enabled to check in at the FLL room.' },
  range:       { heading: 'Not at the FLL room',  detail: 'You need to be within 150 m of the FLL room to check in.' },
  error:       { heading: 'Location error',       detail: 'Could not verify your location. Move closer and tap Confirm again.' },
  imprecise:   { heading: 'Precise location off', detail: 'iPhone needs Precise Location on: Settings → Privacy & Location Services → Location Services → your browser (or this app) → set to While Using and turn on Precise Location. Then tap Confirm again.' },
}

// Gold HUD action button. Inline-styled (the check-in route keeps its CSS lean)
// using theme tokens so it matches the rest of the app.
const CONFIRM_BTN_STYLE = {
  marginTop: '1.75rem',
  fontFamily: 'var(--font-ui)',
  fontSize: '1.05rem',
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  color: 'var(--on-gold)',
  background: 'var(--gold-fill)',
  border: 'none',
  borderRadius: 'var(--radius)',
  padding: '0.95rem 2.25rem',
  cursor: 'pointer',
}

// Minimal HUD header — the fast-path route carries no NavBar.
function CheckinHeader({ tag = 'VOLUNTEER', dark = false }) {
  return (
    <header className={`checkin-header${dark ? ' checkin-header-dark' : ''}`}>
      <span className="checkin-header-mark">TECHMEN<span className="checkin-header-dot">·</span>5669</span>
      <span className="checkin-header-tag">{tag}</span>
    </header>
  )
}

export default function VolunteerCheckinPage({ session }) {
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const loc = searchParams.get('loc') || 'fll-room'
  const [status, setStatus] = useState('loading')
  const [loadingMsg, setLoadingMsg] = useState(null)
  const [eventType, setEventType] = useState(null)
  const [eventTime, setEventTime] = useState(null)
  const [geoReason, setGeoReason] = useState(null)
  const [acting, setActing] = useState(false)
  const [exempt, setExempt] = useState(false)   // staff-granted geofence exemption
  // The code (or message) of the error behind a 'System fault', shown on that
  // screen so a student has something specific to tell a mentor.
  const [fault, setFault] = useState(null)
  const [switched, setSwitched] = useState(false) // closed a normal session to open volunteer
  const [since, setSince] = useState(null)        // open session start, for confirm-out
  const [soError, setSoError] = useState(null)    // the sign-out note form's error
  const [pendingNote, setPendingNote] = useState('') // the note of a build sign-out already asked for
  // True once this history entry has acted on its arrival (see CheckinPage).
  const handled = useRef(isRevisit(location.state))
  const started = useRef(false)
  const busy = useRef(false)
  const hiddenAt = useRef(null)
  const mounted = useRef(false)

  const memberName = session?.user?.user_metadata?.full_name
    || session?.user?.email?.split('@')[0]
    || 'MEMBER'

  // Short haptic pulse on a recorded event, where supported.
  useEffect(() => {
    if (status === 'success' && typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(40)
    }
  }, [status])

  // Write a volunteer attendance event through attendance_record (0019), the
  // same write the normal check-in path makes (src/attendanceRecord.js).
  async function insertEvent(newType, geoVerified = null) {
    const now = new Date()
    const row = { user_id: session.user.id, type: newType, location: loc, method: 'nfc', category: CATEGORY }
    if (newType === 'in') row.geo_ok = geoVerified
    const { error } = await recordAttendance(supabase, row)
    if (error) throw error
    recordLocalTap(deviceStore(), session.user.id, newType, Date.now(), CATEGORY)
    return now
  }

  // Stamp this history entry as handled BEFORE anything is written, so a reload
  // or a back-swipe onto it can never write a second event.
  function markHandled() {
    if (handled.current) return
    handled.current = true
    navigate(`${location.pathname}${location.search}`, { replace: true, state: ARRIVAL_HANDLED })
  }

  // Explicit check-out from the confirm-out screen. Never geofenced.
  async function confirmCheckout() {
    if (acting) return
    setActing(true)
    try {
      const ts = await insertEvent('out')
      setEventType('out')
      setEventTime(ts)
      setStatus('success')
    } catch (err) {
      console.error(err)
      setFault(isDropped(err) ? DROPPED_FAULT : err?.code || err?.message || null)
      setStatus('error')
    } finally {
      setActing(false)
    }
  }

  // Close an already-open NON-volunteer session before opening the volunteer one.
  // The close mirrors CheckinPage's check-out (an 'out' event); the hours math
  // attributes a session by its IN category, so the OUT's category is immaterial
  // — we use the default 'build' to satisfy the category check constraint.
  async function closeNormalSession() {
    const { error } = await recordAttendance(supabase,
      { user_id: session.user.id, type: 'out', location: loc, method: 'nfc', category: DEFAULT_CATEGORY })
    if (error) throw error
  }

  // Volunteer check-in is geofenced and only runs from a user tap — iOS resolves
  // geolocation far more reliably from a gesture than on page load. If a normal
  // session is open we close it first (auto-switch), then open the volunteer one.
  async function confirmCheckin() {
    if (acting) return
    setActing(true)
    setStatus('loading')
    setLoadingMsg(LOCATION_REQUIRED ? 'Checking location…' : null)
    // Location off (geo.js): nobody is asked; geo_ok is written null, not checked.
    const geoOk = LOCATION_REQUIRED ? !exempt : null
    try {
      // Exempt members skip the geofence entirely and check in directly.
      const geo = await fence()
      if (!geo.ok) {
        setGeoReason(geo.reason)
        setStatus('geo')
        return
      }
      // Before 0014 only: the two writes the page always made (submitSwitch
      // makes the one call that replaced them).
      if (switched) await closeNormalSession()
      // geo_ok mirrors CheckinPage: true when the FLL fence was verified, false
      // when an exempt member skipped it.
      const now = await insertEvent('in', geoOk)
      setEventType('in')
      setEventTime(now)
      setStatus('success')
    } catch (err) {
      // 22023 here is the server saying a session is ALREADY open (a double tag
      // tap, or a retry after Wi-Fi dropped the first answer). Show the truth
      // instead of a FAULT, as CheckinPage does; the re-read writes nothing.
      // A session left open from an earlier day no longer refuses (0066).
      if (err?.code === '22023') { setActing(false); await arrive({ revisit: true }); return }
      console.error(err)
      setFault(isDropped(err) ? DROPPED_FAULT : err?.code || err?.message || null)
      setStatus('error')
    } finally {
      setActing(false)
    }
  }

  // The one place the location is asked, for the check-in and the switch alike.
  const fence = async () => (LOCATION_REQUIRED && !exempt ? await verifyAtFLL() : { ok: true })

  // FLL sessions sign out directly (no approval), with the note (0014). Before
  // 0014 the tap checks out exactly as it always has.
  async function openFllSession(next, fresh) {
    const so = await retryRead(() => loadMySignout(supabase, session.user.id))
    if (!mounted.current) return
    setSince(next.status.since)
    if (!so.legacy) { setSoError(null); setStatus('signout'); return }
    if (!fresh) { setStatus('confirm-out'); return }
    const ts = await insertEvent('out')
    setEventType('out')
    setEventTime(ts)
    setStatus('success')
  }

  async function submitFllSignout({ note, cleanup }) {
    if (acting) return
    setActing(true)
    setSoError(null)
    try {
      const now = new Date()
      await insertOutWithNote(supabase,
        { user_id: session.user.id, type: 'out', location: loc, method: 'nfc', category: CATEGORY },
        { note, cleanup })
      recordLocalTap(deviceStore(), session.user.id, 'out', Date.now(), CATEGORY)
      setEventType('out')
      setEventTime(now)
      setStatus('success')
    } catch (err) {
      console.error(err)
      // A dropped answer can hide a sign-out that landed; the retry is refused.
      const last = maybeLanded(err) ? await newestEvent(supabase, session.user.id) : null
      if (last?.type === 'out') {
        setEventType('out')
        setEventTime(new Date(last.event_time))
        setStatus('success')
        return
      }
      setSoError(isDropped(err) ? NO_SIGNAL_NOTE : `Not recorded${err?.code ? ` (${err.code})` : ''}. Try again.`)
    } finally {
      setActing(false)
    }
  }

  // FRC hours open at the FLL tag (0069): the note ends that session there and
  // FLL starts in the same step. No approval, as the handbook says.
  async function submitSwitch({ note }) {
    if (acting) return
    setActing(true)
    setSoError(null)
    try {
      const geoOk = LOCATION_REQUIRED ? !exempt : null
      const geo = await fence()
      if (!geo.ok) { setSoError((GEO_MESSAGES[geo.reason] ?? GEO_MESSAGES.error).detail); return }
      await switchToFll(supabase, { location: loc, geoOk, note })
      startedFll(new Date())
    } catch (err) {
      console.error(err)
      const last = maybeLanded(err) ? await newestEvent(supabase, session.user.id) : null
      if (last?.type === 'in' && last.category === CATEGORY) { startedFll(new Date(last.event_time)); return }
      // The build session ended meanwhile (a mentor approved it): start plain FLL.
      if (last?.type === 'out') { setSwitched(false); setStatus('confirm'); return }
      setSoError(isDropped(err) ? NO_SIGNAL_NOTE : `Not switched${err?.code ? ` (${err.code})` : ''}. Try again, or show this to a mentor.`)
    } finally {
      setActing(false)
    }
  }

  function startedFll(at) {
    recordLocalTap(deviceStore(), session.user.id, 'in', Date.now(), CATEGORY)
    setSwitched(true)
    setEventType('in')
    setEventTime(at)
    setStatus('success')
  }

  // One arrival, decided by the shared rule (attendanceState.nextNfcAction) with
  // this tag's category: an open volunteer session checks out, an open session
  // of any other category offers the switch.
  async function arrive({ revisit = false, receipt = null } = {}) {
    if (busy.current) return
    busy.current = true
    // A quiet re-read behind a receipt leaves the receipt on screen meanwhile.
    if (!receipt) {
      setStatus('loading')
      setLoadingMsg(revisit ? 'Checking your status…' : null)
    }
    try {
      await writeVia(supabase, 'member_ensure_profile', {},
        { table: 'profiles', op: 'upsert', values: { id: session.user.id }, options: { onConflict: 'id' } })

      // Staff can exempt a member from the location gate (e.g. a phone with
      // unreliable GPS). Read it now so a tapped check-in can skip the fence.
      const { data: prof } = await supabase
        .from('profiles')
        .select('geofence_exempt')
        .eq('id', session.user.id)
        .single()
      setExempt(prof?.geofence_exempt === true)

      // A failed read is passed on as null: 'unknown', never "not checked in".
      const { data: recent, error: readErr } = await retryRead(() => supabase
        .from('attendance_events')
        .select('type, category, event_time')
        .eq('user_id', session.user.id)
        .gte('event_time', statusWindowStartISO())
        .order('event_time', { ascending: false }).order('id', { ascending: false })
        .limit(1))

      const next = nextNfcAction(readErr ? null : (recent ?? []), Date.now(), {
        category: CATEGORY,
        revisit: revisit || handled.current,
        localTap: readLocalTap(deviceStore(), session.user.id),
      })

      // The member left this page while it was reading: act on nothing (see
      // CheckinPage).
      if (!mounted.current) return
      // A receipt the re-read still agrees with stays up (attendanceState.receiptHolds).
      if (receipt && receiptHolds(next, receipt)) return

      if (next.action === 'unknown') {
        console.error(readErr)
        setStatus('unknown')
        return
      }
      markHandled()

      if (next.action === 'duplicate') {
        // Ignore a repeat tap within 60 s to prevent accidental double-toggle.
        setEventType(next.duplicate.type)
        setEventTime(new Date(next.duplicate.at))
        setStatus('duplicate')
      } else if (next.action === 'check_out') {
        // Same-tap toggle on an open volunteer session: the note, or before
        // 0014 the automatic check-out it always was.
        await openFllSession(next, true)
      } else if (next.action === 'confirm_check_out') {
        // This page was shown again: show the open session, let the member choose.
        await openFllSession(next, false)
      } else if (next.action === 'switch') {
        // The note, then one step to FLL. A sign-out already asked for carries
        // its note over. Keep the pre-0014 path for uninstalled schema.
        const so = await retryRead(() => loadMySignout(supabase, session.user.id))
        if (!mounted.current) return
        setSwitched(so.legacy)
        setSince(next.status.since)
        setPendingNote(so.pending?.note ?? '')
        setSoError(null)
        setStatus(so.legacy ? 'confirm' : 'switch')
      } else {
        // No open session: plain volunteer check-in. Wait for a tap before
        // geolocating (iOS reliability).
        setSwitched(false)
        setStatus('confirm')
      }
    } catch (err) {
      console.error(err)
      setFault(isDropped(err) ? DROPPED_FAULT : err?.code || err?.message || null)
      setStatus('error')
    } finally {
      busy.current = false
    }
  }

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // Act on the arrival once, and only when the page is in front of the member.
  useEffect(() => {
    if (started.current) return
    const cancel = whenForeground(document, () => {
      started.current = true
      arrive()
    })
    return cancel
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Re-read (never write) when a resting tab comes back after a minute away.
  useEffect(() => {
    const resting = RESTING.has(status) && !acting
    // What a receipt screen shows, so the re-read can leave it up when it still holds.
    const receipt = status === 'success' || status === 'duplicate' ? eventType : null
    function onVisibility() {
      if (document.visibilityState === 'hidden') { hiddenAt.current = Date.now(); return }
      const away = hiddenAt.current == null ? 0 : Date.now() - hiddenAt.current
      hiddenAt.current = null
      if (resting && away >= DUPLICATE_WINDOW_MS) arrive({ revisit: true, receipt })
    }
    function onPageShow(e) {
      if (e.persisted && resting) arrive({ revisit: true, receipt })
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [status, acting, eventType]) // eslint-disable-line react-hooks/exhaustive-deps

  if (status === 'loading') {
    return (
      <div className="checkin-wrap checkin-idle">
        <CheckinHeader />
        <div className="checkin-target hud-brackets">
          <span className="hud-bracket-b" />
          <div className="checkin-ring" />
          <div className="checkin-target-label">SCAN NFC</div>
        </div>
        <p className="checkin-loading-msg">{loadingMsg || 'Reading tag…'}</p>
        <footer className="checkin-footer">STATUS // AWAITING TAG</footer>
      </div>
    )
  }

  if (status === 'geo' || status === 'error' || status === 'unknown') {
    const msg = status === 'geo'
      ? (GEO_MESSAGES[geoReason] ?? GEO_MESSAGES.error)
      : status === 'unknown'
        ? { heading: 'Status unavailable', detail: 'Could not read your check-in status, so nothing was recorded. Check your connection and try again.' }
        : fault === DROPPED_FAULT ? NO_SIGNAL : { heading: 'System fault', detail: `Could not record your volunteer attendance${fault ? ` (${fault})` : ''}. Try again. If it happens again, show this screen to a mentor.` }
    return (
      <div className="checkin-wrap checkin-fault">
        <CheckinHeader tag="FAULT" />
        <div className="checkin-mark checkin-mark-fault" aria-hidden="true">✗</div>
        <h1>{msg.heading}</h1>
        <p className="checkin-status" role="alert">{msg.detail}</p>
        {status === 'geo' ? (
          <button
            onClick={confirmCheckin}
            disabled={acting}
            style={{ ...CONFIRM_BTN_STYLE, opacity: acting ? 0.6 : 1 }}
          >
            {acting ? 'Checking…' : 'Confirm check-in'}
          </button>
        ) : (
          // Re-reads first; after a failed write the entry is already marked, so
          // this shows the current status rather than writing again on its own.
          <button onClick={() => arrive()} style={CONFIRM_BTN_STYLE}>Try again</button>
        )}
        <footer className="checkin-footer checkin-footer-fault" aria-hidden="true">STATUS // FAULT</footer>
      </div>
    )
  }

  if (status === 'signout') {
    return (
      <div className="checkin-wrap checkin-idle checkin-signout">
        <CheckinHeader tag="SIGN-OUT" />
        <h1 className="checkin-name">{memberName}</h1>
        {since && <p className="checkin-status">FLL since {fmtClockLA(since)}</p>}
        <SignoutForm onSubmit={submitFllSignout} busy={acting} error={soError} submitLabel="Sign out" hint={null} />
        <Link to="/dashboard" className="checkin-home-link">VIEW STATUS →</Link>
      </div>
    )
  }

  if (status === 'switch') {
    return (
      <div className="checkin-wrap checkin-idle checkin-signout checkin-switch">
        <CheckinHeader tag="SWITCH TO FLL" />
        <h1 className="checkin-name">{memberName}</h1>
        {since && <p className="checkin-status">FRC since {fmtClockLA(since)}</p>}
        <SignoutForm onSubmit={submitSwitch} busy={acting} error={soError} initialNote={pendingNote}
          submitLabel="Switch to FLL" requireCleanup={false}
          hint="Your FRC hours end here and count. FLL hours start now." />
        <Link to="/dashboard" className="checkin-home-link">STAY ON FRC HOURS →</Link>
      </div>
    )
  }

  if (status === 'confirm') {
    return (
      <div className="checkin-wrap checkin-idle">
        <CheckinHeader />
        <h1 className="checkin-name">{memberName}</h1>
        <p className="checkin-status">
          {switched ? 'Tap to switch to volunteer hours' : 'Tap to confirm volunteer check-in'}
        </p>
        {switched && (
          <p className="checkin-status" style={{ color: 'var(--gold)' }}>
            You have a normal session open. This will close it.
          </p>
        )}
        <p className="checkin-loc">{loc.replace(/-/g, ' ')}</p>
        <button
          onClick={confirmCheckin}
          disabled={acting}
          style={{ ...CONFIRM_BTN_STYLE, opacity: acting ? 0.6 : 1 }}
        >
          {acting ? 'Checking…' : (switched ? 'Switch to volunteer' : 'Confirm check-in')}
        </button>
        <footer className="checkin-footer">STATUS // CONFIRM VOLUNTEER CHECK-IN</footer>
      </div>
    )
  }

  const locDisplay = loc.replace(/-/g, ' ')

  if (status === 'confirm-out') {
    return (
      <div className="checkin-wrap checkin-idle">
        <CheckinHeader tag="CHECK-OUT" />
        <h1 className="checkin-name">{memberName}</h1>
        <p className="checkin-status">Volunteering since {fmtClockLA(since)}</p>
        <p className="checkin-loc">{locDisplay}</p>
        <button
          onClick={confirmCheckout}
          disabled={acting}
          style={{ ...CONFIRM_BTN_STYLE, opacity: acting ? 0.6 : 1 }}
        >
          {acting ? 'Checking out…' : 'Check out'}
        </button>
        <footer className="checkin-footer">STATUS // CONFIRM TO CHECK OUT</footer>
        <Link to="/dashboard" className="checkin-home-link">VIEW STATUS →</Link>
      </div>
    )
  }

  const timeStr = fmtClockLA(eventTime)
  const verb = eventType === 'in' ? 'IN' : 'OUT'

  if (status === 'duplicate') {
    return (
      <div className="checkin-wrap checkin-duplicate">
        <CheckinHeader />
        <div className="checkin-panel checkin-panel-amber">
          <div className="checkin-bang" aria-hidden="true">!</div>
          <h1 className="checkin-name">{memberName}</h1>
          <p className="checkin-status" role="alert">ALREADY {verb} · {timeStr}</p>
          <p className="checkin-loc">{locDisplay}</p>
        </div>
        <footer className="checkin-footer checkin-footer-amber" aria-hidden="true">STATUS // NO DUPLICATE</footer>
        <Link to="/dashboard" className="checkin-home-link">VIEW STATUS →</Link>
      </div>
    )
  }

  // success — check-in floods gold; check-out is a dark confirm panel
  const isIn = eventType === 'in'
  return (
    <div className={`checkin-wrap ${isIn ? 'checkin-success' : 'checkin-checkout'}`}>
      <CheckinHeader tag={isIn ? 'VOLUNTEERING' : 'CHECK-OUT'} dark={isIn} />
      <div className="checkin-mark" aria-hidden="true">✓</div>
      <h1 className="checkin-name">{memberName}</h1>
      <p className="checkin-status" role="alert">VOLUNTEER · CHECKED {verb} · {timeStr}</p>
      {switched && isIn && (
        <p className="checkin-status" style={{ color: 'var(--gold)' }}>
          Your FRC hours ended here and count.
        </p>
      )}
      <p className="checkin-loc">{locDisplay}</p>
      <footer className="checkin-footer" aria-hidden="true">STATUS // {isIn ? 'VOLUNTEERING' : 'CLEAR'}</footer>
      <Link to="/dashboard" className="checkin-home-link">VIEW STATUS →</Link>
    </div>
  )
}
