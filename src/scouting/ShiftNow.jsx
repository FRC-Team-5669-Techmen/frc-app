import { useCallback, useEffect, useRef, useState } from 'react'
import { isSchemaMissing } from '../schemaMissing'
import { writeVia } from '../writeVia'
import { DEFAULT_BLOCK, onShift, upNext, upNextText, nextNow, matchNumber, liveField, effectiveNow } from './shifts'
import { duePings, fieldReport, pingText, leadOf, PING_LEAD_MIN, PING_LEAD_MAX } from './shiftPings'

// The shared "now" match number (0030). Everyone sees whose shift is on even
// when the event runs late. It follows The Blue Alliance by itself (the first
// qualification without a posted score, shifts.fieldMatch), or, when the
// event queues with Nexus, the match on the field (shifts.liveField); a lead's number
// wins only while it is ahead of the field (shifts.effectiveNow), so a lead
// only steps in when scores are slow to post. Before 0030 is pasted the panel
// says so and nothing else changes.
const DRAFT = 'scouting-now-v1'
const BLOCKS = [6, 8, 10, 12, 15, 20]
const LEADS = Array.from({ length: PING_LEAD_MAX - PING_LEAD_MIN + 1 }, (_, i) => PING_LEAD_MIN + i)
const SEEN = 'techmen.scouting.pingsSeen.v1'
const readSeen = () => { try { return JSON.parse(localStorage.getItem(SEEN) ?? '{}') ?? {} } catch { return {} } }
const writeSeen = v => { try { localStorage.setItem(SEEN, JSON.stringify(v)) } catch { /* private mode */ } }

// Shift pings (0053, ledger 0037). The pushes go out from the database on
// pg_cron (scouting_shift_pings_run), so they need nobody's page open. This
// panel does two things for them: it reports the field match it sees
// (scouting_field_seen, forward only, so the server follows Nexus and The
// Blue Alliance), and it shows the same ping as an in-app notice
// (shiftPings.duePings), with the station from the schedule. Before 0053 is
// pasted both quietly do nothing and the settings say so.
function usePings({ client, eventId, eventKey, online, schedule, queue }) {
  const [pings, setPings] = useState(null), [state, setState] = useState('loading')
  const reported = useRef(0)
  useEffect(() => {
    let live = true
    reported.current = 0
    if (!online) { setState('offline'); return }
    client.rpc('scouting_pings_get', { p_event: eventId }).then(r => {
      if (!live) return
      if (r.error) { setState(isSchemaMissing(r.error) ? 'missing' : 'error'); return }
      setPings(r.data); setState('live')
    }, () => { if (live) setState('error') })
    return () => { live = false }
  }, [client, eventId, online])
  const report = fieldReport(schedule, queue)
  useEffect(() => {
    // Forward only, once per match number: a refused report (the event is
    // over, a jump too far) is not retried on every render.
    if (state !== 'live' || !online || !Number.isInteger(report.match) || report.match === reported.current) return
    if (Number.isInteger(pings?.field_match) && report.match <= pings.field_match) return
    reported.current = report.match
    writeVia(client, 'scouting_field_seen', { p_event: eventId, p_match: report.match, p_via: report.via, p_key: /^20\d{2}[a-z0-9]{1,16}$/.test(eventKey ?? '') ? eventKey : null })
      .then(r => { if (!r.error && r.data) setPings(r.data) }, () => {})
  }, [client, eventId, eventKey, online, state, report.match, report.via, pings?.field_match])
  return { pings, setPings, state, report }
}

