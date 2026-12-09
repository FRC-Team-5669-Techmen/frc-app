import { useState, useEffect, useCallback } from 'react'
import { supabase } from './supabase'
import { writeVia } from './writeVia'
import './NotificationsPanel.css'
import { isIos, isStandalone, pushSupported, subscribePush } from './pushSubscribe'

// Notification settings. Enables/disables web push (permission + pushManager
// subscribe/unsubscribe + storage), and edits per-category opt-outs + quiet
// hours bound to profiles.notification_prefs. Feature-detected; iOS shows
// install guidance instead of a dead button.

// `wired` = a backend trigger already sends this. Toggles with wired:false save
// the preference but won't fire until their trigger is built (see report).
// job_assignment + announcements are HIDDEN for now (no assignment action and no
// announcements system exist yet) — their prefs keys stay in DEFAULT_PREFS so
// re-enabling is just un-commenting the rows below once those features land.
const CATEGORIES = [
  { key: 'task_signoff',    label: 'Job sign-offs',      hint: 'When a mentor approves or returns your job',   wired: true },
  { key: 'signout_returned', label: 'Sign-out sent back', hint: 'When a mentor sends your sign-out back, with their note', wired: true },
  { key: 'feedback_reply',  label: 'Feedback answers',   hint: 'When someone answers feedback you sent',        wired: true },
  { key: 'role_reminder',   label: 'Station and ride reminders', hint: '10 minutes before each competition station you are assigned, 15 before your car leaves', wired: true },
  { key: 'scout_shift',     label: 'Scouting shifts',    hint: 'A couple of matches before your scouting shift starts, and when it ends', wired: true },
  { key: 'event_reminder',  label: 'Event reminders',    hint: 'Before an event or meeting you’re going to',    wired: true },
  { key: 'schedule_change', label: 'Schedule changes',   hint: 'When an event is added, edited, or canceled',   wired: true },
  { key: 'shop_status',     label: 'Shop hours',         hint: 'When the shop opens or closes',                 wired: true },
  // { key: 'job_assignment',  label: 'Job assignments',    hint: 'When you’re assigned a new job or task',        wired: false },
  // Skill sign-offs: hidden since the old skills system was retired
  // (decision 27). Nothing in the app certifies member_skills any more, so the
  // trigger has nothing to fire on; the prefs key stays.
  // { key: 'skill_signoff',   label: 'Skill sign-offs',    hint: 'When a skill is certified',                     wired: true },
  { key: 'checkin_reminder',label: 'Check-in reminders', hint: 'A nudge if you forget to check out',            wired: true },
  { key: 'parent_digest',   label: 'Daily family recap', hint: 'One evening summary of your students’ day',     wired: true },
  // { key: 'announcements',   label: 'Team announcements', hint: 'Important messages from mentors',               wired: false },
]

const DEFAULT_PREFS = {
  enabled: true,
  task_signoff: true, event_reminder: true, schedule_change: true,
  shop_status: false, job_assignment: true, skill_signoff: true,
  checkin_reminder: false, parent_digest: true, announcements: true,
  signout_returned: true, feedback_reply: true, role_reminder: true, scout_shift: true,
  quiet_hours: { start: '21:00', end: '07:00' },
}

