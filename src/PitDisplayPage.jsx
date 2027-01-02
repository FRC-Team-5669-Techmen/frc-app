import { pagedRead } from './fetchAllRows.js'
// The pit display (ledger 0045): /pit and /pit/:eventId.
//
// The screen on the TV in our pit at a competition. Built to be read from
// three meters by someone carrying a battery: our next match, its alliance,
// the countdown to queue, a win chance, the five other robots with what our
// scouting knows about them, the battery to put in, our record and rank, the
// next matches and the top 8. Every number comes from something the app
// already reads (src/pit/model.js says where); every panel says how old its
// data is, and with no connection the last good copy stays up and says so.
//
// TV mode (?tv=1, or the TV mode button) hides the app's top bar and the
// feedback button, asks the browser to keep the screen awake (Wake Lock API)
// and goes full screen; the data polls by itself and the page reloads every
// 4 hours while online so a long event picks up a new version.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from './supabase'
import { isSchemaMissing } from './schemaMissing'
import { visiblePoll } from './visiblePoll'
import { createScoutingStore } from './scouting/storage'
import { loadScoutingEvent } from './scouting/client'
import { projectRecords } from './scouting/projection'
import { importedMapKey } from './scouting/pit-map-model'
import { compactMatches } from './scouting/pickRank'
import { boardInputs, rankRows } from './scouting/board'
import { scheduleFrom, useEventFeed, useFieldQueue } from './scouting/eventLink'
import { liveField } from './scouting/shifts'
import { batteryBoard, chargeLabel } from './batteries'
import { shots } from './robotMatches'
import {
  CYCLE_MINUTES, OUR_TEAM, alliancePrediction, cardTags, clockText, countdown, freshness, marginSpread, nextBattery, nextMatch,
  ourSchedule, pickPitEvent, rankings, record, schedulePace, teamCard, winChance,
} from './pit/model'
import './PitDisplay.css'

const PRIORS = import.meta.glob('./scouting/priors/*.js')
const DATA_MS = 60e3
const RELOAD_MS = 4 * 3600e3
const readLocal = k => { try { return JSON.parse(localStorage.getItem(k) || 'null') } catch { return null } }
const writeLocal = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private window */ } }
const errorText = e => e?.message || String(e || 'Something went wrong.')
const timeOf = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' })

export default function PitDisplayPage({ session, hasRole = () => false }) {
  const { eventId } = useParams()
  const uid = session?.user?.id
  const staff = ['admin', 'mentor', 'lead'].some(hasRole)
  if (!uid || (hasRole('parent') && !staff)) return <main className="pd-wrap pd-refused"><h1>Pit display</h1><p>The pit display is for students and staff.</p><Link to="/dashboard">Back to dashboard</Link></main>
  if (!eventId) return <PitChooser uid={uid} />
  return <Pit key={`${uid}:${eventId}`} uid={uid} eventId={eventId} />
}

// /pit: open the competition running today, else the next one.
function PitChooser({ uid }) {
  const [events, setEvents] = useState(() => readLocal('techmen:pit:events'))
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    pagedRead(() => supabase.from('events').select('id,title,kind,starts_at,ends_at,location').eq('kind', 'competition').order('starts_at', { ascending: false })).then(r => {
      if (!live) return
      if (r.error) { setError(errorText(r.error)); setEvents(e => e ?? []); return }
      setEvents(r.data ?? []); writeLocal('techmen:pit:events', r.data ?? [])
    }, e => { if (live) { setError(errorText(e)); setEvents(x => x ?? []) } })
    return () => { live = false }
  }, [uid])
  if (events === null) return <main className="pd-wrap pd-refused" data-pit-chooser><p role="status">Finding the competition…</p></main>
  const pick = pickPitEvent(events, Date.now())
  if (pick) return <Navigate to={`/pit/${pick.id}${window.location.search}`} replace />
  return <main className="pd-wrap pd-refused" data-pit-chooser><h1>Pit display</h1><p>{error || 'No competition is on the schedule yet. Add one to the team calendar and it opens here by itself.'}</p><Link to="/schedule">Open the schedule</Link></main>
}

// Keeps the last good copy of a value, stamped, on this device.
function useKept(key, value, at) {
  const [kept, setKept] = useState(() => readLocal(key))
  useEffect(() => {
    if (value === null || value === undefined) return
    const next = { value, at: at ?? new Date().toISOString() }
    setKept(next); writeLocal(key, next)
  }, [key, value, at])
  return kept
}

