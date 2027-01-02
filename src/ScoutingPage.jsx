import ReadAge from './ReadAge'
import { pagedRead } from './fetchAllRows.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from './supabase'
import { isSchemaMissing } from './schemaMissing'
import { CAPABILITIES } from './scouting/model'
import { createScoutingStore } from './scouting/storage'
import { loadScoutingEvent, saveScoutingRecord, syncScoutingQueue } from './scouting/client'
import RecordForm from './scouting/RecordForm'
import PickLists from './scouting/PickLists'
import Training from './scouting/Training'
import SchedulePlanner from './scouting/SchedulePlanner'
import ScoutTally from './scouting/ScoutTally'
import PitLocation from './scouting/PitLocation'
import PitMap from './scouting/PitMap'
import { importedMapKey } from './scouting/pit-map-model'
import { useBoardSource } from './scouting/useBoardSource'
import { feedResults, latestResults } from './scouting/board'
import { covered, currentMatch, eventTeams as feedTeamSet, scheduleFrom, useEventFeed, useFieldQueue } from './scouting/eventLink'
import CoveragePanel from './scouting/CoveragePanel'
import RecoveryPanel from './scouting/RecoveryPanel'
import HandoffPanel from './scouting/HandoffPanel'
import { buildEventArchive, downloadArchive } from './scouting/backup'
import { toCsv } from './csv'
import { downloadText, laStamp } from './download'
import { OBSERVATION_COLUMNS, TEAM_COLUMNS, SHEET_NOTE, observationRows, teamRows as teamSheetRows, optionObservationColumns, optionTeamColumns } from './scouting/spreadsheet'
import { matchOrder } from './scouting/schedule'
import { footageLabel, hasUnverifiedVideoScope, matchIdentity, matchLabel } from './scouting/provenance'
import { observedTeams, capabilitySpread, optionSpread } from './scouting/spread'
import { projectRecords, scoutingAccessDenied } from './scouting/projection'
import EvidenceRecord, { RevisionList } from './scouting/EvidenceRecord'
import MatchBrief from './scouting/MatchBrief'
import ObservationBrowser from './scouting/ObservationBrowser'
import MatchSummary from './scouting/MatchSummary'
import TeamEvidence from './scouting/TeamEvidence'
import TeamTable from './scouting/TeamTable'
import ShiftNow from './scouting/ShiftNow'
import { liveField } from './scouting/shifts'
import SuperScoutForm from './scouting/SuperScoutForm'
import { isSuperAssignment, superAssignmentDone, superSummary, fmtMean, SUPER_RATINGS } from './scouting/superscout'
import { PAIR_COLUMNS, pairRows } from './scouting/pairs'
import { teamMatchSummary } from './scouting/match'
import ObservationOptions from './scouting/ObservationOptions'
import { OPTIONS_DRAFT, readableOptions } from './scouting/options'
import { writeVia } from './writeVia'
import './ScoutingPage.css'

// The retry ladder: see the retry effect in ScoutingPage. Measured in the
// 40-scout lossy-network drill (docs/testing/scouting-crowd.md): one fixed
// 60 s period made a save that lost one request wait the whole minute, so the
// p95 time to the server was 40 s and the worst 105 s. The ladder sends again
// after 4 s, then 8, 16, 32, 60, and goes back to 4 s whenever a send works
// or new work is saved; it is the same operation id every time, so an extra
// attempt the server already has is a no-op.
const RETRY_FIRST_MS = 4_000
const RETRY_MAX_MS = 60_000
// Observation option writes (0037) go through writeVia like every page write.
const viaFunction = (r) => {
  if (r.error) throw r.error
  if (r.via !== 'function') throw { code: 'PGRST202', message: 'Observation options are not set up yet. Nothing was saved.' }
  return r.data
}

const when = value => value ? new Date(value).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }) : 'Unknown time'
const words = value => ({ yes: 'Yes', no: 'No', unknown: 'Unknown', did_not_see: 'Did not see', not_applicable: 'Not applicable' })[value] ?? 'Not recorded'
const errorText = e => e?.message || String(e || 'Could not complete this action.')
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)

export default function ScoutingPage({ session, hasRole = () => false, offlineMemberId = null }) {
  const { eventId } = useParams()
  const uid = session?.user?.id
  const staff = ['admin', 'mentor', 'lead'].some(hasRole)
  if (!uid || (hasRole('parent') && !staff)) return <main className="sc-wrap"><h1>Scouting</h1><p>Scouting is available to student and staff accounts.</p><Link className="sc-link" to="/dashboard">Back to dashboard</Link></main>
  if (eventId === 'practice') return <PracticeOnly key={uid} uid={uid} />
  if (eventId && !uuid(eventId)) return <main className="sc-wrap"><h1>Event not found</h1><Link className="sc-link" to="/scouting">Choose an event</Link></main>
  return eventId ? <EventScouting key={`${uid}:${eventId}`} uid={uid} eventId={eventId} staff={staff} admin={hasRole('admin')} offlineMemberId={offlineMemberId} /> : <ScoutingEvents key={uid} uid={uid} />
}

// Practice works with no event loaded (ledger 0022): the training missions,
// drills and practice match lab are local to this account and device, keyed
// to the fixed 'practice' scope, so members can train before any competition
// exists in Schedule.
function PracticeOnly({ uid }) {
  const [store, setStore] = useState(null), [error, setError] = useState('')
  useEffect(() => {
    let live = true, opened = null
    createScoutingStore().then(s => { opened = s; if (live) setStore(s); else s.close() }).catch(e => { if (live) setError(errorText(e)) })
    return () => { live = false; opened?.close() }
  }, [uid])
  return <main className="sc-wrap" data-scout-page="practice" data-tour="scout-practice">
    <Link className="sc-back" to="/scouting">← Events</Link>
    <header className="sc-head"><div><span className="sc-eyebrow">Techmen scouting</span><h1>Practice scouting</h1><p>No event needed. Train now; your progress stays on this device.</p></div><span className="sc-season">REBUILT / 2026</span></header>
    {error && <p role="alert" className="sc-error">Practice storage could not open. {error}</p>}
    {!store && !error && <p role="status">Opening practice…</p>}
    {store && <Training key={uid} store={store} memberId={uid} eventId="practice" />}
  </main>
}