export default function NotificationsPanel({ session }) {
  const uid = session.user.id
  const supported = pushSupported()
  const iosNeedsInstall = isIos() && !isStandalone()

  const [prefs, setPrefs]       = useState(null)
  const [subscribed, setSubscribed] = useState(false)
  const [busy, setBusy]         = useState(false)
  const [msg, setMsg]           = useState('')

  useEffect(() => {
    supabase.from('profiles').select('notification_prefs').eq('id', uid).single()
      .then(({ data }) => setPrefs({ ...DEFAULT_PREFS, ...(data?.notification_prefs ?? {}) }))
    if (supported) {
      navigator.serviceWorker.ready
        .then(reg => reg.pushManager.getSubscription())
        .then(sub => setSubscribed(!!sub))
        .catch(() => {})
    }
  }, [uid, supported])

  const savePrefs = useCallback(async (next) => {
    setPrefs(next)
    const { error } = await writeVia(supabase, 'member_set_notification_prefs', { p_prefs: next },
      { table: 'profiles', op: 'update', values: { notification_prefs: next }, eq: { id: uid } })
    if (error) setMsg(error.message)
  }, [uid])

  function setCategory(key, on) { savePrefs({ ...prefs, [key]: on }) }
  function setMaster(on)        { savePrefs({ ...prefs, enabled: on }) }
  function setQuiet(which, val) { savePrefs({ ...prefs, quiet_hours: { ...prefs.quiet_hours, [which]: val } }) }

  async function enable() {
    setBusy(true); setMsg('')
    try {
      const r = await subscribePush(uid)
      if (!r.ok) { setMsg(r.message); return }
      setSubscribed(true)
      setMsg('Notifications on for this device.')
    } catch (err) {
      setMsg(err?.message || 'Could not enable notifications.')
    } finally {
      setBusy(false)
    }
  }

  async function disable() {
    setBusy(true); setMsg('')
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      if (sub) {
        await writeVia(supabase, 'push_unsubscribe', { p_endpoint: sub.endpoint },
          { table: 'push_subscriptions', op: 'delete', eq: { endpoint: sub.endpoint } })
        await sub.unsubscribe()
      }
      setSubscribed(false)
      setMsg('Notifications off for this device.')
    } catch (err) {
      setMsg(err?.message || 'Could not disable notifications.')
    } finally {
      setBusy(false)
    }
  }

  if (!prefs) return null

  return (
    <section className="np">
      <p className="np-eyebrow">NOTIFICATIONS</p>

      {!supported ? (
        <p className="np-note">This browser doesn't support push notifications.</p>
      ) : iosNeedsInstall ? (
        <p className="np-note">
          On iPhone/iPad, add Techmen to your Home Screen first (Share → Add to Home Screen),
          then open it from there to turn on notifications. (Requires iOS 16.4+.)
        </p>
      ) : (
        <>
          <div className="np-enable-row">
            <div className="np-enable-text">
              <span className="np-enable-title">Push notifications</span>
              <span className="np-enable-sub">{subscribed ? 'On for this device' : 'Off for this device'}</span>
            </div>
            {subscribed
              ? <button className="np-btn np-btn-off" onClick={disable} disabled={busy}>{busy ? '…' : 'Turn off'}</button>
              : <button className="np-btn" onClick={enable} disabled={busy}>{busy ? '…' : 'Enable'}</button>}
          </div>

          {msg && <p className="np-msg">{msg}</p>}

          <div className={`np-prefs${prefs.enabled === false ? ' np-prefs-muted' : ''}`}>
            <label className="np-master">
              <input type="checkbox" checked={prefs.enabled !== false} onChange={e => setMaster(e.target.checked)} />
              <span>All notifications</span>
            </label>

            {CATEGORIES.map(({ key, label, hint, wired }) => (
              <label key={key} className="np-cat">
                <input
                  type="checkbox"
                  checked={prefs[key] !== false}
                  disabled={prefs.enabled === false}
                  onChange={e => setCategory(key, e.target.checked)}
                />
                <span className="np-cat-text">
                  <span className="np-cat-label">
                    {label}
                    {!wired && <span className="np-cat-soon">soon</span>}
                  </span>
                  <span className="np-cat-hint">{hint}</span>
                </span>
              </label>
            ))}

            <div className="np-quiet">
              <span className="np-quiet-label">Quiet hours</span>
              <div className="np-quiet-times">
                <input type="time" className="np-time" aria-label="Quiet hours start" value={prefs.quiet_hours?.start || '21:00'}
                  disabled={prefs.enabled === false} onChange={e => setQuiet('start', e.target.value)} />
                <span className="np-quiet-to">to</span>
                <input type="time" className="np-time" aria-label="Quiet hours end" value={prefs.quiet_hours?.end || '07:00'}
                  disabled={prefs.enabled === false} onChange={e => setQuiet('end', e.target.value)} />
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