function Pit({ uid, eventId }) {
  const [params, setParams] = useSearchParams()
  const tv = params.get('tv') === '1'
  const [now, setNow] = useState(() => Date.now())
  const [online, setOnline] = useState(() => navigator.onLine)
  const [event, setEvent] = useState(() => readLocal(`techmen:pit:event:${eventId}`))
  const [scout, setScout] = useState(null)
  const [savedKey, setSavedKey] = useState('')
  const [prior, setPrior] = useState(null)
  const [fleet, setFleet] = useState(null)
  const [robot, setRobot] = useState(null)
  const [wake, setWake] = useState('off')
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    const tick = setInterval(() => setNow(Date.now()), 1000)
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { alive.current = false; clearInterval(tick); window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  // ---- reads ----
  const loadEvent = useCallback(async () => {
    if (!navigator.onLine) return
    const r = await supabase.from('events').select('id,title,kind,starts_at,ends_at,location').eq('id', eventId).maybeSingle()
    if (!alive.current || r.error || !r.data) return
    setEvent(r.data); writeLocal(`techmen:pit:event:${eventId}`, r.data)
  }, [eventId])
  const loadScouting = useCallback(async () => {
    let store
    try {
      store = await createScoutingStore()
      const snap = await loadScoutingEvent({ store, client: supabase, memberId: uid, eventId, isCurrent: () => alive.current })
      if (alive.current) setScout(snap)
    } catch (e) { if (alive.current) setScout(s => s ?? { records: [], error: e }) }
    finally { store?.close?.() }
  }, [uid, eventId])
  const loadBoardKey = useCallback(async () => {
    if (!navigator.onLine) return
    const r = await supabase.rpc('scouting_pick_board_get', { p_event: eventId })
    if (alive.current && !r.error) setSavedKey(r.data?.state?.settings?.event_key || '')
  }, [eventId])
  const loadFleet = useCallback(async () => {
    if (!navigator.onLine) return
    const [b, runs, m] = await Promise.all([
      supabase.from('batteries').select('*'),
      pagedRead(() => supabase.from('battery_runs').select('*').order('ran_at', { ascending: false })),
      supabase.from('robot_matches').select('id, kind, started_at, match_label, auto_balls, open_balls, closed_balls, battery_min, brownouts, ready_pct').order('started_at', { ascending: false }).limit(1),
    ])
    if (!alive.current) return
    if (b.error || runs.error) setFleet(f => (f?.value ? f : { missing: isSchemaMissing(b.error ?? runs.error), error: errorText(b.error ?? runs.error) }))
    else setFleet({ value: { batteries: b.data ?? [], runs: runs.data ?? [] }, at: new Date().toISOString() })
    if (m.error) setRobot(x => (x?.value ? x : { missing: isSchemaMissing(m.error) }))
    else setRobot({ value: m.data?.[0] ?? null, at: new Date().toISOString() })
  }, [])
  useEffect(() => {
    const all = () => { loadEvent(); loadScouting(); loadBoardKey(); loadFleet().catch(() => {}) }
    all()
    return visiblePoll(() => { if (navigator.onLine) all() }, DATA_MS)
  }, [loadEvent, loadScouting, loadBoardKey, loadFleet])

  const records = scout?.records ?? []
  const confirmed = useMemo(() => projectRecords(records, [], uid, eventId).confirmed, [records, uid, eventId])
  const comp = event ?? scout?.event ?? null
  const linked = useEventFeed(comp, savedKey || importedMapKey(confirmed) || '', { detail: true })
  const liveQueue = useFieldQueue(linked.key, comp)
  const keptQueue = useKept(`techmen:pit:queue:${eventId}`, liveQueue, liveQueue?.asOf ?? null)
  // The saved queue stands in only while offline: online, a Nexus that stops
  // answering (not configured, the event moved off it) shows nothing rather than an old queue.
  const queue = liveQueue ?? (online ? null : keptQueue?.value ?? null)
  const keptFleet = useKept(`techmen:pit:fleet:${eventId}`, fleet?.value ?? null, fleet?.at)
  const keptRobot = useKept(`techmen:pit:robot:${eventId}`, robot && 'value' in robot ? (robot.value ?? false) : null, robot?.at)

  useEffect(() => {
    const load = PRIORS[`./scouting/priors/${linked.key}.js`]
    if (!load) { setPrior(null); return }
    load().then(m => { if (alive.current) setPrior(m.default ?? m) }).catch(() => setPrior(null))
  }, [linked.key])

  // ---- TV mode: no app chrome, screen kept awake, reload every 4 hours ----
  useEffect(() => {
    const root = document.documentElement
    if (tv) root.classList.add('pd-tv'); else root.classList.remove('pd-tv')
    return () => root.classList.remove('pd-tv')
  }, [tv])
  useEffect(() => {
    if (!tv) { setWake('off'); return }
    let lock = null, live = true
    const ask = async () => {
      if (!('wakeLock' in navigator)) { setWake('unsupported'); return }
      try { lock = await navigator.wakeLock.request('screen'); if (live) setWake('on'); lock.addEventListener?.('release', () => { if (live) setWake('released') }) }
      catch { if (live) setWake('refused') }
    }
    ask()
    const again = () => { if (document.visibilityState === 'visible') ask() }
    document.addEventListener('visibilitychange', again)
    const reload = setInterval(() => { if (navigator.onLine) window.location.reload() }, RELOAD_MS)
    return () => { live = false; document.removeEventListener('visibilitychange', again); clearInterval(reload); lock?.release?.().catch(() => {}) }
  }, [tv])
  const setTv = on => {
    const next = new URLSearchParams(params)
    if (on) { next.set('tv', '1'); document.documentElement.requestFullscreen?.().catch(() => {}) }
    else { next.delete('tv'); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}) }
    setParams(next, { replace: true })
  }
  useEffect(() => {
    if (!tv) return
    const esc = e => { if (e.key === 'Escape') setTv(false) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  // The space under the top bar: the TV size is one screen with no scroll.
  const [top, setTop] = useState(0)
  useEffect(() => {
    const bar = document.querySelector('.navbar')
    const measure = () => setTop(tv || !bar ? 0 : bar.getBoundingClientRect().height)
    measure()
    const ro = typeof ResizeObserver === 'function' && bar ? new ResizeObserver(measure) : null
    ro?.observe(bar)
    window.addEventListener('resize', measure)
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure) }
  }, [tv])

  // ---- the numbers (src/pit/model.js) ----
  const matches = useMemo(() => compactMatches(linked.feed?.matches ?? []), [linked.feed])
  const liveFeed = useMemo(() => (linked.feed ? { teams: (linked.feed.teams ?? []).map(t => ({ n: t.team_number, name: t.payload?.name ?? '' })), matches } : null), [linked.feed, matches])
  const { teams, names, priorMap } = useMemo(() => boardInputs({ state: { matches: liveFeed }, records: confirmed, prior }), [liveFeed, confirmed, prior])
  const rows = useMemo(() => rankRows({ teams, matches, priorMap, records: confirmed, names }), [teams, matches, priorMap, confirmed, names])
  const rowOf = useMemo(() => new Map(rows.map(r => [r.id, r])), [rows])
  const valueOf = useCallback(t => rowOf.get(t)?.value ?? null, [rowOf])
  const ours = useMemo(() => ourSchedule(matches, OUR_TEAM), [matches])
  const next = nextMatch(ours)
  const field = liveField(scheduleFrom(linked.feed), queue).match
  const cd = countdown(next, { nexusMatches: queue?.matches ?? [], fieldMatch: field, nowQueuing: queue?.nowQueuing ?? null, now })
  const pace = schedulePace(queue?.matches ?? [])
  const spread = useMemo(() => marginSpread(matches, valueOf), [matches, valueOf])
  const ourSide = next ? next.teams[next.alliance] : []
  const theirSide = next ? next.teams[next.alliance === 'red' ? 'blue' : 'red'] : []
  const ourPred = alliancePrediction(ourSide, valueOf), theirPred = alliancePrediction(theirSide, valueOf)
  const chance = winChance(ourPred.points, theirPred.points, spread.sigma)
  const rec = record(ours)
  const ranks = useMemo(() => rankings(matches), [matches])
  const ourRank = ranks.find(r => r.team === OUR_TEAM) ?? null
  const upcoming = ours.filter(m => !m.played).slice(next ? 1 : 0, (next ? 1 : 0) + 4)
  const lastPlayed = [...ours].reverse().find(m => m.played) ?? null
  const fleetRows = useMemo(() => (keptFleet?.value ? batteryBoard(keptFleet.value.batteries, keptFleet.value.runs) : null), [keptFleet])
  const battery = fleetRows ? nextBattery(fleetRows) : null
  const lastRobot = keptRobot?.value || null
  const cards = side => side.map(t => teamCard(rowOf.get(t), t))
  const ourCards = cards(ourSide), theirCards = cards(theirSide)
  const maxPts = Math.max(1, ...[...ourCards, ...theirCards].map(c => c.points ?? 0))

  const fresh = {
    feed: freshness(linked.feed?.fetched_at, now, { liveMs: 3 * 60e3, staleMs: 20 * 60e3 }),
    queue: freshness(queue?.asOf, now, { liveMs: 90e3, staleMs: 10 * 60e3 }),
    scout: freshness(scout?.cachedAt, now, { liveMs: 3 * 60e3, staleMs: 30 * 60e3 }),
    fleet: freshness(keptFleet?.at, now, { liveMs: 3 * 60e3, staleMs: 30 * 60e3 }),
  }
  const alliance = next?.alliance ?? null
  const otherAlliance = alliance === 'red' ? 'blue' : alliance === 'blue' ? 'red' : null
  const big = cd.phase === 'on_field' ? 'ON THE FIELD' : cd.phase === 'queuing' ? 'QUEUE NOW' : cd.phase === 'on_deck' ? 'ON DECK' : cd.ms !== null ? clockText(cd.ms) : cd.away !== null ? `${cd.away}` : '--'
  const bigLabel = cd.phase === 'queue_in' ? 'Queue in' : cd.phase === 'estimate' ? 'Queue in about' : cd.phase === 'none' && next ? 'Waiting for the field' : ''
  const urgent = ['on_field', 'queuing', 'on_deck'].includes(cd.phase) || (cd.ms !== null && cd.ms < 5 * 60e3)

  return <main className={`pd-wrap${tv ? ' pd-is-tv' : ''}`} data-pit-display data-tv={tv ? '1' : '0'} style={{ '--pd-top': `${top}px` }}>
    <header className="pd-top">
      <div className="pd-brand"><img src="/assets/logos/Mark-Gold.svg" alt="" className="pd-mark" /><div><span className="pd-eyebrow">Techmen 5669 pit</span><h1>{comp?.title ?? 'Pit display'}</h1></div></div>
      <div className="pd-status">
        <span className={`pd-pill pd-${online ? 'ok' : 'warn'}`} data-online={online ? '1' : '0'}>{online ? 'Online' : 'Offline: last copy'}</span>
        <span className="pd-clock" aria-label="Time now">{timeOf(now)}</span>
        {tv ? <button type="button" className="pd-btn" onClick={() => setTv(false)}>Exit TV</button> : <button type="button" className="pd-btn pd-primary" onClick={() => setTv(true)} data-tv-button>TV mode</button>}
      </div>
    </header>
    {!online && <p className="pd-banner" role="status" data-offline-banner>No connection. Every panel shows the last copy this screen saved, with its age.</p>}

    <section className={`pd-hero pd-al-${alliance ?? 'none'}${urgent ? ' pd-urgent' : ''}`} aria-label="Our next match" data-hero>
      <div className="pd-hero-match">
        <span className="pd-eyebrow">Our next match</span>
        <strong className="pd-match" data-next-match>{next ? next.label : ours.length ? 'Done' : '--'}</strong>
        {alliance ? <span className={`pd-alliance pd-alliance-${alliance}`} data-alliance={alliance}>{alliance.toUpperCase()} · STATION {next.station}</span>
          : <span className="pd-sub">{ours.length ? 'Every scheduled match is played.' : 'No schedule from The Blue Alliance yet.'}</span>}
      </div>
      <div className="pd-hero-clock">
        <span className="pd-eyebrow">{bigLabel || (cd.away !== null && cd.phase === 'none' ? 'Matches away' : 'Status')}</span>
        <strong className="pd-count" data-countdown={cd.phase}>{big}</strong>
        <span className="pd-sub" data-away>{cd.away !== null ? `${cd.away} ${cd.away === 1 ? 'match' : 'matches'} away` : ''}{field ? `${cd.away !== null ? ' · ' : ''}Q${field} on the field` : ''}</span>
        <span className="pd-sub" data-pace>{pace === null ? (cd.source === 'estimate' ? `About ${CYCLE_MINUTES} min a match: no Nexus times` : '') : pace === 0 ? 'On schedule' : pace > 0 ? `${pace} min behind schedule` : `${-pace} min ahead of schedule`}</span>
      </div>
      <div className="pd-hero-odds" data-win-chance={chance === null ? '' : Math.round(chance * 100)}>
        <span className="pd-eyebrow">Win chance</span>
        <strong className="pd-odds">{chance === null ? '--' : chance < 0.01 ? '<1%' : chance > 0.99 ? '>99%' : `${Math.round(chance * 100)}%`}</strong>
        <div className="pd-bar" aria-hidden="true"><i className={`pd-bar-ours pd-fill-${alliance ?? 'none'}`} style={{ width: `${chance === null ? 50 : Math.round(chance * 100)}%` }} /></div>
        <span className="pd-sub" data-predicted>{ourPred.points !== null && theirPred.points !== null ? `Predicted ${ourPred.points} to ${theirPred.points}` : 'Not enough data to predict'}</span>
      </div>
      <span className="pd-age" data-age="feed">TBA {fresh.feed.text}{queue ? ` · Nexus ${fresh.queue.text}` : ''}</span>
    </section>

    <section className="pd-matchup" aria-label="Partners and opponents" data-matchup>
      <AllianceCards title={alliance ? 'With us' : 'Partners'} color={alliance} cards={ourCards} maxPts={maxPts} pred={ourPred} />
      <div className="pd-vs" aria-hidden="true">VS</div>
      <AllianceCards title="Against us" color={otherAlliance} cards={theirCards} maxPts={maxPts} pred={theirPred} />
      <span className="pd-age" data-age="scout">Scouting {fresh.scout.text}{scout?.offline ? ' (saved copy)' : ''}</span>
    </section>

    <section className="pd-side" aria-label="Robot and standings">
      <div className="pd-tile" data-battery>
        <span className="pd-eyebrow">Battery next</span>
        {battery?.pick ? <>
          <strong className={`pd-big${battery.warn ? ' pd-warn-text' : ''}`} data-battery-pick>{battery.pick.label}</strong>
          <span className="pd-sub">{battery.why}{battery.pick.restingVolts ?? battery.pick.lastVolts ? ` · ${(battery.pick.restingVolts ?? battery.pick.lastVolts).toFixed(2)} V` : ''}</span>
          <span className="pd-sub">{battery.ready} ready · {battery.charging} charging{battery.inRobot ? ` · ${battery.inRobot.label} in robot` : ''}</span>
        </> : <><strong className="pd-big pd-warn-text">{fleetRows ? 'None' : '--'}</strong><span className="pd-sub">{fleetRows ? 'No charged battery. Charge one now.' : fleet?.missing ? 'Battery log not set up yet.' : 'Battery log not loaded yet.'}</span></>}
        <span className="pd-age" data-age="fleet">{fresh.fleet.text}</span>
      </div>
      <div className="pd-tile" data-robot>
        <span className="pd-eyebrow">Robot last match</span>
        {lastRobot ? <>
          <strong className="pd-big pd-label">{lastRobot.match_label || '--'}</strong>
          <span className="pd-sub">{[shots(lastRobot) != null && `${shots(lastRobot)} shots`, lastRobot.battery_min != null && `battery low ${lastRobot.battery_min} V`, lastRobot.brownouts != null && `${lastRobot.brownouts} brownouts`].filter(Boolean).join(' · ') || 'No telemetry in this file'}</span>
          <span className="pd-age">{freshness(lastRobot.started_at, now).text}</span>
        </> : <><strong className="pd-big">--</strong><span className="pd-sub">{robot?.missing ? 'Robot match log not set up yet.' : 'No robot file yet.'}</span></>}
      </div>
      <div className="pd-tile" data-record>
        <span className="pd-eyebrow">Record and rank</span>
        <strong className="pd-big" data-wlt>{rec.w}-{rec.l}-{rec.t}</strong>
        <span className="pd-sub" data-rank>{ourRank ? `Rank ${ourRank.rank} of ${ranks.length} · ${ourRank.avgRp.toFixed(2)} RP` : 'Not ranked yet'}{lastPlayed ? ` · last ${lastPlayed.label} ${lastPlayed.result === 'W' ? 'won' : lastPlayed.result === 'L' ? 'lost' : 'tied'} ${lastPlayed.ourScore}-${lastPlayed.theirScore}` : ''}</span>
      </div>
    </section>

    <section className="pd-lists" aria-label="Upcoming matches and rankings">
      <div className="pd-panel" data-upcoming>
        <span className="pd-eyebrow">After that</span>
        {upcoming.length ? <ol className="pd-upcoming">{upcoming.map(m => <li key={m.key} className={`pd-al-${m.alliance}`}>
          <b>{m.label}</b><span className={`pd-chip pd-alliance-${m.alliance}`}>{m.alliance.toUpperCase()}</span>
          <span className="pd-with">with {m.partners.join(' & ')}</span>
          <span className="pd-away">{m.n !== null && field ? `${Math.max(0, m.n - field)} away` : ''}</span>
        </li>)}</ol> : <p className="pd-sub">{next ? 'That is our last scheduled match.' : 'No more matches scheduled.'}</p>}
      </div>
      <div className="pd-panel" data-rankings>
        <span className="pd-eyebrow">Top 8 by ranking points</span>
        {ranks.length ? <ol className="pd-ranks">{ranks.slice(0, 8).map(r => <li key={r.team} className={r.team === OUR_TEAM ? 'pd-us' : ''} data-us={r.team === OUR_TEAM ? '1' : undefined}>
          <b>{r.rank}</b><span className="pd-rank-team">{r.team}{r.team === OUR_TEAM ? ' US' : ''}</span><span className="pd-rank-rp">{r.avgRp.toFixed(2)}</span>
        </li>)}</ol> : <p className="pd-sub">Rankings start when the first scores post.</p>}
        {ourRank && ourRank.rank > 8 && <p className="pd-sub pd-us-line">Us: rank {ourRank.rank}, {ourRank.avgRp.toFixed(2)} RP</p>}
      </div>
      {(queue?.announcements?.length > 0 || queue?.partsRequests?.length > 0) && <div className="pd-panel pd-news" data-news>
        <span className="pd-eyebrow">From the event</span>
        <ul>{(queue.announcements ?? []).slice(0, 2).map(a => <li key={`a${a.id}${a.text}`}>{a.text}</li>)}{(queue.partsRequests ?? []).slice(0, 2).map(p => <li key={`p${p.id}${p.text}`}><b>{p.team ? `${p.team} needs` : 'Needed'}:</b> {p.text}</li>)}</ul>
      </div>}
    </section>
    <footer className="pd-foot">
      <span>Predictions: expected points from The Blue Alliance results and our confirmed scouting (the pick board's ratings), spread {Math.round(spread.sigma)} pts{spread.source === 'event' ? ` from ${spread.n} matches here` : ''}.</span>
      {queue && <span>Queue times from <a href="https://frc.nexus" target="_blank" rel="noreferrer">Nexus</a>.</span>}
      {tv && <span data-wake={wake}>{wake === 'on' ? 'Screen kept awake' : wake === 'unsupported' ? 'Set the TV not to sleep: this browser cannot keep it awake' : 'Screen may sleep'}</span>}
      {!tv && <Link to={`/scouting/${eventId}`}>Event scouting</Link>}
    </footer>
  </main>
}

function AllianceCards({ title, color, cards, maxPts, pred }) {
  return <div className={`pd-side-cards pd-al-${color ?? 'none'}`}>
    <div className="pd-cards-head"><span className="pd-eyebrow">{title}{color ? ` · ${color.toUpperCase()}` : ''}</span><span className="pd-pred">{pred.points !== null ? `${pred.points} pts` : '--'}</span></div>
    <div className="pd-cards">{cards.length ? cards.map(c => <article key={c.team} className={`pd-card${c.team === OUR_TEAM ? ' pd-card-us' : ''}`} data-team={c.team}>
      <div className="pd-card-top"><strong className="pd-team">{c.team}</strong>{c.team === OUR_TEAM && <span className="pd-us-tag">US</span>}</div>
      <span className="pd-name">{c.name || 'Team'}</span>
      <div className="pd-meter" role="img" aria-label={`${c.points ?? 'unknown'} points a match`}><i style={{ width: `${c.points === null ? 0 : Math.round((c.points / maxPts) * 100)}%` }} /></div>
      <span className="pd-pts" data-points={c.points ?? ''}>{c.points === null ? 'No data' : `${c.points} pts`}</span>
      <span className="pd-split">{c.fuel !== null || c.tower !== null ? `FUEL ${c.fuel ?? '--'} · TOWER ${c.tower ?? '--'}` : ''}</span>
      <span className="pd-tags">{cardTags(c).map(t => <em key={t.text} className={`pd-tag pd-tag-${t.tone}`}>{t.text}</em>)}</span>
    </article>) : <p className="pd-sub">No match yet.</p>}</div>
  </div>
}
