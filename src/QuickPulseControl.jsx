import { useState, useEffect } from 'react'
import { supabase } from './supabase'
import { approveSignout } from './signout'
import { currentStatus } from './attendanceState'
import { isDropped } from './readRetry'
import { isSchemaMissing } from './schemaMissing'

// Quick pulse (Mr. Pina, 2026-10-19): on /display a mentor taps a name and
// signs that member in or out from the same panel. Two taps, because the board
// is often a shared shop screen: the first arms the button, the second writes.
//
// Writes go through the staff RPC the Verify Hours panel already uses,
// staff_add_event (supabase/admin_hours_management.sql): staff only, a reason
// on every write, an attendance_audit row each time. When the member has a
// sign-out request waiting (0014), Sign out approves it instead, so their note
// lands on the OUT.

const REASON = 'Staff override from the presence board'

function fmtClock(iso) {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' })
}

async function waitingRequest(memberId) {
  const { data, error } = await supabase.from('signout_requests')
    .select('id, note').eq('member_id', memberId).eq('status', 'pending').limit(1)
  if (error && !isSchemaMissing(error)) throw error
  return data?.[0] ?? null
}

export default function QuickPulseControl({ memberId, name, since, onChanged }) {
  const isIn = !!since
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [pending, setPending] = useState(null)

  useEffect(() => {
    let live = true
    setArmed(false)
    setMsg(null)
    setPending(null)
    if (isIn) waitingRequest(memberId)
      .then(row => { if (live) setPending(row) })
      .catch(() => { if (live) setMsg('Could not check for a sign-out request.') })
    return () => { live = false }
  }, [memberId, since])

  // Disarm after a few seconds so a stray tap later does nothing.
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 5000)
    return () => clearTimeout(t)
  }, [armed])

  async function act() {
    if (busy) return
    if (!armed) { setArmed(true); return }
    setBusy(true)
    setMsg(null)
    try {
      // A tap or request can arrive between opening the panel and confirming.
      // Never reverse that action or approve a note the staff member hasn't seen.
      const { data, error } = await supabase.from('attendance_events')
        .select('id, type, event_time').eq('user_id', memberId)
        .order('event_time', { ascending: false }).order('id', { ascending: false }).limit(1)
      if (error) throw error
      const latest = isIn ? await waitingRequest(memberId) : null
      if (currentStatus(data).since !== since || latest?.id !== pending?.id) {
        setPending(latest)
        onChanged?.()
        throw new Error('Attendance changed. Check the current status first.')
      }
      if (isIn && pending) {
        await approveSignout(supabase, pending.id)
      } else {
        // staff_pulse (0071) locks the member and refuses when their newest
        // event is no longer the one read above, which the check above cannot
        // do for two taps at the same instant. Before 0071: the old call.
        const type = isIn ? 'out' : 'in'
        let { error } = await supabase.rpc('staff_pulse', { p_member: memberId, p_type: type, p_expect: data?.[0]?.id ?? null })
        if (error && isSchemaMissing(error)) {
          ({ error } = await supabase.rpc('staff_add_event', {
            p_member: memberId, p_type: type, p_event_time: new Date().toISOString(),
            p_category: 'build', p_reason: REASON,
          }))
        }
        if (error) {
          if (error.code === '22023') onChanged?.()
          throw error
        }
      }
      setMsg(isIn ? `${name} signed out.` : `${name} signed in.`)
      onChanged?.()
    } catch (err) {
      if (isDropped(err)) {
        setMsg('No signal. Check the current status before trying again.')
        onChanged?.()
      } else setMsg(err?.code && err.code !== '22023' ? `Not done (${err.code}): ${err?.message ?? 'try again'}` : `Not done: ${err?.message ?? 'try again'}`)
    }
    setArmed(false)
    setBusy(false)
  }

  const label = busy ? '…'
    : armed ? (isIn ? `Tap again to sign ${name} out` : `Tap again to sign ${name} in`)
      : isIn ? (pending ? 'Approve sign-out' : 'Sign out now') : 'Sign in now'

  return (
    <div className="qp" data-state={isIn ? 'in' : 'out'}>
      <div className="qp-status">
        <span className={`qp-dot${isIn ? ' qp-dot-in' : ''}`} aria-hidden="true" />
        <span className="qp-text">{isIn ? `Signed in since ${fmtClock(since)}` : 'Not signed in'}</span>
      </div>
      {isIn && pending && <p className="qp-note">Waiting to sign out: “{pending.note}”</p>}
      <button type="button" className={`qp-btn${armed ? ' qp-armed' : ''}`} onClick={act} disabled={busy}>{label}</button>
      {msg && <p className="qp-msg" role="status">{msg}</p>}
    </div>
  )
}
