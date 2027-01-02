import ReadAge from './ReadAge'
import { useState, useEffect, useCallback, useRef } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from './supabase'
import { writeVia } from './writeVia'
import { fmtTime, fmtDay, SHOP_OPEN_KINDS } from './shopStatus'
import { fetchAllRows, pagedRead } from './fetchAllRows'
import { visiblePoll } from './visiblePoll'
import { isoToZoned, zonedToIso } from './eventHub'
import { displayName } from './names'
import { eventDayKeys, isMultiDay } from './eventDays'
import {
  rolesFrom, canCreateEvents, canEditEvent, canSetMandatory, editableSeriesEvents,
  silentlyRefused, eventWriteMessage, loadMyCapabilities,
} from './permissions'
import './SchedulePage.css'

const KINDS = ['build', 'meeting', 'competition', 'potluck', 'outreach', 'volunteering', 'training', 'other']
const VIEWS = [['month', 'Month'], ['agenda', 'Agenda']]
const RESPONSES = [['going', 'Going'], ['maybe', 'Maybe'], ['declined', "Can't go"]]
// An update/delete RLS filtered out (0 rows, no error) -- e.g. the member's
// calendar permission was revoked while this page was open.
const REFUSED_MSG = 'That change was not saved: you can only edit or delete events you added yourself. Ask an admin if this looks wrong.'
// 0 = Sunday … 6 = Saturday (matches Date.getDay()).
const WEEKDAYS = [[0, 'Sun'], [1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat']]
const blankForm = () => ({
  title: '', kind: 'build', start: '', end: '', location: '', notes: '',
  rsvp_enabled: false, capacity: '', mandatory: false, official: true,
  repeat: false, repeatDays: [], repeatUntil: '',
})

// The editor and the calendar both use the shop's wall clock, even away.
function toLocalInput(iso) {
  const { date, time } = isoToZoned(iso)
  return iso ? date + 'T' + time : ''
}
function toInstant(input) {
  return zonedToIso(...input.split('T'))
}
// Short date for a multi-day event's time cell (Oct 30).
function fmtShort(iso) {
  return new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric' })
}
// LA calendar day key, for grouping.
function dayKey(iso) {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
}

// ── Calendar-date helpers (for the Month grid) ──
// Days are handled as 'YYYY-MM-DD' keys (same shape dayKey produces, in LA time).
// Date math runs through UTC so it never drifts on DST — these only ever produce
// day keys + weekday indices, which are pure calendar facts.
function todayKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
}
function keyToUTC(key) {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
function utcToKey(dt) {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}
function addDays(key, n) { const dt = keyToUTC(key); dt.setUTCDate(dt.getUTCDate() + n); return utcToKey(dt) }
function addMonths(key, n) { const dt = keyToUTC(key); dt.setUTCDate(1); dt.setUTCMonth(dt.getUTCMonth() + n); return utcToKey(dt) }
function firstOfMonth(key) { return key.slice(0, 7) + '-01' }
// Format a calendar key for display (formatted in UTC so the key's date is exact).
function fmtKeyDay(key) {
  return keyToUTC(key).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}
function fmtMonth(key) {
  return keyToUTC(key).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

export default function SchedulePage({ session, hasRole }) {
  const isStaff = hasRole('mentor') || hasRole('lead') || hasRole('admin')
  // Announcing on Discord is admin only (decision 35).
  const isAdmin = hasRole('admin')
  // Calendar permissions (supabase/migrations/0004_member_permissions.sql):
  // staff by role, or a member an admin granted 'events.create' on the roster.
  // The lookup failing -- including 0004 not applied yet -- means no grant,
  // which is exactly how this page behaved before; staff never depend on it.
  const [caps, setCaps]       = useState([])
  const roles        = rolesFrom(hasRole)
  const canCreate    = canCreateEvents(roles, caps)
  const canMandatory = canSetMandatory(roles)
  // Whether a meeting counts for standing: staff only, and only once 0064 is
  // applied (before it the column is absent and the switch is not shown).
  const canSetOfficial = (ev) => canMandatory && ev != null && 'official' in ev
  const canEdit      = ev => canEditEvent(ev, session.user, roles, caps)
  const [events, setEvents]   = useState(null)
  const [signups, setSignups] = useState([])
  const [jobDues, setJobDues] = useState([]) // jobs with a due_date, surfaced read-only on the calendar
  const [expanded, setExpanded] = useState(() => new Set())
  const [itemDraft, setItemDraft] = useState({}) // event_id -> bringing text
  const [showPast, setShowPast] = useState(false)
  const [editing, setEditing] = useState(null) // null | 'new' | event id
  const [editScope, setEditScope] = useState('one') // 'one' | 'series' (when editing a series event)
  const [confirmDel, setConfirmDel] = useState(null) // event pending delete confirmation
  const [form, setForm]       = useState(blankForm())
  const [saving, setSaving]   = useState(false)
  const [error, setError]     = useState('')
  // Agenda on a phone, Month above (decision draft R's default): the month
  // grid's cells are about 45px wide at 375 and clip every event title.
  const [view, setView]       = useState(() => (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches ? 'agenda' : 'month')) // 'agenda' | 'month' (in-memory only)
  const [myOnly, setMyOnly]   = useState(false)
  const [monthAnchor, setMonthAnchor] = useState(() => firstOfMonth(todayKey()))
  const [selectedDay, setSelectedDay] = useState(() => todayKey()) // day shown below the month grid

  const latest = useRef(0)
  const [readAt, setReadAt] = useState(null)
  const [readError, setReadError] = useState('')
  const [responding, setResponding] = useState(null)
  const load = useCallback(async () => {
    const request = ++latest.current
    const [{ data: evData, error: e1 }, { data: suData, error: e2 }, { data: jbData, error: e3 }] = await Promise.all([
      fetchAllRows(() => supabase.from('events').select('*').order('starts_at').order('id')),
      fetchAllRows(() => supabase.from('event_signups').select('event_id, member_id, response, item, profiles(full_name, nickname)')
        .order('event_id').order('member_id')),
      // Job due dates — read-only surfacing on the calendar (this page never edits jobs).
      pagedRead(() => supabase.from('tasks').select('id, title, due_date, status').not('due_date', 'is', null)),
    ])
    if (request !== latest.current) return
    if (e1 || e2) { setReadError('Could not refresh the schedule. Trying again soon.'); return }
    setReadError(e3 ? 'Could not load job deadlines.' : '')
    setReadAt(Date.now())
    setEvents(evData ?? [])
    setSignups(suData ?? [])
    if (!e3) setJobDues(jbData ?? [])
  }, [])

  const myId = session.user.id
  const mySignup = (evId) => signups.find(s => s.event_id === evId && s.member_id === myId)

  function toggleExpand(ev) {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(ev.id)) next.delete(ev.id)
      else { next.add(ev.id); setItemDraft(d => ({ ...d, [ev.id]: mySignup(ev.id)?.item ?? '' })) }
      return next
    })
  }

  async function upsertSignup(ev, patch) {
    const mine = mySignup(ev.id)
    const row = {
      event_id: ev.id, member_id: myId,
      response: patch.response ?? mine?.response ?? 'going',
      item: 'item' in patch ? (patch.item || null) : (mine?.item ?? null),
      updated_at: new Date().toISOString(),
    }
    setResponding(ev.id)
    setError('')
    const { error: err } = await writeVia(supabase, 'event_rsvp', { p_event: ev.id, p_response: row.response, p_item: row.item },
      { table: 'event_signups', op: 'upsert', values: row, options: { onConflict: 'event_id,member_id' } })
    if (err) setError(err.message)
    await load()
    setResponding(null)
  }

  async function clearSignup(ev) {
    setResponding(ev.id)
    setError('')
    const { error: err } = await writeVia(supabase, 'event_clear_response', { p_event: ev.id },
      { table: 'event_signups', op: 'delete', match: { event_id: ev.id, member_id: myId } })
    if (err) setError(err.message)
    await load()
    setResponding(null)
  }

  useEffect(() => { load(); return visiblePoll(load, 30000) }, [load])

  useEffect(() => {
    let live = true
    loadMyCapabilities(supabase, session.user.id).then(r => { if (live) setCaps(r.capabilities) })
    return () => { live = false }
  }, [session.user.id])

  function openNew() { setForm(blankForm()); setEditing('new'); setError('') }
  function openEdit(ev) {
    setForm({
      title: ev.title, kind: ev.kind,
      start: toLocalInput(ev.starts_at), end: toLocalInput(ev.ends_at),
      location: ev.location || '', notes: ev.notes || '',
      rsvp_enabled: !!ev.rsvp_enabled, capacity: ev.capacity ?? '', mandatory: !!ev.mandatory,
      official: ev.official !== false,
    })
    setEditing(ev.id); setEditScope('one'); setError('')
  }

  async function save(e) {
    e.preventDefault()
    if (!form.start || !form.end) { setError('Start and end are required'); return }
    const starts_at = toInstant(form.start)
    const ends_at   = toInstant(form.end)
    if (toLocalInput(starts_at) !== form.start || toLocalInput(ends_at) !== form.end) {
      setError('Choose a time that exists in Los Angeles.'); return
    }
    if (new Date(ends_at) < new Date(starts_at)) { setError('End must be after start'); return }
    setSaving(true); setError('')
    const capNum = parseInt(form.capacity, 10)
    const payload = {
      title: form.title.trim(), kind: form.kind, starts_at, ends_at,
      location: form.location.trim() || null, notes: form.notes.trim() || null,
      rsvp_enabled: form.rsvp_enabled,
      capacity: form.rsvp_enabled && Number.isFinite(capNum) && capNum > 0 ? capNum : null,
      // Staff only; RLS refuses a mandatory row from anyone else.
      mandatory: canMandatory ? form.mandatory : false,
    }

    // Bulk create: one submission → the same time block on every selected
    // weekday from the start date through the repeat-until date (new only).
    if (editing === 'new' && form.repeat) {
      if (form.repeatDays.length === 0 || !form.repeatUntil) {
        setSaving(false); setError('Pick at least one weekday and a repeat-until date'); return
      }
      const durationMs = Date.parse(ends_at) - Date.parse(starts_at)
      const first = form.start.slice(0, 10)
      if (form.repeatUntil < first) { setSaving(false); setError('Repeat-until must be on or after the start date'); return }

      const rows = []
      for (let day = first; day <= form.repeatUntil; day = addDays(day, 1)) {
        if (form.repeatDays.includes(keyToUTC(day).getUTCDay())) {
          const s = new Date(zonedToIso(day, form.start.slice(11)))
          const e2 = new Date(s.getTime() + durationMs)
          rows.push({ ...payload, starts_at: s.toISOString(), ends_at: e2.toISOString(), created_by: session.user.id })
        }
      }
      if (rows.length === 0) { setSaving(false); setError('No selected weekdays fall in that date range'); return }

      // Tie a real multi-day batch together as a series so it can be edited /
      // deleted as a group. A single-day result stays a standalone event.
      if (rows.length > 1) {
        const seriesId = crypto.randomUUID()
        for (const r of rows) r.series_id = seriesId
      }

      const { error: bulkErr } = await writeVia(supabase, 'schedule_create_events', { p_events: rows },
        { table: 'events', op: 'insert', values: rows })
      setSaving(false)
      if (bulkErr) { setError(eventWriteMessage(bulkErr)); return }
      setEditing(null); load()
      return
    }

    // Editing a whole series: apply the field changes to every event in it, and
    // shift each one to the new time-of-day while keeping its own date.
    const editingEvent = editing !== 'new' ? events.find(ev => ev.id === editing) : null
    if (editingEvent?.series_id && editScope === 'series') {
      const durationMs = Date.parse(ends_at) - Date.parse(starts_at)
      const fields = {
        title: payload.title, kind: payload.kind, location: payload.location,
        notes: payload.notes, rsvp_enabled: payload.rsvp_enabled, capacity: payload.capacity,
        mandatory: payload.mandatory,
        updated_at: new Date().toISOString(),
      }
      // Staff: the whole series. A permission holder: only the rows they added,
      // which is all RLS would change anyway.
      const sibs = editableSeriesEvents(events, editingEvent.series_id, session.user, roles, caps)
      const times = sibs.map(sib => {
        const s = new Date(zonedToIso(dayKey(sib.starts_at), form.start.slice(11)))
        const e2 = new Date(s.getTime() + durationMs)
        return { id: sib.id, starts_at: s.toISOString(), ends_at: e2.toISOString() }
      })
      // schedule_update_series (0019) answers the ids it changed. Before it is
      // pasted, the page's own updates run, one per event, as before.
      const res = await writeVia(supabase, 'schedule_update_series', {
        p_title: fields.title, p_kind: fields.kind, p_location: fields.location, p_notes: fields.notes,
        p_rsvp_enabled: fields.rsvp_enabled, p_capacity: fields.capacity, p_mandatory: fields.mandatory, p_times: times,
      }, {
        steps: times.map(t => ({ table: 'events', op: 'update', values: { ...fields, starts_at: t.starts_at, ends_at: t.ends_at },
          eq: { id: t.id }, select: isStaff ? undefined : 'id', keepGoing: true })),
        result: (ctx) => ctx.results.flatMap(r => (Array.isArray(r?.data) ? r.data : [])),
      })
      setSaving(false)
      if (res.error) { setError(eventWriteMessage(res.error)); return }
      // A permission holder only: an event the server did not change was refused.
      // Set AFTER the reload: a successful load() clears the banner.
      const changed = new Set((Array.isArray(res.data) ? res.data : []).map(r => r.id))
      if (!isStaff && times.some(t => !changed.has(t.id))) { setEditing(null); await load(); setError(REFUSED_MSG); return }
      setEditing(null); load()
      return
    }

    // Staff never read the changed ids back, so their answer carries none
    // (silentlyRefused reads an empty list as a refusal).
    const staffShape = (r) => (isStaff ? { ...r, data: null } : r)
    const res = editing === 'new'
      ? await writeVia(supabase, 'schedule_create_event', {
        p_title: payload.title, p_kind: payload.kind, p_starts_at: payload.starts_at, p_ends_at: payload.ends_at,
        p_location: payload.location, p_notes: payload.notes, p_rsvp_enabled: payload.rsvp_enabled,
        p_capacity: payload.capacity, p_mandatory: payload.mandatory,
      }, { table: 'events', op: 'insert', values: { ...payload, created_by: session.user.id } }).then(r => ({ ...r, data: null }))
      : staffShape(await writeVia(supabase, 'schedule_update_event', {
        p_event: editing, p_title: payload.title, p_kind: payload.kind, p_starts_at: payload.starts_at, p_ends_at: payload.ends_at,
        p_location: payload.location, p_notes: payload.notes, p_rsvp_enabled: payload.rsvp_enabled,
        p_capacity: payload.capacity, p_mandatory: payload.mandatory,
      }, { table: 'events', op: 'update', values: { ...payload, updated_at: new Date().toISOString() }, eq: { id: editing },
        select: isStaff ? undefined : 'id' }))
    if (!res.error && !silentlyRefused(res) && editingEvent && canSetOfficial(editingEvent)
        && payload.kind === 'meeting' && form.official !== (editingEvent.official !== false)) {
      // An unofficial meeting counts for no one's standing (0064). Staff only.
      const off = await writeVia(supabase, 'staff_set_meeting_official', { p_event: editing, p_official: form.official },
        { table: 'events', op: 'update', values: { official: form.official }, eq: { id: editing } })
      if (off.error) { setSaving(false); setError(eventWriteMessage(off.error)); return }
    }
    setSaving(false)
    if (res.error) { setError(eventWriteMessage(res.error)); return }
    if (silentlyRefused(res)) { setEditing(null); await load(); setError(REFUSED_MSG); return }
    setEditing(null); load()
  }

  // Standalone events confirm-then-delete; series events get a one-vs-series choice.
  function remove(ev) { setConfirmDel(ev) }
  async function doDelete(ev, scope) {
    const sel = isStaff ? undefined : 'id'
    const raw = scope === 'series'
      ? await writeVia(supabase, 'schedule_delete_series', { p_series: ev.series_id },
        { table: 'events', op: 'delete', eq: { series_id: ev.series_id }, select: sel })
      : await writeVia(supabase, 'schedule_delete_event', { p_event: ev.id },
        { table: 'events', op: 'delete', eq: { id: ev.id }, select: sel })
    // Staff never read the removed ids back (silentlyRefused reads an empty list as a refusal).
    const res = isStaff ? { ...raw, data: null } : raw
    setConfirmDel(null)
    if (res.error) { setError(eventWriteMessage(res.error)); return }
    await load()
    if (silentlyRefused(res)) setError(REFUSED_MSG) // after load(), which clears the banner
  }

  if (events === null) {
    if (readError) return <div className="sch-wrap"><h1 className="sch-title">Schedule</h1><p className="sch-error" role="alert">{readError}</p><button className="sch-rsvp-btn sch-retry" onClick={load}>Try again</button></div>
    return <div className="sch-wrap sch-loading"><div className="sch-spinner" role="status" aria-label="Loading schedule" /></div>
  }

  const now = new Date()
  const tKey = todayKey()
  // "My events": events I've RSVP'd going to, plus every shop-open (build) session.
  const goingIds = new Set(signups.filter(s => s.member_id === myId && s.response === 'going').map(s => s.event_id))
  const mineEvent = ev => SHOP_OPEN_KINDS.includes(ev.kind) || goingIds.has(ev.id)
  const passMine = ev => !myOnly || mineEvent(ev)
  // Capacity helper for chips/badges (matches the agenda's own full logic).
  const goingCount = ev => signups.filter(s => s.event_id === ev.id && s.response === 'going').length
  const isFull = ev => ev.rsvp_enabled && ev.capacity != null && goingCount(ev) >= ev.capacity

  // Group a list of events by LA calendar day, ascending (events arrive sorted).
  function buildGroups(list) {
    const gs = []
    for (const ev of list) {
      // A multi-day event (a competition) is listed under every day it covers.
      for (const key of eventDayKeys(ev)) {
        let grp = gs.find(g => g.key === key)
        if (!grp) { grp = { key, label: fmtDay(key + 'T19:00:00Z'), items: [] }; gs.push(grp) }
        grp.items.push(ev)
      }
    }
    return gs.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  }

  // One event row — reused by the agenda and the month day panel
  // so RSVP behavior stays identical everywhere.
  function renderEvent(ev) {
    const evSignups = signups.filter(s => s.event_id === ev.id)
    const going = evSignups.filter(s => s.response === 'going')
    const maybe = evSignups.filter(s => s.response === 'maybe')
    const mine = mySignup(ev.id)
    const open = expanded.has(ev.id)
    const cap = ev.capacity
    const full = cap != null && going.length >= cap
    const nameOf = s => (s.member_id === myId ? 'You' : displayName(s.profiles))
    return (
      <li key={ev.id} className="sch-event">
        <div className="sch-event-row">
          <div className="sch-event-time hud-mono">
            {isMultiDay(ev)
              ? <>{fmtShort(ev.starts_at)} {fmtTime(ev.starts_at)}<span className="sch-event-dash">–</span>{fmtShort(ev.ends_at)} {fmtTime(ev.ends_at)}</>
              : <>{fmtTime(ev.starts_at)}<span className="sch-event-dash">–</span>{fmtTime(ev.ends_at)}</>}
          </div>
          <div className="sch-event-main">
            <div className="sch-event-head">
              <span className={`sch-kind sch-kind-${ev.kind}`}>{ev.kind}</span>
              <span className="sch-event-title">{ev.title}</span>
              {ev.series_id && <span className="sch-series-tag" title="Part of a recurring series">series</span>}
              {ev.mandatory && <span className="sch-mandatory-tag" title="Mandatory — all active members reminded">mandatory</span>}
              {ev.kind === 'meeting' && ev.official === false && <span className="sch-series-tag" title="Not official: does not count toward the 80% meeting rule">not counted</span>}
              {full && <span className="sch-full-tag">FULL</span>}
            </div>
            {ev.location && <span className="sch-event-loc hud-mono">@ {ev.location}</span>}
            {ev.notes && <p className="sch-event-notes">{ev.notes}</p>}
            {ev.rsvp_enabled && (
              <button className="sch-rsvp-toggle" onClick={() => toggleExpand(ev)} aria-expanded={open}>
                <span className="hud-tnum">{going.length}</span> going
                {cap != null && <span className="sch-rsvp-cap">{` · ${going.length} of ${cap}${full ? ' · FULL' : ''}`}</span>}
                {mine && <span className="sch-rsvp-mine"> · {mine.response === 'declined' ? "you can't go" : `you're ${mine.response}`}</span>}
                <span className={`sch-rsvp-caret${open ? ' open' : ''}`}>▸</span>
              </button>
            )}
          </div>
          {(canEdit(ev) || isAdmin) && (
            <div className="sch-event-actions">
              {canEdit(ev) && <button className="sch-edit" onClick={() => openEdit(ev)}>Edit</button>}
              {canEdit(ev) && <button className="sch-del" onClick={() => remove(ev)}>Delete</button>}
              {isAdmin && <Link className="sch-edit sch-announce" to={`/announce?event=${ev.id}`} data-testid="sch-announce">Announce</Link>}
            </div>
          )}
        </div>

        {ev.rsvp_enabled && open && (
          <div className="sch-rsvp">
            <div className="sch-rsvp-controls">
              {RESPONSES.map(([val, label]) => (
                <button key={val}
                  className={`sch-rsvp-btn${mine?.response === val ? ' on' : ''}`}
                  disabled={responding !== null} onClick={() => upsertSignup(ev, { response: val })}
                >{label}</button>
              ))}
              {mine && <button className="sch-rsvp-clear" disabled={responding !== null} onClick={() => clearSignup(ev)}>Clear</button>}
            </div>

            {mine && mine.response !== 'declined' && (
              <div className="sch-rsvp-item">
                <input className="sch-input" placeholder="Bringing… (optional)"
                  value={itemDraft[ev.id] ?? ''}
                  onChange={e => setItemDraft(d => ({ ...d, [ev.id]: e.target.value }))} />
                <button className="sch-save sch-rsvp-item-save"
                  disabled={responding !== null} onClick={() => upsertSignup(ev, { item: (itemDraft[ev.id] ?? '').trim() })}>Save</button>
              </div>
            )}

            {full && <p className="sch-rsvp-warn">This event is at capacity ({cap}). You can still RSVP — capacity is a guide.</p>}

            {going.length === 0
              ? <p className="sch-rsvp-none">No one's going yet.</p>
              : <ul className="sch-rsvp-list">
                  {going.map(s => (
                    <li key={s.member_id} className="sch-rsvp-attendee">
                      <span className="sch-rsvp-name">{nameOf(s)}</span>
                      {s.item && <span className="sch-rsvp-bringing hud-mono">{s.item}</span>}
                    </li>
                  ))}
                </ul>}
            {maybe.length > 0 && (
              <p className="sch-rsvp-maybe hud-mono">Maybe: {maybe.map(nameOf).join(', ')}</p>
            )}
          </div>
        )}
      </li>
    )
  }

  function renderDayGroup(g) {
    return (
      <section key={g.key} className="sch-day">
        <h2 className="sch-day-title">{g.label}</h2>
        <ul className="sch-list">{g.items.map(renderEvent)}</ul>
      </section>
    )
  }

  // ── Agenda ──
  const agendaGroups = buildGroups(events.filter(ev => (showPast || new Date(ev.ends_at) > now) && passMine(ev)))
  const pastCount = events.length - events.filter(ev => new Date(ev.ends_at) > now).length

  // Job due dates by calendar day (due_date is already a 'YYYY-MM-DD' day key).
  // Overdue = due before today and not yet completed.
  const jobOverdue = j => j.due_date < tKey && j.status !== 'completed'
  const jobDueByDay = {}
  for (const j of jobDues) (jobDueByDay[j.due_date] ||= []).push(j)

  // ── Month grid (LA calendar days) ──
  const evByDay = {}
  for (const ev of events) { if (passMine(ev)) for (const k of eventDayKeys(ev)) (evByDay[k] ||= []).push(ev) }
  const [mY, mM] = monthAnchor.split('-').map(Number)
  const firstWeekday = keyToUTC(monthAnchor).getUTCDay()
  const daysInMonth = new Date(Date.UTC(mY, mM, 0)).getUTCDate()
  const gridStart = addDays(monthAnchor, -firstWeekday)
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7
  const monthCells = Array.from({ length: cellCount }, (_, i) => {
    const key = addDays(gridStart, i)
    return {
      key,
      inMonth: key.slice(0, 7) === monthAnchor.slice(0, 7),
      events: evByDay[key] ?? [],
      jobs: jobDueByDay[key] ?? [],
    }
  })


  // ── Conflict detection for the form (overlap: new.start < other.end && new.end > other.start) ──
  const conflicts = (() => {
    if (editing === null || !form.start || !form.end) return []
    const s = new Date(toInstant(form.start)), e = new Date(toInstant(form.end))
    if (!(e > s)) return []
    return events.filter(ev => ev.id !== editing && s < new Date(ev.ends_at) && e > new Date(ev.starts_at))
  })()

  const editingEvent = editing && editing !== 'new' ? events.find(e => e.id === editing) : null
  // Counted as what this member can change: the whole series for staff, only
  // their own rows for a permission holder (RLS skips the rest silently).
  const editingSeriesCount = editingEvent?.series_id
    ? editableSeriesEvents(events, editingEvent.series_id, session.user, roles, caps).length : 0
  const seriesCountOf = ev => ev.series_id
    ? editableSeriesEvents(events, ev.series_id, session.user, roles, caps).length : 0

  return (
    <div className="sch-wrap">
      <div className="sch-body">
        <header className="sch-head">
          <h1 className="sch-title">Schedule</h1>
          <div className="sch-viewtabs" role="tablist" data-tour="schedule-view">
            {VIEWS.map(([v, label]) => (
              <button key={v} type="button" role="tab" aria-selected={view === v}
                className={`sch-viewtab${view === v ? ' on' : ''}`} onClick={() => setView(v)}>{label}</button>
            ))}
          </div>
          {canCreate && editing === null && (
            <button className="sch-new-btn" onClick={openNew}>+ New event</button>
          )}
        </header>
        {/* Trips and rosters for every member (ledger 0017): they left the
            account menu, and a competition is something on the schedule. */}
        {!(hasRole('parent') && !['mentor', 'lead', 'admin'].some(hasRole)) && (
          <nav className="sch-jump" aria-label="Events">
            <Link to="/trips" className="sch-jump-link">Trips <span>carpool and food</span></Link>
            <Link to="/rosters" className="sch-jump-link">Event rosters <span>who goes, in what role</span></Link>
          </nav>
        )}

        <small><ReadAge at={readAt} label="Updated" /></small>
        {readError && <p className="sch-error" role="alert">{readError} <button className="sch-rsvp-btn sch-retry" onClick={load}>Try again</button></p>}
        {error && <p className="sch-error" onClick={() => setError('')}>{error}</p>}

        {confirmDel && (
          <div className="sch-confirm">
            <span className="sch-confirm-text">Delete “{confirmDel.title}”?</span>
            <div className="sch-confirm-btns">
              {confirmDel.series_id ? (
                <>
                  <button className="sch-del" onClick={() => doDelete(confirmDel, 'one')}>This event only</button>
                  <button className="sch-del" onClick={() => doDelete(confirmDel, 'series')}>Whole series ({seriesCountOf(confirmDel)})</button>
                </>
              ) : (
                <button className="sch-del" onClick={() => doDelete(confirmDel, 'one')}>Delete</button>
              )}
              <button className="sch-cancel" onClick={() => setConfirmDel(null)}>Cancel</button>
            </div>
          </div>
        )}

        {canCreate && editing !== null && (
          <form className="sch-form" onSubmit={save}>
            <h2 className="sch-form-title">{editing === 'new' ? 'New event' : 'Edit event'}</h2>
            {!isStaff && (
              <p className="sch-holder-note">
                You can add events, and edit or delete the ones you added. Only staff can make an event mandatory.
              </p>
            )}

            {editingEvent?.series_id && (
              <div className="sch-scope">
                <span className="sch-label">Apply changes to</span>
                <div className="sch-scope-opts">
                  <label className={`sch-scope-opt${editScope === 'one' ? ' on' : ''}`}>
                    <input type="radio" name="editscope" checked={editScope === 'one'}
                      onChange={() => setEditScope('one')} />
                    This event only
                  </label>
                  <label className={`sch-scope-opt${editScope === 'series' ? ' on' : ''}`}>
                    <input type="radio" name="editscope" checked={editScope === 'series'}
                      onChange={() => setEditScope('series')} />
                    Whole series ({editingSeriesCount})
                  </label>
                </div>
                {editScope === 'series' && (
                  <p className="sch-scope-hint">Title, kind, location, notes, RSVP, and the time block apply to all {editingSeriesCount} events; each keeps its own day.</p>
                )}
              </div>
            )}

            <label className="sch-field">
              <span className="sch-label">Title</span>
              <input className="sch-input" value={form.title} required
                onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder="Build session" />
            </label>
            <div className="sch-field-row">
              <label className="sch-field">
                <span className="sch-label">Kind</span>
                <select className="sch-input" value={form.kind}
                  onChange={e => setForm(f => ({ ...f, kind: e.target.value }))}>
                  {KINDS.map(k => <option key={k} value={k}>{k}</option>)}
                </select>
              </label>
              <label className="sch-field">
                <span className="sch-label">Location</span>
                <input className="sch-input" value={form.location}
                  onChange={e => setForm(f => ({ ...f, location: e.target.value }))} placeholder="Shop" />
              </label>
            </div>
            <div className="sch-field-row">
              <label className="sch-field">
                <span className="sch-label">Start</span>
                <input className="sch-input" type="datetime-local" value={form.start} required
                  onChange={e => setForm(f => ({ ...f, start: e.target.value }))} />
              </label>
              <label className="sch-field">
                <span className="sch-label">End</span>
                <input className="sch-input" type="datetime-local" value={form.end} required
                  onChange={e => setForm(f => ({ ...f, end: e.target.value }))} />
              </label>
            </div>
            {conflicts.length > 0 && (
              <div className="sch-conflict">
                ⚠ Overlaps {conflicts.length === 1 ? '' : `${conflicts.length} events: `}
                {conflicts.map((c, i) => (
                  <span key={c.id}>{i > 0 ? ', ' : ''}<strong>{c.title}</strong> ({fmtTime(c.starts_at)}–{fmtTime(c.ends_at)})</span>
                ))}
                . You can still save.
              </div>
            )}
            {editing === 'new' && (
              <div className="sch-repeat">
                <label className="sch-toggle">
                  <input type="checkbox" checked={form.repeat}
                    onChange={e => setForm(f => {
                      // Pre-select the start day's weekday when turning repeat on.
                      const startDay = f.start ? keyToUTC(f.start.slice(0, 10)).getUTCDay() : null
                      return {
                        ...f, repeat: e.target.checked,
                        repeatDays: e.target.checked && f.repeatDays.length === 0 && startDay != null
                          ? [startDay] : f.repeatDays,
                      }
                    })} />
                  <span className="sch-label">Repeat on multiple days</span>
                </label>
                {form.repeat && (
                  <div className="sch-repeat-body">
                    <div className="sch-weekdays">
                      {WEEKDAYS.map(([n, label]) => (
                        <button key={n} type="button"
                          className={`sch-weekday${form.repeatDays.includes(n) ? ' on' : ''}`}
                          onClick={() => setForm(f => ({
                            ...f,
                            repeatDays: f.repeatDays.includes(n)
                              ? f.repeatDays.filter(d => d !== n)
                              : [...f.repeatDays, n],
                          }))}
                        >{label}</button>
                      ))}
                    </div>
                    <label className="sch-field sch-repeat-until">
                      <span className="sch-label">Repeat until</span>
                      <input className="sch-input" type="date" value={form.repeatUntil}
                        onChange={e => setForm(f => ({ ...f, repeatUntil: e.target.value }))} />
                    </label>
                    <p className="sch-repeat-hint">Uses the start/end time above as the block for each day.</p>
                  </div>
                )}
              </div>
            )}

            <label className="sch-field">
              <span className="sch-label">Notes <span className="sch-optional">(optional)</span></span>
              <textarea className="sch-input sch-textarea" value={form.notes} rows={2}
                onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
            </label>
            <div className="sch-field-row sch-rsvp-fields">
              <label className="sch-toggle">
                <input type="checkbox" checked={form.rsvp_enabled}
                  onChange={e => setForm(f => ({ ...f, rsvp_enabled: e.target.checked }))} />
                <span className="sch-label">Enable RSVP</span>
              </label>
              {form.rsvp_enabled && (
                <label className="sch-field sch-cap-field">
                  <span className="sch-label">Capacity <span className="sch-optional">(optional)</span></span>
                  <input className="sch-input" type="number" min="1" value={form.capacity}
                    onChange={e => setForm(f => ({ ...f, capacity: e.target.value }))} placeholder="e.g. 30" />
                </label>
              )}
            </div>
            {canMandatory && (
              <div className="sch-field">
                <label className="sch-toggle">
                  <input type="checkbox" checked={form.mandatory}
                    onChange={e => setForm(f => ({ ...f, mandatory: e.target.checked }))} />
                  <span className="sch-label">Mandatory</span>
                </label>
                <span className="sch-repeat-hint">Reminds every active member regardless of RSVP.</span>
              </div>
            )}
            {form.kind === 'meeting' && editing !== 'new' && editScope !== 'series'
              && canSetOfficial(events.find(ev => ev.id === editing)) && (
              <div className="sch-field">
                <label className="sch-toggle">
                  <input type="checkbox" checked={form.official}
                    onChange={e => setForm(f => ({ ...f, official: e.target.checked }))} />
                  <span className="sch-label">Official meeting</span>
                </label>
                <span className="sch-repeat-hint">Counts toward the 80% meeting rule. Turn off for a meeting that was not official.</span>
              </div>
            )}
            <div className="sch-form-actions">
              <button type="button" className="sch-cancel" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="sch-save" disabled={saving}>
                {saving ? 'Saving…' : (editing === 'new' ? 'Create' : 'Save')}
              </button>
            </div>
          </form>
        )}

        <div className="sch-controls">
          <label className="sch-myonly-toggle">
            <input type="checkbox" checked={myOnly} onChange={e => setMyOnly(e.target.checked)} />
            <span>My events</span>
          </label>
        </div>

        {view === 'agenda' && (
          <>
            {agendaGroups.length === 0
              ? <p className="sch-empty">{myOnly ? 'No events match “My events”.' : 'No upcoming events.'}</p>
              : agendaGroups.map(renderDayGroup)}
            {pastCount > 0 && (
              <button className="sch-past-toggle" onClick={() => setShowPast(p => !p)}>
                {showPast ? 'Hide past events' : `Show ${pastCount} past event${pastCount === 1 ? '' : 's'}`}
              </button>
            )}
          </>
        )}

        {view === 'month' && (
          <div className="sch-month">
            <div className="sch-calendar">
            <div className="sch-cal-nav">
              <button className="sch-nav-btn" onClick={() => setMonthAnchor(a => addMonths(a, -1))} aria-label="Previous month">‹</button>
              <span className="sch-cal-label">{fmtMonth(monthAnchor)}</span>
              <button className="sch-nav-btn" onClick={() => setMonthAnchor(a => addMonths(a, 1))} aria-label="Next month">›</button>
              <button className="sch-today-btn" onClick={() => { const t = todayKey(); setMonthAnchor(firstOfMonth(t)); setSelectedDay(t) }}>Today</button>
            </div>
            <div className="sch-grid-dow">{WEEKDAYS.map(([n, l]) => <span key={n}>{l}</span>)}</div>
            <div className="sch-grid">
              {monthCells.map(cell => (
                <button type="button" key={cell.key}
                  className={`sch-cell${cell.inMonth ? '' : ' out'}${cell.key === tKey ? ' today' : ''}${cell.key === selectedDay ? ' sel' : ''}`}
                  onClick={() => setSelectedDay(cell.key)}>
                  <span className="sch-cell-date hud-mono">{Number(cell.key.slice(8, 10))}</span>
                  <span className="sch-cell-chips">
                    {cell.events.slice(0, 3).map(ev => (
                      <span key={ev.id} className={`sch-mchip sch-kind-${ev.kind}`} title={ev.title}>
                        <span className="sch-mchip-title">{ev.title}</span>
                        {isFull(ev) && <span className="sch-mchip-full">FULL</span>}
                      </span>
                    ))}
                    {cell.events.length > 3 && <span className="sch-mchip-more">+{cell.events.length - 3}</span>}
                    {cell.jobs.length > 0 && (
                      <span
                        className={`sch-jobdue${cell.jobs.some(jobOverdue) ? ' overdue' : ''}`}
                        title={cell.jobs.map(j => `Job due: ${j.title}`).join('\n')}
                      >
                        ◆ {cell.jobs.length === 1 ? 'job due' : `${cell.jobs.length} jobs due`}
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>
            </div>
            <div className="sch-day-detail">
            {selectedDay && (() => {
              const dayEvents = evByDay[selectedDay] ?? []
              const dayJobs   = jobDueByDay[selectedDay] ?? []
              return (
                <>
                  {dayEvents.length > 0
                    ? renderDayGroup({ key: selectedDay, label: fmtKeyDay(selectedDay), items: dayEvents })
                    : dayJobs.length === 0 && <p className="sch-empty">No events on {fmtKeyDay(selectedDay)}.</p>}
                  {dayJobs.length > 0 && (
                    <section className="sch-jobdue-detail">
                      <h2 className="sch-day-title">Jobs due {fmtKeyDay(selectedDay)}</h2>
                      <ul className="sch-jobdue-list">
                        {dayJobs.map(j => (
                          <li key={j.id} className={`sch-jobdue-item${jobOverdue(j) ? ' overdue' : ''}`}>
                            <span className="sch-jobdue-label">Job due:</span> {j.title}
                            {jobOverdue(j) && <span className="sch-jobdue-flag">overdue</span>}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              )
            })()}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