function PingSettings({ client, eventId, online, pings, setPings, state, report }) {
  const [meet, setMeet] = useState(pings?.meet_at ?? ''), [busy, setBusy] = useState(false), [msg, setMsg] = useState('')
  useEffect(() => { setMeet(pings?.meet_at ?? '') }, [pings?.meet_at])
  if (state === 'missing') return <p className="sc-help">Shift pings start when migration 0053 is pasted.</p>
  if (state !== 'live') return null
  async function save(args, done) {
    if (busy) return
    setBusy(true); setMsg('')
    try {
      const r = await writeVia(client, 'scouting_ping_settings_set', { p_event: eventId, p_on: null, p_lead: null, p_meet_at: null, ...args })
      if (r.error) throw r.error
      setPings(r.data); setMsg(done)
    } catch (e) { setMsg(e.message || 'Could not save the ping settings.') }
    finally { setBusy(false) }
  }
  const on = pings?.pings_on !== false
  const ahead = leadOf(pings?.ping_lead) === 1 ? '1 match' : `${leadOf(pings?.ping_lead)} matches`
  const followed = Number.isInteger(pings?.field_match) ? pings.field_match : null
  // A scouting manager's report is taken as sent (0053), so this one button
  // undoes a bad report that pushed the field too far ahead.
  const behind = followed !== null && Number.isInteger(report?.match) && report.match < followed ? report : null
  async function moveBack() {
    if (busy || !behind) return
    setBusy(true); setMsg('')
    try {
      const r = await writeVia(client, 'scouting_field_seen', { p_event: eventId, p_match: behind.match, p_via: behind.via ?? 'tba', p_key: null })
      if (r.error) throw r.error
      setPings(r.data); setMsg(`Pings follow Q${behind.match} again.`)
    } catch (e) { setMsg(e.message || 'Could not move the pings back.') }
    finally { setBusy(false) }
  }
  return <details className="sc-now-pings">
    <summary>Shift pings: {on ? `on, ${ahead} ahead` : 'off'}</summary>
    <p className="sc-help">Each scout gets a push {ahead} before their shift and one when it ends. It follows the field by itself{followed !== null ? `, now at Q${followed}` : ''}.</p>
    {behind && <p className="sc-help" role="status">The field shows Q{behind.match}, behind the Q{followed} the pings follow. <button type="button" disabled={busy || !online} onClick={moveBack}>Move pings back to Q{behind.match}</button></p>}
    <div className="sc-now-controls sc-ping-controls">
      <button type="button" disabled={busy || !online} aria-pressed={on} onClick={() => save({ p_on: !on }, on ? 'Pings are off.' : 'Pings are on.')}>{on ? 'Turn pings off' : 'Turn pings on'}</button>
      <label className="sc-ping-set">Ping ahead<select aria-label="Matches ahead to ping" value={leadOf(pings?.ping_lead)} disabled={busy || !online} onChange={e => save({ p_lead: Number(e.target.value) }, 'Saved.')}>{LEADS.map(n => <option key={n} value={n}>{n} {n === 1 ? 'match' : 'matches'}</option>)}</select></label>
      <label className="sc-ping-set sc-now-meet">Where scouts sit<input type="text" maxLength={120} value={meet} placeholder="Section 104, row 3" onChange={e => setMeet(e.target.value)} /></label>
      <button type="button" disabled={busy || !online || meet.trim() === (pings?.meet_at ?? '')} onClick={() => save({ p_meet_at: meet.trim() }, meet.trim() ? 'Saved where scouts sit.' : 'Cleared.')}>Save seat</button>
    </div>
    {msg && <p className="sc-help" role="status">{msg}</p>}
  </details>
}