function ScoutingEvents({ uid }) {
  const [events, setEvents] = useState(null)
  const [error, setError] = useState('')
  const [cached, setCached] = useState(false)
  const [query, setQuery] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let live = true
    async function load() {
      let store
      try {
        store = await createScoutingStore()
        const saved = await store.getDraft(uid, 'event-index', 'events')
        if (live && saved) { setEvents(saved); setCached(true) }
        if (!navigator.onLine) { if (live && !saved) { setEvents([]); setError('No event list is saved here. Open the event link you prepared, or reconnect once.') }; return }
        const result = await pagedRead(() => supabase.from('events').select('id,title,kind,starts_at,ends_at,location').eq('kind', 'competition').order('starts_at', { ascending: false }))
        if (result.error) throw result.error
        if (live) { setEvents(result.data ?? []); setCached(false); setError('') }
        await store.saveDraft(uid, 'event-index', 'events', result.data ?? [])
      } catch (e) { if (live) { setError(errorText(e)); setEvents(old => old ?? []) } }
      finally { store?.close() }
    }
    load()
    return () => { live = false }
  }, [uid, retry])
  // Also filter older offline indexes, which included routine training sessions.
  const filtered = (events ?? []).filter(e => e.kind === 'competition' && `${e.title} ${e.location ?? ''}`.toLowerCase().includes(query.toLowerCase()))
  return <main className="sc-wrap" data-scout-page="events">
    <header className="sc-head"><div><span className="sc-eyebrow">Techmen field intelligence</span><h1>Scouting</h1><p>One event. Shared evidence. Better decisions.</p></div><span className="sc-season">REBUILT / 2026</span></header>
    <div className="sc-intro"><span className="sc-intro-number">01</span><div><h2>Choose your event</h2><p>Open the event while connected to save its data for the stands. Observations and notes stay on this device until they sync.</p></div></div>
    <Link className="sc-practice-link" to="/scouting/practice"><span className="sc-eyebrow">No event needed</span><strong>Practice scouting now</strong><span>Missions, drills and the practice match lab. Progress stays on this device.</span></Link>
    <Link className="sc-practice-link" to="/meet" data-meet-link><span className="sc-eyebrow">Every competition</span><strong>Meet a team</strong><span>Talk to another team and log what they do well. Read every team we met.</span></Link>
    <label className="sc-search">Find an event<input type="search" placeholder="Event name or venue" value={query} onChange={e => setQuery(e.target.value)} /></label>
    {cached && <p className="sc-notice">Showing the event list saved on this device.</p>}
    {error && <div className="sc-notice" role="status"><p>Could not refresh events. {error}</p><button onClick={() => setRetry(n => n + 1)}>Try again</button></div>}
    {!events ? <p role="status">Loading events…</p> : !filtered.length ? <div className="sc-empty"><h2>{query ? 'No matching competitions' : 'No competitions scheduled'}</h2><p>Scouting lists competition events only. Your lead can add one in Schedule and set its type to competition.</p><Link className="sc-link" to="/schedule">Open Schedule</Link></div> : <div className="sc-event-grid">{filtered.map(event => <Link className="sc-event-card" key={event.id} to={`/scouting/${event.id}`}><span className="sc-eyebrow">{event.kind}</span><h2>{event.title}</h2><p>{event.location || 'Venue not listed'}</p><span className="sc-event-foot"><span>{when(event.starts_at)}</span><b>Open scouting →</b></span></Link>)}</div>}
  </main>
}

