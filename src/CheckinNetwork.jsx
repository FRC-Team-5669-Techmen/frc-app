import { useState, useEffect, useCallback } from 'react'
import { supabase } from './supabase'
import { isSchemaMissing } from './schemaMissing'

// Mentors only, on /signouts: which tag check-ins came from outside the school
// network (migration 0070). A reason to look, never proof: a phone on cellular
// data reads the same as a phone at home. Students never see a step for it.

const TZ = 'America/Los_Angeles'
const clock = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ })
const dayLabel = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

// When most of a day reads off the network, the day says little about anyone.
export const mostlyOff = (day) => day.checked > 0 && day.other.length * 2 > day.checked

export default function CheckinNetwork({ nameOf }) {
  const [state, setState] = useState(undefined) // undefined loading, null not set up
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('checkin_network_report', { p_days: 14 })
    if (error) { setState(isSchemaMissing(error) ? null : { error: error.message || error.code }); return }
    setState(data)
  }, [])
  useEffect(() => { load() }, [load])

  async function run(fn, args, done) {
    if (busy) return
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.rpc(fn, args)
    setMsg(error ? `Not saved: ${error.message || error.code}` : done)
    await load()
    setBusy(false)
  }

  if (state === undefined || state === null) return null
  const networks = state.networks ?? []
  const days = state.days ?? []
  const add = (label, primary) => (
    <button className={`sop-btn${primary ? ' sop-btn-primary' : ''}`} disabled={busy} data-school-network
      onClick={() => run('school_network_add', {}, 'Saved. Check-ins from now on are compared with this network.')}>{label}</button>
  )
  return (
    <section className="sop-card" data-checkin-network>
      <h2 className="sop-h2">Off the school network</h2>
      {state.error && <p className="sop-error" role="alert">Could not load ({state.error}).</p>}
      {msg && <p className="sop-msg" role="status">{msg}</p>}
      {!state.error && networks.length === 0 && (
        <>
          <p className="sop-note">Connect this phone or laptop to the school Wi-Fi, then tap once. After that, each check-in is quietly compared with it.</p>
          <p>{add('This is the school network', true)}</p>
        </>
      )}
      {networks.length > 0 && (
        <>
          <p className="sop-note">Check-ins from a phone that was not on the school Wi-Fi. Cellular data shows up here too, so ask before you decide anything.</p>
          {days.length === 0 && <p className="sop-muted">No check-ins compared yet.</p>}
          <ul className="sop-mini">
            {days.map((d) => (
              <li key={d.day} data-day={d.day}>
                <span className="sop-net-day">
                  <span>{d.other.length === 0 ? 'Everyone was on it' : d.other.map((o) => `${nameOf(o.member_id)} ${clock(o.at)}${o.category === 'volunteer' ? ' (FLL)' : ''}`).join(', ')}</span>
                  {mostlyOff(d) && <span className="sop-muted">Most phones were off it this day, so it says little about any one student.</span>}
                </span>
                <span className="hud-mono sop-meta">{dayLabel(d.day)} · {d.other.length} of {d.checked}</span>
              </li>
            ))}
          </ul>
          <details className="sop-net-set">
            <summary>School networks ({networks.length})</summary>
            <ul className="sop-mini">
              {networks.map((n) => (
                <li key={n.id}><span className="hud-mono sop-meta">{n.net}</span>
                  <button className="sop-link" disabled={busy} onClick={() => run('school_network_remove', { p_id: n.id }, 'Removed.')}>Remove</button></li>
              ))}
            </ul>
            {state.here !== 'school' && <p>{add('Add the network I am on now', false)}</p>}
          </details>
        </>
      )}
    </section>
  )
}