export default function ShiftNow({ client, store, uid, eventId, eventKey, records, manager, online, memberName, nameFor, schedule, queue }) {
  const ping = usePings({ client, eventId, eventKey, online, schedule, queue })
  const [seen, setSeen] = useState(readSeen)
  const [now, setNow] = useState(null), [state, setState] = useState('loading')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [setTo, setSetTo] = useState('')
  const alive = useRef(true)
  const load = useCallback(async () => {
    const cached = await store.getDraft(uid, eventId, DRAFT).catch(() => null)
    if (cached && alive.current) { setNow(cached); setState('cached') }
    if (!online) { if (alive.current && !cached) setState('offline'); return }
    const r = await client.rpc('scouting_now_get', { p_event: eventId })
    if (!alive.current) return
    if (r.error) { setState(isSchemaMissing(r.error) ? 'missing' : cached ? 'cached' : 'error'); if (!isSchemaMissing(r.error)) setError(r.error.message || 'Could not read the current match.'); return }
    setNow(r.data); setState('live'); setError('')
    await store.saveDraft(uid, eventId, DRAFT, r.data ?? null).catch(() => {})
  }, [client, store, uid, eventId, online])
  useEffect(() => {
    alive.current = true
    load().catch(() => { if (alive.current) setState('error') })
    const timer = online ? setInterval(() => load().catch(() => {}), 30000) : null
    return () => { alive.current = false; if (timer) clearInterval(timer) }
  }, [load, online])

  async function move(args) {
    if (busy) return
    setBusy(true); setError('')
    try {
      const r = await writeVia(client, 'scouting_now_set', { p_event: eventId, p_match: null, p_delta: null, p_block: null, ...args })
      if (r.error) throw r.error
      if (alive.current) { setNow(r.data); setState('live'); setSetTo('') }
      await store.saveDraft(uid, eventId, DRAFT, r.data).catch(() => {})
    } catch (e) { if (alive.current) setError(e.message || 'Could not move the current match.') }
    finally { if (alive.current) setBusy(false) }
  }

  if (state === 'missing') return <section className="sc-card sc-now" aria-label="Current match"><span className="sc-eyebrow">Match-number shifts</span><p className="sc-help">The shared current match starts when migration 0030 is pasted. Assignments still work by match.</p></section>
  const { match: field, via } = liveField(schedule, queue)
  const { match: current, source } = effectiveNow(Number.isInteger(now?.match_number) ? now.match_number : null, field)
  const setValue = setTo === '' ? null : Number(setTo)
  const setTooLow = field !== null && Number.isInteger(setValue) && setValue < field
  const size = now?.block_size ?? DEFAULT_BLOCK
  const shift = current ? onShift(records, current, size) : { block: null, scouts: [], supers: [] }
  const mine = upNext(records, uid, current ?? 0)
  const names = list => list.map(s => `${memberName(s.id)} (${s.count})`).join(', ')
  const lead = leadOf(ping.pings?.ping_lead)
  const notices = current && ping.pings?.pings_on !== false ? duePings(records, uid, current, lead).filter(d => !seen[`${eventId}:${d.key}`]) : []
  const dismiss = key => { const next = { ...readSeen(), [`${eventId}:${key}`]: Date.now() }; writeSeen(next); setSeen(next) }
  return <section className="sc-card sc-now" aria-label="Current match">
    <div className="sc-now-head">
      <div><span className="sc-eyebrow">Now on the field</span><div className="sc-now-match" aria-live="polite">{current ? `Q${current}` : 'Not started'}</div><span className={`sc-now-source sc-now-source-${source ?? 'none'}`}>{source === 'field' ? (via === 'nexus' ? <>Automatic, from the field queue (<a href="https://frc.nexus" target="_blank" rel="noreferrer">Nexus</a>){Number.isInteger(queue?.nowQueuing) && queue.nowQueuing > current ? `, Q${queue.nowQueuing} queuing` : ''}</> : 'Automatic, from The Blue Alliance') : source === 'lead' ? (field !== null ? `Set by a lead, ahead of the field (Q${field})` : 'Set by a lead') : schedule?.length ? 'Starts by itself when the first score posts' : 'Set by a lead once matches start'}</span></div>
      <div className="sc-now-block"><span className="sc-eyebrow">Shift</span><strong>{shift.block ? shift.block.label : `Blocks of ${size}`}</strong></div>
    </div>
    {notices.map(d => { const t = pingText(d.kind, d.shift, { now: current, lead, meetAt: ping.pings?.meet_at, schedule, nameFor, next: d.next }); return <div key={d.key} className={`sc-now-ping sc-now-ping-${d.kind}`} role="status"><div><strong>{t.title}</strong><p>{t.body}</p></div><button type="button" onClick={() => dismiss(d.key)} aria-label={`Dismiss: ${t.title}`}>Got it</button></div> })}
    {mine ? <p className={`sc-now-you${mine.inMatches <= 2 ? ' sc-now-soon' : ''}`} role="status">{upNextText(mine)}{mine.role === 'super' ? ` · super scout, ${mine.rows[0].payload?.alliance ?? ''} alliance` : ` · team ${mine.rows.map(r => r.team_number).join(', ')}${nameFor?.(mine.rows[0].team_number) ? ` ${nameFor(mine.rows[0].team_number)}` : ''}`}</p>
      : <p className="sc-help">{records.some(r => r.kind === 'assignment' && r.payload?.assignee === uid && r.payload?.status !== 'cancelled' && matchNumber(r.match_key) !== null) ? 'Your assigned matches are done.' : 'No numbered assignments for you yet.'}</p>}
    {shift.block && <div className="sc-now-shift"><p><span className="sc-eyebrow">On shift</span> {shift.scouts.length ? names(shift.scouts) : 'No robot scouts assigned in this block.'}</p>{shift.supers.length > 0 && <p><span className="sc-eyebrow">Super scouts</span> {names(shift.supers)}</p>}</div>}
    {manager && <div className="sc-now-controls">
      <button type="button" disabled={busy || !online || !current || source !== 'lead'} title={source === 'field' ? 'The field already scored the matches before this one.' : undefined} onClick={() => move({ p_match: nextNow(current, { delta: -1 }) })} aria-label="Back one match">−1</button>
      <button type="button" className="sc-primary" disabled={busy || !online} onClick={() => move({ p_match: nextNow(current, { delta: 1 }) })} aria-label="Next match">+1 match</button>
      <label className="sc-now-set">Set<input inputMode="numeric" type="number" min={field ?? 0} max="999" value={setTo} placeholder={current ? String(current) : '1'} onChange={e => setSetTo(e.target.value)} /></label>
      <button type="button" disabled={busy || !online || setTo === '' || !Number.isInteger(setValue) || setTooLow} onClick={() => move({ p_match: nextNow(current, { set: setValue }) })}>Set match</button>
      {source === 'lead' && field !== null && <button type="button" disabled={busy || !online} onClick={() => move({ p_match: field })}>Follow the field</button>}
      <label className="sc-now-set">Block<select aria-label="Shift block size" value={size} disabled={busy || !online} onChange={e => move({ p_block: Number(e.target.value) })}>{BLOCKS.map(n => <option key={n} value={n}>{n} matches</option>)}</select></label>
    </div>}
    {manager && <PingSettings client={client} eventId={eventId} online={online} {...ping} />}
    {manager && setTooLow && <p className="sc-help" role="status">Q{field} is the first match without a score, so the panel cannot go earlier than that.</p>}
    {state === 'cached' && <p className="sc-help">Saved copy{now?.updated_at ? ` from ${new Date(now.updated_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}. Reconnect for the live match.</p>}
    {error && <p role="alert" className="sc-error">{error}</p>}
  </section>
}