function EventScouting({ uid, eventId, staff, admin = false, offlineMemberId }) {
  const [store, setStore] = useState(null)
  const [data, setData] = useState({ records: [], delivery: [], revisions: [], members: [], event: null })
  const [queue, setQueue] = useState([])
  const [scouts, setScouts] = useState([])
  const [loading, setLoading] = useState(true)
  const [manager, setManager] = useState(staff)
  // Whether the server accepts the REBUILT match fields (0027). False until
  // known: before the paste the function is missing and the form keeps the
  // capability questions only.
  const [matchFields, setMatchFields] = useState(false)
  // Observation options (0037): { can_manage, options } once known; null while
  // the server does not have them (the form then shows the built-in fields only).
  const [options, setOptions] = useState(null)
  const [tab, setTab] = useState('scout')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState(null)
  const [superForm, setSuperForm] = useState(null)
  // The last record saved from a form (feedback 387edf14: "I put in save
  // observation and then the tab just disappeared"). The form closes, so this
  // stays on screen, says what was saved and where it is, and follows the
  // save through sync. It never times out; the scout dismisses it.
  const [saved, setSaved] = useState(null)
  const [evidenceTeam, setEvidenceTeam] = useState('')
  const [teamQuery, setTeamQuery] = useState('')
  // Teams whose evidence card is open under their table row.
  const [openTeams, setOpenTeams] = useState(() => new Set())
  const findTeam = query => setTeamQuery(query)
  const toggleTeam = team => setOpenTeams(old => { const next = new Set(old); if (next.has(team)) next.delete(team); else next.add(team); return next })
  // From the coverage panel or a saved confirmation: find the team and open its card.
  const openTeam = team => { setTeamQuery(String(team)); setOpenTeams(old => new Set(old).add(Number(team))) }
  const [showAllAssignments, setShowAllAssignments] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const alive = useRef(true)
  const syncLock = useRef(false)
  const queueGeneration = useRef(0)
  const retryDelay = useRef(RETRY_FIRST_MS)
  const current = () => alive.current
  useEffect(() => {
    alive.current = true
    createScoutingStore().then(value => { if (alive.current) setStore(value) }).catch(e => { if (alive.current) { setError(`Device storage is unavailable. ${errorText(e)}`); setLoading(false) } })
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { alive.current = false; window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  const refresh = useCallback(async (selectedStore = store) => {
    if (!selectedStore) return
    const snapshot = await loadScoutingEvent({ store: selectedStore, client: supabase, memberId: uid, eventId, isCurrent: current, offlineMemberId })
    if (!alive.current) return
    // Load the durable queue before opening the event. A cached event can
    // otherwise briefly claim that all work is synced before pending saves load.
    let generation, savedQueue
    do {
      generation = queueGeneration.current
      savedQueue = await selectedStore.listQueue(uid, eventId)
    } while (alive.current && generation !== queueGeneration.current)
    if (!alive.current) return
    setData(snapshot); setQueue(savedQueue); setLoading(false)
    if (snapshot.error) setError(errorText(snapshot.error)); else setError('')
    if (!navigator.onLine) {
      const savedScouts = await selectedStore.getDraft(uid, eventId, 'eligible-scouts')
      if (alive.current && savedScouts) { setScouts(savedScouts.scouts ?? []); setManager(savedScouts.manager === true) }
    }
    if (!navigator.onLine) {
      const saved = await selectedStore.getDraft(uid, eventId, 'match-fields').catch(() => null)
      if (alive.current) setMatchFields(saved?.accepted === true)
      const savedOptions = await selectedStore.getDraft(uid, eventId, OPTIONS_DRAFT).catch(() => null)
      if (alive.current) setOptions(savedOptions?.list ?? null)
    }
    if (navigator.onLine && !snapshot.missing) {
      const list = await supabase.rpc('scouting_options_list')
      if (!list.error && list.data) {
        if (alive.current) setOptions(list.data)
        await selectedStore.saveDraft(uid, eventId, OPTIONS_DRAFT, { list: list.data }).catch(() => {})
      } else if (isSchemaMissing(list.error)) {
        if (alive.current) setOptions(null)
        await selectedStore.saveDraft(uid, eventId, OPTIONS_DRAFT, { list: null }).catch(() => {})
      }
    }
    if (navigator.onLine && !snapshot.missing) {
      const fields = await supabase.rpc('scouting_match_fields')
      const accepted = !fields.error && !!fields.data
      if (alive.current) setMatchFields(accepted)
      if (!fields.error || isSchemaMissing(fields.error)) await selectedStore.saveDraft(uid, eventId, 'match-fields', { accepted }).catch(() => {})
      const result = await supabase.rpc('scouting_can_manage', { p_event: eventId })
      if (alive.current) setManager(!result.error && result.data === true)
      if (!result.error && result.data === true) {
        const roster = await supabase.rpc('scouting_roster', { p_event: eventId })
        if (alive.current) {
          if (roster.error || !Array.isArray(roster.data)) { setScouts([]); setError('Could not load eligible scouts. Refresh before assigning a shift.') }
          else {
            setScouts(roster.data)
            await selectedStore.saveDraft(uid, eventId, 'eligible-scouts', { scouts: roster.data, manager: true })
          }
        }
      } else if (alive.current) setScouts([])
    }
  }, [store, uid, eventId])

  const sync = useCallback(async () => {
    if (!store || syncLock.current) return
    syncLock.current = true; setBusy(true)
    const startedGeneration = queueGeneration.current
    try {
      await syncScoutingQueue({ store, client: supabase, memberId: uid, eventId, isCurrent: current, offlineMemberId })
      if (!alive.current) return
      // Publish the durable queue with its refreshed evidence snapshot. A
      // conflict must not become reviewable against the previous server value.
      await refresh()
    } catch (e) { if (alive.current) setError(errorText(e)) }
    finally {
      syncLock.current = false
      if (alive.current) {
        setBusy(false)
        // Batch imports may enqueue new rows after this sync took its snapshot.
        // Drain only fresh local work; failed requests wait for a deliberate retry.
        if (queueGeneration.current !== startedGeneration) store.listQueue(uid, eventId).then(next => { if (alive.current && navigator.onLine && next.some(op => op.status === 'local')) setTimeout(() => { if (alive.current) sync() }, 0) }).catch(() => {})
      }
    }
  }, [store, uid, eventId, refresh])

  useEffect(() => { if (store) refresh().catch(e => { if (alive.current) { setError(errorText(e)); setLoading(false) } }) }, [store, refresh])
  useEffect(() => { if (store && online && !loading && !data.missing) sync() }, [store, online, loading])

  useEffect(() => {
    if (!store || !online || loading || busy) return
    const leases = queue.filter(op => op.status === 'syncing').map(op => Number(op.leaseUntil) || 0)
    if (!leases.length) return
    // A tab can close after the server commits but before storing its receipt.
    // Retry the SAME operation once its local cross-tab lease expires.
    const timer = setTimeout(() => sync(), Math.max(0, Math.min(...leases) - Date.now()) + 25)
    return () => clearTimeout(timer)
  }, [store, online, loading, busy, queue, sync])

  // Venue signal is weak but present, so the browser's online event never
  // fires. Every minute, anything waiting (fresh local work, or a save that
  // failed for a retryable reason such as a timeout) is sent again. Each save
  // keeps its operation id, so a retry the server already has is a no-op;
  // conflicts and rejected saves still wait for a person.
  useEffect(() => {
    if (!store || !online || loading) return
    let timer = null, stopped = false
    const tick = async () => {
      if (stopped || !alive.current) return
      let waiting = false
      if (!syncLock.current) {
        try {
          const ops = await store.listQueue(uid, eventId)
          const stuck = ops.filter(op => op.status === 'failed' && op.retryable && !op.recoveredFrom)
          for (const op of stuck) await store.retry(uid, eventId, op.id).catch(() => {})
          waiting = !!stuck.length || ops.some(op => op.status === 'local')
          if (alive.current && waiting) sync()
        } catch { /* the next tick tries again */ }
      }
      // Back off only while nothing is getting through; a tick that found
      // nothing waiting means the last send worked, so start low again.
      retryDelay.current = waiting ? Math.min(RETRY_MAX_MS, retryDelay.current * 2) : RETRY_FIRST_MS
      if (!stopped) timer = setTimeout(tick, retryDelay.current)
    }
    timer = setTimeout(tick, retryDelay.current)
    return () => { stopped = true; clearTimeout(timer) }
  }, [store, online, loading, uid, eventId, sync])

  async function save(record, { announce = true } = {}) {
    if (!store) throw new Error('Device storage is unavailable. Nothing was saved.')
    retryDelay.current = RETRY_FIRST_MS // new work: try again soon, not in a minute
    const operation = await saveScoutingRecord({ store, memberId: uid, eventId, record })
    queueGeneration.current++
    if (!alive.current) return operation
    setQueue(await store.listQueue(uid, eventId)); if (announce) setNotice('Saved on this device. Waiting to sync.')
    if (navigator.onLine) {
      // Enqueue completes first. Network failures cannot erase the local save.
      sync().catch(e => { if (alive.current) setError(errorText(e)) })
    }
    return operation
  }
  async function saveBatch(proposals) {
    if (!store) throw new Error('Device storage is unavailable. Nothing was saved.')
    const operations = await store.enqueueBatch(uid, eventId, proposals)
    queueGeneration.current++
    // Local commit is the success boundary. A failed refresh cannot make a
    // successfully saved batch look unsaved and invite a duplicate submission.
    if (alive.current) {
      setQueue(previous => [...previous, ...operations]); setNotice(`${operations.length} records saved on this device.`)
      if (navigator.onLine) sync().catch(e => { if (alive.current) setError(errorText(e)) })
    }
    return operations
  }
  const { visible: records, confirmed: serverRecords } = useMemo(
    () => projectRecords(data.records ?? [], queue, uid, eventId), [data.records, queue, uid, eventId])
  const pending = queue.filter(x => x.status !== 'synced')
  // Which answers tell robots apart, across every observed robot (spread.js).
  const spread = useMemo(() => {
    const teams = observedTeams(serverRecords)
    return {
      capabilities: Object.fromEntries(CAPABILITIES.map(c => [c.key, capabilitySpread(serverRecords, c.key, teams)])),
      options: Object.fromEntries(readableOptions(options?.options).map(o => [o.key, optionSpread(serverRecords, o, teams)])),
    }
  }, [serverRecords, options])
  // The Blue Alliance event this competition is, found by its dates (ledger 0035):
  // the schedule, the team list and results with no import and no typed key.
  const boardSource = useBoardSource(eventId, 5 * 60000)
  const linked = useEventFeed(data.event, boardSource?.settings?.event_key || importedMapKey(serverRecords) || '')
  const results = useMemo(() => latestResults(feedResults(linked.feed, linked.key), boardSource?.matches), [linked.feed, linked.key, boardSource])
  const schedule = useMemo(() => scheduleFrom(results), [results])
  const fieldQueue = useFieldQueue(linked.key, data.event)
  const feedTeams = useMemo(() => [...feedTeamSet(linked.feed)].sort((a, b) => a - b), [linked.feed])
  const feedNames = useMemo(() => new Map((linked.feed?.teams ?? []).map(t => [Number(t.team_number), t.payload?.name ?? ''])), [linked.feed])
  const teamRows = records.filter(r => r.kind === 'team')
  // With no imported team records the event's own list fills the Teams tab, as Rate teams does.
  const numbers = [...new Set([...records.map(r => r.team_number), ...(teamRows.length ? [] : feedTeams)].filter(Boolean))].sort((a, b) => a - b)
  const nameFor = n => teamRows.find(r => r.team_number === n)?.payload?.name || feedNames.get(n) || ''
  // The search narrows the table's rows; every figure in it still derives
  // from the full downloaded data set, so a search never changes a rate.
  const filteredNumbers = numbers.filter(n => `${n} ${nameFor(n)}`.toLowerCase().includes(teamQuery.toLowerCase()))
  const memberName = id => (data.members ?? []).find(m => m.id === id)?.nickname || (data.members ?? []).find(m => m.id === id)?.full_name || (id === uid ? 'You' : 'Team member')
  const canEdit = row => !row.localStatus && (row.member_id === uid || (manager && !['pick_list', 'observation'].includes(row.kind)))
  const observations = records.filter(r => r.kind === 'observation')
  // One observation per scout per team per match (0022's unique index): caught
  // in the form, before it closes, rather than as a conflict after sync.
  const ownObservation = row => observations.find(o => o.member_id === uid && o.team_number === row.team_number && matchIdentity(o) === matchIdentity(row)) ?? null
  async function saveFromForm(row) {
    const operation = await save(row, { announce: false })
    if (alive.current && operation) setSaved({ opId: operation.id, recordId: operation.record_id, kind: row.kind, team: row.team_number, match: row.match_key })
    return operation
  }
  function showSaved() {
    if (!saved) return
    if (saved.kind === 'observation') { setEvidenceTeam(String(saved.team)); setTab('scout') }
    else if (saved.kind === 'assignment') { setShowAllAssignments(true); setTab('scout') }
    else if (saved.kind === 'message') setTab('messages')
    else { openTeam(saved.team); setTab('teams') }
    const target = saved.kind === 'observation' ? '#sc-observations' : '.sc-tabs'
    setTimeout(() => document.querySelector(target)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50)
  }
  const observationFor = row => observations.find(o => o.member_id === row.payload.assignee && (o.payload.assignment_id === row.id || (o.team_number === row.team_number && matchIdentity(o) === matchIdentity(row))))
  const isComplete = row => row.payload.status === 'complete' || (isSuperAssignment(row) ? superAssignmentDone(row, records) : !!observationFor(row))
  const assignments = records.filter(r => r.kind === 'assignment' && r.payload?.status !== 'cancelled' && (showAllAssignments || r.payload?.assignee === uid))
    .sort((a, b) => Number(isComplete(a)) - Number(isComplete(b)) || matchOrder({ key: a.match_key }, { key: b.match_key }))
  const pitFor = n => records.filter(r => r.kind === 'pit' && r.team_number === n).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0]
  const openForm = (kind, extra = {}) => setForm({ kind, ...extra })
  // A super-scout assignment covers a whole alliance and opens the rating sheet (0030).
  const superCard = row => <article className={`sc-card sc-assignment sc-super-card${isComplete(row) ? ' sc-complete' : ''}`} key={row.id}><div className="sc-section-head"><span className="sc-match">{row.match_key}</span><span className="sc-chip">{row.localStatus ? 'Saved locally' : isComplete(row) ? 'Rated' : 'Super scout'}</span></div><div className={`sc-alliance sc-alliance-${row.payload.alliance === 'blue' ? 'blue' : 'red'}`}>{row.payload.alliance} alliance</div><h3>{(row.payload.teams?.length ? row.payload.teams : [row.team_number]).join(' · ')}</h3><p>{row.payload.instructions || 'Rate each robot. No counting.'}</p><p className="sc-help">Super scout: {memberName(row.payload.assignee)}</p><div className="sc-actions"><button className="sc-primary" disabled={!!row.localStatus || row.payload.assignee !== uid} onClick={() => setSuperForm(row)}>{isComplete(row) ? 'Review ratings' : 'Rate alliance'}</button>{manager && canEdit(row) && <button onClick={() => openForm('assignment', { record: row })}>Edit assignment</button>}</div></article>
  async function reloadOptions() {
    const list = await supabase.rpc('scouting_options_list')
    if (list.error) throw list.error
    if (alive.current) setOptions(list.data)
    if (store) await store.saveDraft(uid, eventId, OPTIONS_DRAFT, { list: list.data }).catch(() => {})
  }
  const requestOption = async (args) => viaFunction(await writeVia(supabase, 'scouting_option_request', args))
  const saveOption = async (args) => viaFunction(await writeVia(supabase, 'scouting_option_save', args))

  async function exportData() {
    if (!store || exporting) return
    setExporting(true); setExportError('')
    try {
      const local = await store.exportBackup(uid, eventId)
      if (!alive.current) return
      const payload = buildEventArchive({ eventId, memberId: uid, snapshot: data, local })
      downloadArchive(payload, `techmen-scouting-${eventId}-${new Date().toISOString().replaceAll(':', '-')}.json`)
      setNotice(`Backup prepared: ${payload.records.length} synchronized records, ${payload.pending.length} pending saves and ${local.drafts.length} saved drafts. Check your Downloads folder.`)
    } catch (e) { if (alive.current) setExportError(`Backup could not be created. Your saved work is unchanged. ${errorText(e)}`) }
    finally { if (alive.current) setExporting(false) }
  }

  function exportSheets() {
    const slug = (data.event?.title || 'event').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event'
    // Observations include this device's unsynced saves (labeled); team summaries use confirmed records only.
    const opts = options?.options ?? []
    downloadText(toCsv([...OBSERVATION_COLUMNS, ...optionObservationColumns(opts)], observationRows(records, { memberName, nameFor, options: opts }), { note: SHEET_NOTE }), `techmen-scouting-${slug}-observations-${laStamp()}.csv`)
    setTimeout(() => downloadText(toCsv([...TEAM_COLUMNS, ...optionTeamColumns(opts)], teamSheetRows(serverRecords, { nameFor, options: opts }), { note: SHEET_NOTE }), `techmen-scouting-${slug}-teams-${laStamp()}.csv`), 400)
    const pairs = pairRows(serverRecords)
    if (pairs.length) setTimeout(() => downloadText(toCsv(PAIR_COLUMNS.map(({ key, label }) => [key, label]), pairs, { note: 'Techmen scouting pairs. Two scouts on one robot: counts averaged; Check means they disagree by more than 10 FUEL or 1 rating point, or on a yes/no.' }), `techmen-scouting-${slug}-pairs-${laStamp()}.csv`), 800)
    setNotice(pairs.length ? `Three spreadsheets downloaded: observations, teams, and ${pairs.length} scout pairs (${pairs.filter(p => p.status === 'Check').length} to check). Check your Downloads folder.` : 'Two spreadsheets downloaded: one row per observation, and one row per team. Check your Downloads folder.')
  }

  if (loading) return <main className="sc-wrap"><h1>Scouting</h1><p role="status">Opening event and saved work…</p></main>
  if (data.missing) return <main className="sc-wrap"><Link className="sc-link" to="/scouting">← Events</Link><h1>Scouting is not set up yet</h1><p>Your lead needs to finish scouting setup. Your existing team tools are still available.</p><Link className="sc-link" to="/dashboard">Back to dashboard</Link></main>
  if (scoutingAccessDenied(data.error)) return <main className="sc-wrap"><h1>Scouting access unavailable</h1><p>The server could not authorize this account. Locally saved work is preserved. Sign in with the authorized account or ask your lead to restore access.</p><div className="sc-actions"><Link className="sc-link" to="/dashboard">Back to dashboard</Link><button disabled={!online || !store || busy} onClick={() => refresh().catch(e => setError(errorText(e)))}>Retry scouting access</button></div></main>
  return <main className="sc-wrap" data-scout-page="event" data-scout-staff={staff}>
    <Link className="sc-back" to="/scouting">← Events</Link>
    <header className="sc-head"><div><span className="sc-eyebrow">Techmen scouting</span><h1>{data.event?.title || 'Event scouting'}</h1><p>{data.event?.location || 'Observe. Compare. Decide.'}</p></div><div className="sc-head-actions"><div className="sc-quicklinks"><Link className="sc-link" to={`/meet/${eventId}`} data-meet-link>Meet a team at this event →</Link><Link className="sc-link" to={`/pit/${eventId}`} data-pit-link>Pit display for the TV →</Link><Link className="sc-link" to={`/strategy/${eventId}`} data-strategy-link>Match strategy →</Link></div><button className="sc-primary" disabled={!store || !data.event} onClick={() => openForm('observation')}>New observation</button></div></header>
    <div className="sc-status-row"><span className="sc-status"><i className={online ? '' : 'sc-offline-dot'} />{online && !data.offline ? 'Connected' : 'Offline copy'}{data.cachedAt ? ` · updated ${when(data.cachedAt)}` : ''}</span><span className="sc-status">{pending.length ? `${pending.length} waiting to sync` : 'All saved work synced'}</span><button disabled={busy || !online || !store} onClick={sync}>Sync now</button><button disabled={busy || !online || !store} onClick={() => refresh().catch(e => setError(errorText(e)))}>Refresh</button></div>
    <EventLinkStrip results={results} linked={linked} schedule={schedule} records={records} eventId={eventId} queue={fieldQueue} />
    {error && <p role="alert" className="sc-error">{error}</p>}
    {notice && <div className="sc-notice" role="status"><span>{notice}</span><button aria-label="Dismiss save notice" onClick={() => setNotice('')}>Dismiss</button></div>}
    {data.offline && <p className="sc-help">Using the last successful download. New data stays on this device until you reconnect. Keep this browser's data until everything has synced.</p>}
    <QueuePanel queue={pending} store={store} uid={uid} eventId={eventId} serverRecords={serverRecords} onChange={async () => { queueGeneration.current++; setQueue(await store.listQueue(uid, eventId)) }} onSave={save} onSync={sync} onRepair={op => openForm(op.args.p_kind, { rejectedOperation: op.id, record: { id: op.args.p_id, version: op.args.p_expected_version, kind: op.args.p_kind, team_number: op.args.p_team, match_key: op.args.p_match, payload: op.args.p_payload } })} />
    <nav className="sc-tabs" role="tablist" aria-label="Scouting sections" onKeyDown={e => { if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return; const tabs = [...e.currentTarget.querySelectorAll('[role="tab"]')]; const i = tabs.indexOf(document.activeElement); const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length; e.preventDefault(); tabs[next]?.focus(); tabs[next]?.click() }}>{[['scout', 'Scout this'], ['teams', 'Teams'], ['messages', 'Pit messages'], ['picks', 'Pick lists'], ['practice', 'Practice']].map(([key, label]) => <button key={key} role="tab" id={`sc-tab-${key}`} aria-controls={`sc-panel-${key}`} tabIndex={tab === key ? 0 : -1} aria-label={label} aria-selected={tab === key} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>{label}{key === 'scout' && <span>{assignments.filter(r => !isComplete(r)).length}</span>}</button>)}</nav>
    {tab === 'scout' && <section className="sc-stack" role="tabpanel" id="sc-panel-scout" aria-labelledby="sc-tab-scout">
      <div className="sc-section-head"><div><h2>Your next match</h2><p className="sc-help">Observe the assigned robot. Record what you actually see.</p></div><button aria-pressed={showAllAssignments} onClick={() => setShowAllAssignments(x => !x)}>{showAllAssignments ? 'Show my assignments' : 'Show all assignments'}</button></div>
      {store && <ShiftNow client={supabase} store={store} uid={uid} eventId={eventId} eventKey={linked.key || null} records={records} manager={manager} online={online} memberName={memberName} nameFor={nameFor} schedule={schedule} queue={fieldQueue} />}
      {store && data.event && <HandoffPanel store={store} uid={uid} eventId={eventId} queue={queue} nameFor={memberName} onRestored={rows => { queueGeneration.current++; setQueue(previous => [...previous, ...rows]) }} />}
      {options && <ObservationOptions data={options} online={online} onRequest={requestOption} onSave={saveOption} onReload={reloadOptions} />}
      {admin && <p className="sc-help" data-leads-link><Link className="sc-link" to="/roster?perm=scouting.manage">Choose scouting leads →</Link> They run shifts, imports and which observation options scouts answer.</p>}
      {!assignments.length && <div className="sc-empty"><span className="sc-eyebrow">Ready when you are</span><h3>No assignments yet</h3><p>Ask your scouting lead for a match, or capture an observation now.</p><button onClick={() => openForm('observation')}>Start an observation</button></div>}
      <div className="sc-assignment-grid">{assignments.map(row => isSuperAssignment(row) ? superCard(row) : <article className={`sc-card sc-assignment${isComplete(row) ? ' sc-complete' : ''}`} key={row.id}><div className="sc-section-head"><span className="sc-match">{row.match_key}</span><span className="sc-chip">{row.localStatus ? 'Saved locally' : isComplete(row) ? 'Recorded' : 'To scout'}</span></div><div className="sc-team-number">{row.team_number}</div><h3>{nameFor(row.team_number) || 'Assigned robot'}</h3><p>{row.payload.instructions || 'Watch capabilities and record useful match notes.'}</p><p className="sc-help">Scout: {memberName(row.payload.assignee)}{row.payload.video_url ? ` · ${footageLabel(row)}` : ''}</p><div className="sc-actions">{row.payload.video_url && <a className="sc-link" href={row.payload.video_url} target="_blank" rel="noopener noreferrer">Watch video ↗</a>}<button className="sc-primary" disabled={!!row.localStatus || !!observationFor(row)?.localStatus || row.payload.assignee !== uid} onClick={() => openForm('observation', observationFor(row) ? { record: observationFor(row) } : { team: row.team_number, assignment: row })}>{observationFor(row) ? 'Review observation' : 'Scout match'}</button>{manager && canEdit(row) && <button onClick={() => openForm('assignment', { record: row })}>Edit assignment</button>}</div></article>)}</div>
      <ObservationBrowser records={observations} confirmedRecords={serverRecords} team={evidenceTeam} onTeam={setEvidenceTeam} memberName={memberName} nameFor={nameFor} canEdit={canEdit} onEdit={row => openForm('observation', { record: row })} revisions={data.revisions ?? []} />
    </section>}
    {tab === 'teams' && <section className="sc-stack" role="tabpanel" id="sc-panel-teams" aria-labelledby="sc-tab-teams">
      <div className="sc-teams-tools">
      {store && <PitMap store={store} uid={uid} eventId={eventId} records={records} online={online} client={supabase} />}
      {store && <MatchBrief store={store} uid={uid} eventId={eventId} eventTitle={data.event?.title} records={serverRecords} cachedAt={data.cachedAt} pending={pending.length} reviewer={memberName(uid)} />}
      <CoveragePanel records={records} confirmedRecords={serverRecords} nameFor={nameFor} onTeam={openTeam} />
      </div>
      <div className="sc-section-head"><div><h2>Robots and evidence</h2><p className="sc-help">Pit claims are separate from match verification.</p></div><label className="sc-search">Find a team<input type="search" value={teamQuery} onChange={e => findTeam(e.target.value)} placeholder="Number or name" /></label></div>
      {!numbers.length && <div className="sc-empty"><h3>No teams yet</h3><p>Your lead can import the event roster or add a team below. You can also record a pit report by team number.</p><button onClick={() => openForm('pit')}>New pit report</button></div>}
      {!!numbers.length && !filteredNumbers.length && <p role="status">No teams match this search.</p>}
      {!!filteredNumbers.length && <TeamTable dense={staff} numbers={filteredNumbers} records={records} confirmed={serverRecords} nameFor={nameFor} open={openTeams} onToggle={toggleTeam} renderCard={n => { const team = teamRows.find(r => r.team_number === n), pit = pitFor(n); return <article className="sc-card sc-team-card" key={n}><div className="sc-section-head"><div><span className="sc-team-number">{n}</span><h3>{nameFor(n) || 'Team'}</h3></div><span className="sc-chip">{pit?.payload.pit_location || team?.payload.pit_location || 'Pit unknown'}</span></div>
        <PitLocation records={records} team={n} />
        <button onClick={() => { setEvidenceTeam(String(n)); setTab('scout') }}>Review match evidence</button>
        {serverRecords.some(r => r.kind === 'observation' && r.team_number === n && hasUnverifiedVideoScope(r)) && <p className="sc-help">Video evidence with unverified event scope is excluded from these rates. Use Review match evidence to check its provenance.</p>}
        <MatchSummary s={teamMatchSummary(serverRecords, n)} />
        {(() => { const sup = superSummary(serverRecords, n); return sup.notes > 0 && <div className="sc-super-summary"><span className="sc-eyebrow">Super scouts · {sup.notes} {sup.notes === 1 ? 'note' : 'notes'}</span><p>{SUPER_RATINGS.map(r => `${r.label} ${fmtMean(sup[r.key])}`).join(' · ')}</p>{sup.failures.length > 0 && <details><summary>Failures seen ({sup.failures.length})</summary><ul>{sup.failures.map((f, i) => <li key={i}>{f.match}: {f.text}</li>)}</ul></details>}</div> })()}
        <TeamEvidence team={n} records={serverRecords} options={options?.options ?? []} spread={spread} pitClaim={key => `Pit claim: ${words(pit?.payload.capabilities?.[key])}${pit?.localStatus ? ' · saved locally, awaiting confirmation' : ''}`} />
        {team?.payload.epa != null && <p className="sc-help">Statbotics estimate: {team.payload.epa} EPA · {when(team.payload.epa_fetched_at)}. Not an official robot score.</p>}
        <div className="sc-actions"><button disabled={!!pit && !canEdit(pit)} onClick={() => openForm('pit', pit ? { record: pit } : { team: n })}>Pit report</button><button onClick={() => openForm('observation', { team: n })}>Observe</button><button onClick={() => openForm('message', { team: n })}>Message</button>{manager && team && canEdit(team) && <button onClick={() => openForm('team', { record: team })}>Edit team</button>}</div>
        {pit && <details><summary>Pit notes and history</summary><EvidenceRecord row={pit} memberName={memberName} revisions={data.revisions ?? []} /></details>}
        {!!team?.payload.official_results?.length && <details><summary>Official alliance results</summary><p className="sc-help">Alliance totals do not establish this robot's individual contribution.</p><pre className="sc-json">{JSON.stringify(team.payload.official_results, null, 2)}</pre></details>}
      </article> }} />}
    </section>}
    {tab === 'messages' && <section className="sc-stack" role="tabpanel" id="sc-panel-messages" aria-labelledby="sc-tab-messages"><div className="sc-section-head"><div><h2>Stands to pits</h2><p className="sc-help">Ask a focused question. Keep the answer with the robot's history.</p></div><button className="sc-primary" onClick={() => openForm('message')}>New pit message</button></div>
      {!records.some(r => r.kind === 'message') && <div className="sc-empty"><h3>No pit messages</h3><p>Flag a robot issue or a question for someone in the pits.</p></div>}
      {records.filter(r => r.kind === 'message').sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).map(row => { const delivery = (data.delivery ?? []).filter(d => d.record_id === row.id && d.record_version === row.version).at(-1); return <article className="sc-card" key={row.id}><div className="sc-section-head"><h3>{row.team_number} {nameFor(row.team_number)}</h3><span className="sc-chip">{row.payload.status}</span></div>{row.payload.reply_to && <p className="sc-help">Reply to: {records.find(r => r.id === row.payload.reply_to)?.payload.text || 'Original message not loaded'}</p>}<p className="sc-note">{row.payload.text}</p><PitLocation records={records} team={row.team_number} /><p className="sc-help">{memberName(row.member_id)} · {row.localStatus ? 'Saved on this device' : `Synced · ${when(row.updated_at)}`}</p><p className="sc-delivery">Discord: {row.localStatus ? 'Waiting for sync' : delivery?.status?.replaceAll('_', ' ') || (row.payload.request_delivery ? 'Delivery requested; status unavailable' : 'Not requested')}</p>{['uncertain', 'sending'].includes(delivery?.status) && <p className="sc-help">Receipt is unconfirmed. Check Discord before any further action; an automatic resend could duplicate the message.</p>}<div className="sc-actions">{!row.localStatus && <button onClick={() => openForm('message', { team: row.team_number, replyTo: row.payload.reply_to ? records.find(r => r.id === row.payload.reply_to) : row })}>Reply to pit conversation</button>}{canEdit(row) && <button onClick={() => openForm('message', { record: row })}>Edit or resolve</button>}{row.payload.request_delivery && (row.member_id === uid || manager) && ['failed', 'not_configured', 'queued'].includes(delivery?.status) && <button disabled={!online || busy} onClick={async () => { setBusy(true); try { const r = await supabase.functions.invoke('scouting-dispatch', { body: { record_id: row.id, version: row.version } }); if (r.error) throw r.error; setNotice(`Discord: ${r.data?.status || 'status pending'}`); await refresh() } catch (e) { setError(`Message remains saved. ${errorText(e)}`) } finally { setBusy(false) } }}>Retry Discord delivery</button>}</div><details><summary>Correction history</summary><RevisionList row={row} revisions={data.revisions ?? []} memberName={memberName} /></details></article> })}
    </section>}
    {tab === 'picks' && store && <div role="tabpanel" id="sc-panel-picks" aria-labelledby="sc-tab-picks"><PickLists records={records} confirmedRecords={serverRecords} uid={uid} eventId={eventId} store={store} onSave={save} nameFor={nameFor} feedTeams={feedTeams} /></div>}
    {tab === 'practice' && store && <div role="tabpanel" id="sc-panel-practice" aria-labelledby="sc-tab-practice"><Training key={`${uid}:${eventId}`} store={store} memberId={uid} eventId={eventId} /></div>}
    {manager && <ManageEvent store={store} uid={uid} confirmedRecords={serverRecords} records={records} onSaveBatch={saveBatch} eventId={eventId} teamRows={teamRows} members={scouts} onForm={openForm} onSave={save} online={online} schedule={schedule} />}
    {exportError && <p role="alert" className="sc-error">{exportError}</p>}
    <footer className="sc-footer">
      <div className="sc-export"><button className="sc-primary" disabled={!records.some(r => r.kind === 'observation' || r.kind === 'team')} onClick={exportSheets}>Download spreadsheet</button><span>Two CSV files for Sheets or Excel: every observation, one row each, and a summary row per team. Empty cells mean not recorded.</span></div>
      <div className="sc-export"><button disabled={!store || exporting} onClick={exportData}>{exporting ? 'Preparing backup…' : 'Export event data'}</button><span>The recovery backup (JSON): saved drafts, practice progress and pending saves for this account and event. Wait for “saved on this device” before exporting; keep the file with your team.</span></div>
    </footer>
    {store && data.event && <RecoveryPanel store={store} uid={uid} eventId={eventId} onRestored={rows => { queueGeneration.current++; setQueue(previous => [...previous, ...rows]) }} />}
    {superForm && store && <SuperScoutForm key={superForm.id} assignment={superForm} records={records} uid={uid} nameFor={nameFor} onSaveBatch={saveBatch} onClose={() => setSuperForm(null)} />}
    {form && store && <RecordForm key={`${form.kind}:${form.record?.id ?? form.replyTo?.id ?? form.assignment?.id ?? form.team ?? 'new'}`} {...form} matchFields={matchFields} options={options?.options ?? null} onSuggest={options && online ? async args => { await requestOption(args); await reloadOptions().catch(() => {}) } : null} members={scouts} store={store} uid={uid} eventId={eventId} onSave={form.rejectedOperation ? async row => { await store.replaceConflict(uid, eventId, form.rejectedOperation, row); queueGeneration.current++; setQueue(await store.listQueue(uid, eventId)); setNotice('Updated proposal saved on this device.'); if (navigator.onLine) sync() } : saveFromForm} ownObservation={ownObservation} schedule={schedule} scheduleRecords={observations} eventTeams={feedTeams.length ? new Set(feedTeams) : null} onClose={() => setForm(null)} />}
    {saved && <SavedBar saved={saved} queue={queue} confirmed={serverRecords} online={online} onShow={showSaved} onAnother={() => openForm('observation')} onDismiss={() => setSaved(null)} />}
  </main>
}

const SAVED_KIND = { observation: 'Observation', pit: 'Pit report', assignment: 'Assignment', message: 'Pit message', team: 'Event team' }
// Stays at the bottom of the screen after a form closes, wherever the scout
// scrolled to, and reads the save's real state from the durable queue: on
// this device, synced, or not synced with the server's reason.
function SavedBar({ saved, queue, confirmed, online, onShow, onAnother, onDismiss }) {
  const op = queue.find(o => o.id === saved.opId)
  const status = op?.status ?? (confirmed.some(r => r.id === saved.recordId) ? 'synced' : 'local')
  const state = status === 'synced' ? 'synced' : ['conflict', 'failed'].includes(status) ? 'problem' : 'waiting'
  const text = state === 'synced' ? 'Synced to the team server.'
    : state === 'problem' ? `Not synced: ${op?.error?.message || 'the server did not accept it.'} ${op?.retryable ? 'It tries again every minute.' : 'Open Saved work on this device to fix it.'}`
    : online ? 'Saved on this device. Sending to the team server…' : 'Saved on this device. It sends when you reconnect.'
  const what = [SAVED_KIND[saved.kind] ?? 'Record', saved.team ? `team ${saved.team}` : '', saved.match ? matchLabel(saved.match) : ''].filter(Boolean).join(' · ')
  return <div className={`sc-saved sc-saved-${state}`} role="status" aria-live="polite" data-saved-confirmation data-state={state}>
    <div className="sc-saved-text"><strong>{SAVED_KIND[saved.kind] ?? 'Record'} saved</strong><span>{what}</span><span className="sc-help">{text}</span></div>
    <div className="sc-actions"><button onClick={onShow}>Show it</button>{saved.kind === 'observation' && <button onClick={onAnother}>Record another</button>}<button aria-label="Dismiss saved confirmation" onClick={onDismiss}>Dismiss</button></div>
  </div>
}

function QueuePanel({ queue, store, uid, eventId, serverRecords, onChange, onSave, onSync, onRepair }) {
  const [error, setError] = useState('')
  const [review, setReview] = useState(null)
  if (!queue.length) return null
  return <details className="sc-card sc-queue" open={queue.some(x => ['conflict', 'failed', 'recovered'].includes(x.status))}><summary>Saved work on this device ({queue.length})</summary><p className="sc-help">Local saves are durable in this browser. Keep this browser's data until they sync.</p>{error && <p role="alert" className="sc-error">{error}</p>}{queue.map(op => { const current = serverRecords.find(r => r.id === op.record_id) ?? serverRecords.find(r => r.kind === op.args.p_kind && (['pit', 'team'].includes(r.kind) ? r.team_number === op.args.p_team : r.kind === 'pick_list' ? r.member_id === uid : r.kind === 'observation' ? r.member_id === uid && r.team_number === op.args.p_team && matchIdentity(r) === matchIdentity({ match_key: op.args.p_match, payload: op.args.p_payload }) : r.kind === 'assignment' ? r.team_number === op.args.p_team && matchIdentity(r) === matchIdentity({ match_key: op.args.p_match, payload: op.args.p_payload }) && r.payload?.assignee === op.args.p_payload?.assignee && r.payload?.status !== 'cancelled' : false)); return <div className="sc-queue-item" key={op.id}><div><strong>{op.args.p_kind.replaceAll('_', ' ')} {op.args.p_team ?? ''} {op.args.p_match ?? ''}</strong><p>{op.status === 'recovered' ? 'Recovered · awaiting review' : op.status === 'local' ? 'Saved locally' : op.status}{op.error?.message ? `: ${op.error.message}` : ''}</p></div><div className="sc-actions">{op.status === 'failed' && op.retryable && <button onClick={async () => { try { await store.retry(uid, eventId, op.id); await onChange(); await onSync() } catch (e) { setError(errorText(e)) } }}>Retry save</button>}{op.status === 'failed' && !op.retryable && !op.recoveredFrom && op.error?.code !== '42501' && <button onClick={() => onRepair(op)}>Edit rejected proposal</button>}{op.status === 'conflict' && <button onClick={() => setReview(review === op.id ? null : op.id)}>Review conflict</button>}{(op.status === 'recovered' || (op.recoveredFrom && op.status === 'failed' && !op.retryable)) && <button onClick={() => setReview(review === op.id ? null : op.id)}>Review recovered save</button>}{op.recoveredFrom && op.status === 'failed' && !op.retryable && <p className="sc-help">The server rejected this recovered request. Export it for your lead; its original contents are preserved.</p>}</div>{review === op.id && (op.status === 'recovered' || (op.recoveredFrom && op.status === 'failed' && !op.retryable)) && <div className="sc-conflict"><h4>Original request from backup</h4><pre className="sc-json">{JSON.stringify(op.args, null, 2)}</pre><p className="sc-help">Retry keeps the original save ID and expected version. The server will check permissions, earlier receipts and conflicts. {op.args.p_payload.request_delivery === true ? 'This save requests Discord delivery after synchronization; delivery status remains separate.' : 'This save does not request Discord delivery.'}</p><div className="sc-actions"><button onClick={async () => { try { await store.discard(uid, eventId, op.id); await onChange(); setReview(null) } catch (e) { setError(errorText(e)) } }}>Remove recovered copy</button>{op.status === 'recovered' && <button className="sc-primary" onClick={async () => { try { await store.releaseRecovered(uid, eventId, op.id); await onChange(); setReview(null); if (navigator.onLine) await onSync() } catch (e) { setError(errorText(e)) } }}>Retry original save</button>}</div></div>}{review === op.id && op.status === 'conflict' && <div className="sc-conflict"><div><h4>Your saved proposal</h4><pre className="sc-json">{JSON.stringify(op.args.p_payload, null, 2)}</pre></div><div><h4>Current server version {current?.version ?? 'not downloaded'}</h4><pre className="sc-json">{JSON.stringify(current?.payload ?? {}, null, 2)}</pre></div><p className="sc-help">Refresh first to compare the latest server record. Keeping the server version removes your queued proposal. Applying yours creates a new version and is checked again for conflicts.</p><div className="sc-actions"><button onClick={async () => { try { await store.discard(uid, eventId, op.id); await onChange(); setReview(null) } catch (e) { setError(errorText(e)) } }}>Keep server version</button><button className="sc-primary" disabled={!current} onClick={async () => { try { await store.replaceConflict(uid, eventId, op.id, { id: current.id, version: current.version, kind: op.args.p_kind, team_number: op.args.p_team, match_key: op.args.p_match, payload: op.args.p_payload }); await onChange(); setReview(null); await onSync() } catch (e) { setError(errorText(e)) } }}>Apply my reviewed proposal</button></div></div>}</div> })}</details>
}

function ManageEvent({ store, uid, confirmedRecords, records, onSaveBatch, eventId, teamRows, members, onForm, onSave, online, schedule }) {
  // The TBA key fills itself from the teams already imported for this event
  // (their source_url carries it), so a lead re-running the import for the
  // match schedule never retypes it. Typing still overrides it.
  const importedKey = importedMapKey(records ?? [])
  const [key, setKey] = useState(importedKey)
  useEffect(() => { if (!key && importedKey) setKey(importedKey) }, [importedKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  async function importPreview() {
    setBusy(true); setError(''); setNotice(''); setPreview(null)
    try {
      const r = await supabase.functions.invoke('scouting-import', { body: { event_id: eventId, event_key: key.trim() } })
      if (r.error) throw r.error
      if (!Array.isArray(r.data?.teams)) throw new Error('Import returned no usable team data. Existing records were kept.')
      setPreview(r.data)
    } catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  async function applyImport() {
    setBusy(true); setError('')
    try {
      const proposals = preview.teams.map(team => {
        const prior = teamRows.find(r => r.team_number === team.team_number)
        if (prior?.localStatus) throw new Error(`Team ${team.team_number} has a pending edit. Sync or resolve it before importing.`)
        return { ...(prior ? { id: prior.id, version: prior.version } : {}), kind: 'team', team_number: team.team_number, match_key: null, payload: { ...prior?.payload, ...team.payload } }
      })
      await onSaveBatch(proposals)
      setNotice(`${proposals.length} teams saved on this device for sync.`); setPreview(null)
    } catch (e) { setError(`The import was not saved. ${errorText(e)}`) } finally { setBusy(false) }
  }

  return <details className="sc-card sc-manage"><summary>Manage event</summary><p className="sc-help">Scouting leads and staff manage teams and assignments. Each import is previewed before it is saved.</p><div className="sc-actions"><button onClick={() => onForm('team')}>Add event team</button><button onClick={() => onForm('assignment')}>Assign a scout</button></div>
    <div className="sc-import"><label>TBA event key<input placeholder="2026cabb" aria-describedby="sc-key-help" value={key} onChange={e => setKey(e.target.value)} maxLength="80" /></label><button disabled={!key.trim() || busy || !online} onClick={importPreview}>{busy ? 'Working…' : 'Preview event import'}</button></div><p className="sc-help" id="sc-key-help">The event's key is the end of its address on thebluealliance.com/event/. Run the import again once the match schedule is posted.</p>{error && <p role="alert" className="sc-error">{error}</p>}{notice && <p role="status">{notice}</p>}
    {preview && <div className="sc-preview"><h3>Import preview</h3><p>{preview.teams.length} teams · {preview.matches?.length ?? 0} scheduled matches</p><ul>{(preview.sources ?? []).map((source, i) => <li key={i}>{source.source}: {source.status}{source.message ? ` · ${source.message}` : ''}</li>)}</ul><p className="sc-help">Imported data keeps its source and retrieval time. Official scores are alliance totals. Statistical estimates remain separate.</p><details><summary>Review teams</summary><ul>{preview.teams.map(t => <li key={t.team_number}>{t.team_number} {t.payload.name} · {t.payload.pit_location || 'Pit unknown'} · EPA {t.payload.epa ?? 'unavailable'}</li>)}</ul></details><div className="sc-actions"><button disabled={busy} onClick={() => setPreview(null)}>Cancel import</button><button className="sc-primary" disabled={busy || !preview.teams.length} onClick={applyImport}>Save imported teams</button></div>{!!preview.matches?.length && <details><summary>Schedule and footage</summary>{preview.matches.map(match => <div className="sc-schedule-match" key={match.key}><h4>{match.key}</h4><div className="sc-actions">{match.teams.map(team => <button key={team} onClick={() => onForm('assignment', { team, assignment: { match_key: match.key, payload: { video_url: match.videos?.[0] ?? '' } } })}>Assign {team}</button>)}</div></div>)}</details>}</div>}
    <ScoutTally records={confirmedRecords} members={members} eventId={eventId} />
    {store && <SchedulePlanner store={store} uid={uid} eventId={eventId} members={members} records={records} imported={preview} onSaveBatch={onSaveBatch} client={supabase} schedule={schedule} />}
  </details>
}

// What The Blue Alliance link gives this page (ledger 0035), in one line:
// which event, how far quals are, and how many robots in the next match
// still have no scout.
function EventLinkStrip({ results, linked, schedule, records, eventId, queue }) {
  if (!linked.key) return linked.error ? <p className="sc-help sc-link-strip" data-event-link="none">Schedule not linked: {linked.error}</p> : null
  // With the field queue the strip names the match on the field, as the Now panel does.
  const live = liveField(schedule, queue)
  const next = (live.via === 'nexus' && schedule.find(m => m.n === live.match)) || currentMatch(schedule)
  const open = next ? 6 - covered(next, records).size : null
  const played = schedule.filter(m => m.played).length
  return <p className="sc-help sc-link-strip" data-event-link={linked.key}>
    <span>The Blue Alliance: <strong>{linked.feed?.title?.replace(/\s*\(\d{4}\)$/, '') || linked.key}</strong>{linked.auto ? ' (found by date)' : ''}</span>
    {results && <ReadAge label="Schedule" at={results.fetched_at} />}
    {queue && <ReadAge label="Queue" at={queue.asOf} />}
    {linked.error && <span>Schedule refresh failed.</span>}
    {schedule.length ? <span>{played} of {schedule.length} quals played</span> : <span>{linked.feed ? 'Schedule not posted yet' : 'Loading schedule…'}</span>}
    {next && (!next.played || live.via === 'nexus') && <span data-next-coverage>{live.via === 'nexus' ? 'On the field' : 'Next'}: {matchLabel(next.key)}, {open} of 6 robots need a scout</span>}
    <Link className="sc-linkbtn" to={`/scouting/${eventId}/board`}>Pick board →</Link>
  </p>
}
