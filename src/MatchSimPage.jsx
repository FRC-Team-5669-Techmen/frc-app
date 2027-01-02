import { pagedRead } from './fetchAllRows.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from './supabase'
import { writeVia } from './writeVia'
import { isSchemaMissing, isMissingFunction } from './schemaMissing'
import { PHASES, MATCH_SECONDS, matchState, cueTimes, fmtClock, TOWER_POINTS, AUTO_TOWER_POINTS, SCORE_RULES, hubCounts, hubCountdown, summarize, tallyColumns, rowPoints, simTrend, START_FROM } from './matchSim'
import { RESULTS } from './autos'
import { useCues } from './matchCues'
import { readNumber } from './batteries'
import './BatteriesPage.css'
import './MatchSim.css'
import { teamRoster } from './teamRoster.js'

// The match simulator (ledger 0017 part D3, finished by ledger 0039). Mr.
// Pina: "Simulated matches should include a human player. Full simulation, as
// good as possible." The clock, the HUB order and every point follow the 2026
// Game Manual through src/matchSim.js, which is the only place a point is
// added. During the run one person taps each FUEL, each human player FUEL and
// each foul; the tap is filed into the phase it fell in and counted only if
// our HUB scored it then. The after-screen shows the breakdown and saves it in
// one database call (sim_save_match_live, 0055), which also logs the auto run,
// the battery run and the driver's drive time (Driver Score). Before 0055 the
// save falls back to 0028's sim_save_match with the FUEL totals and TOWER.

function done(r) {
  if (r.error) throw r.error
  return r.data
}
const errText = (e) => e?.message || 'Something went wrong. Nothing was changed.'
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }) : '')
const shortDay = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', timeZone: 'America/Los_Angeles' }) : '')
const TOWERS = [['none', 'None'], ['level1', 'Level 1'], ['level2', 'Level 2'], ['level3', 'Level 3'], ['failed', 'Tried, failed']]
const AUTO_TOWERS = [['none', 'No climb'], ['level1', 'Level 1'], ['failed', 'Tried, failed']]
const towerLabel = (k) => TOWERS.find((t) => t[0] === k)?.[1] ?? '--'
const PHASE_SHORT = { auto: 'AUTO', transition: 'TRANS', shift1: 'S1', shift2: 'S2', shift3: 'S3', shift4: 'S4', endgame: 'END' }
const KEYS = { f: 'fuel', h: 'hp', r: 'feed', p: 'pass', m: 'minor', j: 'major' }
const TAP_SHORT = { fuel: 'FUEL', hp: 'HP +1', feed: 'HP feed', pass: 'PASS', minor: 'MINOR', major: 'MAJOR' }

export default function MatchSimPage({ session, hasRole = () => false }) {
  const isStaff = ['mentor', 'lead', 'admin'].some(hasRole)
  const parentOnly = hasRole('parent') && !isStaff
  const [data, setData] = useState({ loading: true })
  const [stage, setStage] = useState('setup') // setup | running | after
  const [setup, setSetup] = useState({ alliance: 'red', inactiveFirst: 'random', driver: '', operator: '', human: '', coach: '', battery: '', routine: '', pad: 'on', from: 'auto', logDrive: true })
  const [run, setRun] = useState(null) // { startedAt, inactiveFirst, endedAt, events, autoTower, tower }
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const [m, r, b, a, s] = await Promise.all([
      pagedRead(() => supabase.from('profiles').select('id, full_name, nickname, approved, status', { count: 'exact' }).eq('approved', true).eq('status', 'active')),
      pagedRead(() => supabase.from('member_roles').select('member_id, role', { count: 'exact' }), 'member_id', 'role'),
      supabase.from('batteries').select('id, label, status, charge_state'),
      supabase.from('auto_routines').select('id, name, active'),
      supabase.from('sim_matches').select('*').order('started_at', { ascending: false }).limit(60),
    ])
    if (s.error && isSchemaMissing(s.error)) { setData({ loading: false, missing: true }); return }
    setData({ loading: false, members: teamRoster(m.data, r.error ? null : r.data).map((p) => ({ id: p.id, name: p.name })),
      batteries: (b.error ? [] : b.data ?? []).filter((x) => x.status !== 'retired'), routines: (a.error ? [] : a.data ?? []).filter((x) => x.active !== false), history: s.data ?? [] })
  }, [])
  useEffect(() => { if (!parentOnly) load() }, [load, parentOnly])

  if (parentOnly) return <main className="ba-wrap"><h1 className="ba-title">Match simulator</h1><p className="ba-muted">The simulator is for students and staff.</p></main>
  if (data.loading) return <main className="ba-wrap"><h1 className="ba-title">Match simulator</h1><p className="ba-muted" role="status">Loading…</p></main>
  if (data.missing) return <main className="ba-wrap"><Link className="ba-back" to="/robot">← Robot</Link><h1 className="ba-title">Match simulator</h1><div className="ba-empty"><h2>Not set up yet</h2><p>The simulator saves matches once migration 0028 is pasted into Supabase.</p></div></main>

  const nameOf = (id) => data.members.find((m) => m.id === id)?.name ?? ''
  if (stage === 'running') return <Runner run={run} alliance={setup.alliance} pad={setup.pad === 'on'} crew={{ driver: nameOf(setup.driver), operator: nameOf(setup.operator), human: nameOf(setup.human), coach: nameOf(setup.coach) }}
    battery={data.batteries.find((b) => b.id === setup.battery)?.label} routine={data.routines.find((r) => r.id === setup.routine)?.name}
    onEnd={(fin) => { setRun({ ...run, ...fin }); setStage('after') }} onAbort={() => { setStage('setup'); setRun(null) }} />
  if (stage === 'after') return <After setup={setup} run={run} data={data} nameOf={nameOf} onSaved={async (t) => { setMsg(t); setStage('setup'); setRun(null); await load() }} onDiscard={() => { setStage('setup'); setRun(null) }} />

  const sel = (key, label, opts, none = 'Not set') => (
    <label className="ba-field"><span>{label}</span><select value={setup[key]} onChange={(e) => setSetup({ ...setup, [key]: e.target.value })}><option value="">{none}</option>{opts.map((o) => <option key={o.id} value={o.id}>{o.name ?? o.label}</option>)}</select></label>)
  const seg = (key, legend, opts, cls = '') => (
    <fieldset className="ba-seg"><legend>{legend}</legend><div className="ba-seg-opts">{opts.map(([k, l]) => <button key={String(k)} type="button" className={cls && `ms-${k}`} aria-pressed={setup[key] === k} onClick={() => setSetup({ ...setup, [key]: k })}>{l}</button>)}</div></fieldset>)
  const start = () => { const inactiveFirst = setup.inactiveFirst === 'random' ? (Math.random() < 0.5 ? 'red' : 'blue') : setup.inactiveFirst; setRun({ startedAt: new Date().toISOString(), inactiveFirst, offset: START_FROM[setup.from] ?? 0 }); setStage('running') }
  return (
    <main className="ba-wrap ms-sim" data-page="match-sim">
      <Link className="ba-back" to="/robot">← Robot</Link>
      <header className="ba-head"><div><span className="ba-eyebrow">Drive practice</span><h1 className="ba-title">Match simulator</h1>
        <p className="ba-sub">A full 2026 REBUILT match on the official clock: AUTO, TRANSITION, four SHIFTS with the HUBS alternating, END GAME. One person taps every FUEL, human player FUEL and foul live; the score, the HUB countdown and the phase breakdown follow the game manual.</p></div>
        <div className="ba-head-actions"><Link className="ba-link" to="/robot/matches" data-match-log>Match log →</Link><Link className="ba-link" to="/drivers" data-driver-board>Driver Score →</Link><Link className="ba-link" to="/human-player">Human player →</Link></div></header>
      {msg && <p className="ba-msg" role="status">{msg}</p>}
      <div className="ms-cols">
        <section className="ms-setup" aria-label="Set up a match">
          <h2 className="ba-h3">Drive team</h2>
          <div className="ba-grid2">{sel('driver', 'Driver', data.members)}{sel('operator', 'Operator', data.members)}{sel('human', 'Human player', data.members)}{sel('coach', 'Drive coach', data.members)}</div>
          <h2 className="ba-h3">Robot</h2>
          <div className="ba-grid2">{sel('battery', 'Battery', data.batteries)}{sel('routine', 'Auto routine', data.routines, 'No auto')}</div>
          <h2 className="ba-h3">Field</h2>
          {seg('alliance', 'Our alliance', [['red', 'Red'], ['blue', 'Blue']], 'alliance')}
          {seg('inactiveFirst', 'HUB inactive first (in a real match, the alliance that scored more FUEL in AUTO)', [['random', 'Random, like a tie'], ['red', 'Red'], ['blue', 'Blue']])}
          {seg('from', 'Start from (drill one part of the match)', [['auto', 'Full match'], ['teleop', 'TELEOP'], ['endgame', 'END GAME']])}
          {seg('pad', 'During the match', [['on', 'Score live (tap pad)'], ['off', 'Clock only (big screen)']])}
          {setup.driver && seg('logDrive', `Count the match as drive time for ${nameOf(setup.driver)} (Driver Score)`, [[true, 'Yes'], [false, 'No']])}
          <button className="ba-primary ms-start" onClick={start}>Start match</button>
          <details className="ms-rules"><summary>What the simulator counts</summary>
            <ul>
              <li>FUEL into an active HUB: {SCORE_RULES.fuel} point, in AUTO and TELEOP. Into an inactive HUB: 0, shown as wasted.</li>
              <li>A ball that drops within {SCORE_RULES.graceSeconds} s after our HUB goes inactive still counts (the field keeps counting for {SCORE_RULES.graceSeconds} s).</li>
              <li>The HUB panel pulses for the last {SCORE_RULES.warnSeconds} s before it goes inactive, like the field lights.</li>
              <li>TOWER: AUTO LEVEL 1 {AUTO_TOWER_POINTS.level1}; END GAME LEVEL 1 {TOWER_POINTS.level1}, LEVEL 2 {TOWER_POINTS.level2}, LEVEL 3 {TOWER_POINTS.level3}.</li>
              <li>Our fouls give the other alliance {SCORE_RULES.minorFoul} (MINOR) or {SCORE_RULES.majorFoul} (MAJOR) points.</li>
              <li>Ranking points need the whole alliance: ENERGIZED {SCORE_RULES.rp.energized} FUEL, SUPERCHARGED {SCORE_RULES.rp.supercharged} FUEL, TRAVERSAL {SCORE_RULES.rp.traversal} TOWER points. The bars show what this robot did toward them.</li>
              <li>Keys on a laptop: F FUEL, P pass, H human player scored, R human player to robot, M minor foul, J major foul, A AUTO climb, 1 2 3 TOWER level in END GAME, U undo, Space pause.</li>
            </ul>
          </details>
        </section>
        <History rows={data.history} nameOf={nameOf} members={data.members} />
      </div>
    </main>
  )
}

/** Trends across saved simulated matches, then the list. */
function History({ rows, nameOf, members }) {
  const [driver, setDriver] = useState('')
  const shown = useMemo(() => rows.filter((m) => !driver || m.driver_id === driver), [rows, driver])
  const trend = useMemo(() => simTrend(shown).slice(-20), [shown])
  const drivers = useMemo(() => [...new Set(rows.map((m) => m.driver_id).filter(Boolean))].map((id) => ({ id, name: nameOf(id) || 'Unknown' })).sort((a, b) => a.name.localeCompare(b.name)), [rows, members]) // eslint-disable-line react-hooks/exhaustive-deps
  const byDriver = useMemo(() => drivers.map((d) => {
    const pts = simTrend(rows.filter((m) => m.driver_id === d.id)).map((x) => x.points).filter((v) => v !== null)
    return { ...d, n: pts.length, avg: pts.length ? Math.round(pts.reduce((a, b) => a + b, 0) / pts.length) : null, best: pts.length ? Math.max(...pts) : null, last: pts.length ? pts[pts.length - 1] : null }
  }).filter((d) => d.n), [drivers, rows])
  return (
    <section className="ms-history" aria-label="Simulated matches">
      <div className="ms-hist-head"><h2 className="ba-h3">Simulated matches <span className="hud-tnum">{rows.length}</span></h2>
        {drivers.length > 0 && <label className="ba-field ms-driver-pick"><span>Driver</span><select aria-label="Trend driver" value={driver} onChange={(e) => setDriver(e.target.value)}><option value="">Everyone</option>{drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}</div>
      {!rows.length ? <p className="ba-muted">None yet. Run one, and its points, FUEL, human player and fouls chart here.</p> : <>
        <div className="ms-trends" data-testid="sim-trends">
          <BarTrend title="Points" data={trend} series={[{ key: 'points', cls: 'ms-s-pts', label: 'points' }]} />
          <BarTrend title="FUEL scored and wasted" data={trend} series={[{ key: 'fuel', cls: 'ms-s-fuel', label: 'scored' }, { key: 'wasted', cls: 'ms-s-waste', label: 'wasted (HUB inactive)' }]} />
          <BarTrend title="Human player FUEL" data={trend} series={[{ key: 'hp', cls: 'ms-s-hp', label: 'scored' }]} />
          <BarTrend title="Foul points given away" data={trend} series={[{ key: 'fouls', cls: 'ms-s-foul', label: 'to them' }]} lowerIsBetter />
        </div>
        {byDriver.length > 0 && <table className="ms-drivers" data-testid="sim-by-driver"><caption>By driver (simulated matches only; the Driver Score itself is on the driver leaderboard)</caption>
          <thead><tr><th scope="col">Driver</th><th scope="col">Matches</th><th scope="col">Avg</th><th scope="col">Best</th><th scope="col">Last</th></tr></thead>
          <tbody>{byDriver.map((d) => <tr key={d.id}><th scope="row"><Link to="/drivers">{d.name}</Link></th><td className="hud-tnum">{d.n}</td><td className="hud-tnum">{d.avg}</td><td className="hud-tnum">{d.best}</td><td className="hud-tnum">{d.last}</td></tr>)}</tbody></table>}
        <ol className="ba-history">{shown.slice(0, 30).map((m) => {
          const counted = m.auto_fuel != null || m.teleop_fuel != null || m.tower != null || m.hp_scored != null
          return (
            <li key={m.id} data-sim-row={m.id}><div className="ba-run-top"><strong>{when(m.started_at)} · {m.alliance} alliance</strong><span className="ms-pts hud-tnum">{counted ? rowPoints(m).ours : '--'} <small>pts</small></span></div>
              <div className="ba-run-nums hud-mono"><span>FUEL {m.auto_fuel ?? '--'} + {m.teleop_fuel ?? '--'}{m.fuel_wasted ? ` · ${m.fuel_wasted} wasted` : ''}</span><span>TOWER {m.auto_tower === 'level1' ? 'AUTO L1 · ' : ''}{towerLabel(m.tower)}</span>
                <span>HP {nameOf(m.human_player_id) || '--'}{m.hp_scored != null ? ` ${m.hp_scored} in · ${m.hp_fed ?? 0} fed` : ''}</span><span>Driver {nameOf(m.driver_id) || '--'}</span>
                {(m.fouls_minor || m.fouls_major) ? <span>Fouls {m.fouls_minor ?? 0} minor · {m.fouls_major ?? 0} major</span> : null}
                <span>Auto {m.auto_result ?? '--'}</span><span>{m.voltage_before ?? '--'} → {m.voltage_after ?? '--'} V</span></div>
              {Array.isArray(m.phases) && m.phases.length > 0 && <PhaseStrip phases={m.phases} />}
              {(m.human_notes || m.problems) && <p className="ba-run-note">{m.human_notes}{m.human_notes && m.problems ? ' · ' : ''}{m.problems}</p>}</li>)
        })}</ol></>}
    </section>
  )
}

/** A small bar chart of one or two series over saved matches, newest on the right. */
function BarTrend({ title, data, series, lowerIsBetter = false }) {
  const vals = data.map((d) => series.reduce((n, s) => n + (d[s.key] ?? 0), 0))
  const any = data.some((d) => series.some((s) => d[s.key] !== null && d[s.key] !== undefined))
  const max = Math.max(1, ...vals)
  const first = series[0].key
  const nums = data.map((d) => d[first]).filter((v) => v !== null && v !== undefined)
  const last = nums.length ? nums[nums.length - 1] : null
  const best = nums.length ? (lowerIsBetter ? Math.min(...nums) : Math.max(...nums)) : null
  const w = 100 / Math.max(data.length, 1)
  return (
    <figure className="ms-trend">
      <figcaption><span>{title}</span><b className="hud-tnum">{last ?? '--'}</b><i className="hud-mono">{best !== null ? `best ${best}` : ''}</i></figcaption>
      {!any ? <p className="ba-muted">Not counted yet.</p> : (
        <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`${title}, oldest to newest: ${data.map((d) => series.map((s) => d[s.key] ?? 'not counted').join(' and ')).join(', ')}`}>
          <line className="ms-axis" x1="0" y1="39.5" x2="100" y2="39.5" />
          {data.map((d, i) => {
            let y = 39.5
            return <g key={d.id}>{series.map((s) => {
              const v = d[s.key]
              if (v === null || v === undefined || v === 0) return null
              const h = (v / max) * 37
              y -= h
              return <rect key={s.key} className={s.cls} x={i * w + w * 0.15} y={y} width={w * 0.7} height={h} />
            })}</g>
          })}
        </svg>)}
      <div className="ms-legend">{series.map((s) => <span key={s.key}><i className={s.cls} />{s.label}</span>)}{data.length > 1 && <span className="hud-mono">{shortDay(data[0].at)} to {shortDay(data[data.length - 1].at)}</span>}</div>
    </figure>
  )
}

/** One saved match's phases, compact: scored over wasted per phase. */
function PhaseStrip({ phases }) {
  return (
    <div className="ms-strip" aria-label="FUEL by phase">{phases.map((p) => (
      <span key={p.key} className="hud-mono"><b>{PHASE_SHORT[p.key] ?? p.key}</b> {(p.fuel ?? 0) + (p.hp ?? 0)}{p.wasted ? `/${p.wasted}x` : ''}</span>))}</div>
  )
}

function Runner({ run, alliance, pad, crew, battery, routine, onEnd, onAbort }) {
  const [now, setNow] = useState(() => Date.now())
  const [paused, setPaused] = useState(false)
  const [events, setEvents] = useState([])
  const [autoTower, setAutoTower] = useState(null)
  const [tower, setTower] = useState(null)
  const [flash, setFlash] = useState(null)
  const offset = useRef(0) // ms spent paused
  const pausedAt = useRef(null)
  const fired = useRef(new Set(cueTimes().filter((c) => c.at > 0 && c.at < (run.offset ?? 0)).map((c) => `${c.kind}:${c.at}`)))
  const ended = useRef(false)
  const cues = useCues()
  const root = useRef(null)
  const start = Date.parse(run.startedAt)
  useEffect(() => { cues.unlock(); root.current?.requestFullscreen?.().catch(() => {}); return () => { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}) } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (paused) return undefined; const t = setInterval(() => setNow(Date.now()), 100); return () => clearInterval(t) }, [paused])
  const elapsed = Math.max(0, ((paused ? pausedAt.current : now) - start - offset.current) / 1000) + (run.offset ?? 0)
  const st = matchState(elapsed, run.inactiveFirst)
  const finish = () => { if (ended.current) return; ended.current = true; onEnd({ endedAt: new Date().toISOString(), events, autoTower, tower }) }
  useEffect(() => {
    for (const c of cueTimes()) {
      const key = `${c.kind}:${c.at}`
      if (elapsed >= c.at && elapsed < c.at + 1.5 && !fired.current.has(key)) { fired.current.add(key); cues.play(c.kind) }
    }
    if (st.done) finish()
  }, [elapsed]) // eslint-disable-line react-hooks/exhaustive-deps
  const togglePause = () => { if (paused) { offset.current += Date.now() - pausedAt.current; setPaused(false); setNow(Date.now()) } else { pausedAt.current = Date.now(); setPaused(true) } }
  const tap = (k) => {
    if (paused || st.done) return
    setEvents((e) => [...e, { t: Math.round(elapsed * 10) / 10, k }])
    setFlash(`${k}:${Date.now()}`)
  }
  const undo = () => setEvents((e) => e.slice(0, -1))
  const keys = useRef({})
  keys.current = { tap, undo, togglePause, inEnd: st.phase.key === 'endgame', setTower, setAutoTower }
  useEffect(() => {
    const onKey = (e) => {
      if (e.target?.closest?.('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase(), c = keys.current
      if (KEYS[k]) { e.preventDefault(); c.tap(KEYS[k]) }
      else if (k === 'u' || k === 'backspace') { e.preventDefault(); c.undo() }
      else if (k === ' ') { e.preventDefault(); c.togglePause() }
      else if (k === 'a') c.setAutoTower((v) => (v === 'level1' ? null : 'level1'))
      else if (c.inEnd && ['1', '2', '3'].includes(k)) c.setTower(`level${k}`)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const ours = st.active[alliance], theirs = st.active[alliance === 'red' ? 'blue' : 'red']
  const cd = hubCountdown(elapsed, alliance, run.inactiveFirst)
  const counts = hubCounts(elapsed, alliance, run.inactiveFirst)
  const sum = summarize(events, { alliance, inactiveFirst: run.inactiveFirst, autoTower, tower })
  const warn = MATCH_SECONDS - elapsed <= 10 && !st.done
  const next = PHASES[st.index + 1]
  const inAuto = st.phase.key === 'auto' || st.phase.key === 'gap'
  const inEnd = st.phase.key === 'endgame'
  const countdown = cd.changeIn === null ? (st.done ? '' : 'stays active to the end') : `${cd.active ? 'goes inactive' : 'goes active'} in ${Math.ceil(cd.changeIn)} s`
  const last = events[events.length - 1]
  return (
    <div ref={root} className={`ms-run ms-run-${alliance}${warn ? ' ms-warn' : ''}${pad ? ' ms-live' : ''}${paused ? ' ms-paused' : ''}`} data-phase={st.phase.key} role="timer" aria-live="off">
      <div className="ms-top"><span className="ms-crew">{[crew.driver && `Driver ${crew.driver}`, crew.operator && `Operator ${crew.operator}`, crew.human && `HP ${crew.human}`, crew.coach && `Coach ${crew.coach}`].filter(Boolean).join(' · ')}</span>
        <span className="ms-meta">{[battery && `Battery ${battery}`, routine && `Auto ${routine}`, `${run.inactiveFirst.toUpperCase()} inactive first`].filter(Boolean).join(' · ')}</span></div>
      <div className="ms-board">
        <div className="ms-phase" data-testid="sim-phase">{st.phase.label}</div>
        <div className="ms-clock hud-tnum" data-testid="sim-clock">{fmtClock(st.periodClock)}</div>
        <div className="ms-sub hud-tnum">{paused ? 'PAUSED · ' : ''}{st.phase.period === 'teleop' ? `${fmtClock(st.remainingInPhase)} left in ${st.phase.label}` : st.phase.period === 'pause' ? 'Field scoring AUTO' : 'Robots on their own'}{next ? ` · next ${next.label}` : ''}</div>
        <div className="ms-hubs">
          <div className={`ms-hub ms-hub-${alliance}${ours ? ' ms-hub-on' : ''}${cd.warn ? ' ms-hub-warn' : ''}`} data-testid="sim-our-hub"><span>OUR HUB</span><b>{ours ? 'ACTIVE' : st.phase.key === 'gap' ? 'SCORING' : 'INACTIVE'}</b>
            <i data-testid="sim-countdown">{countdown}</i></div>
          <div className={`ms-hub ms-hub-${alliance === 'red' ? 'blue' : 'red'}${theirs ? ' ms-hub-on' : ''}`}><span>THEIR HUB</span><b>{theirs ? 'ACTIVE' : 'INACTIVE'}</b></div>
        </div>
        <div className="ms-bar" aria-hidden="true">{PHASES.map((p, i) => <i key={p.key} style={{ flexGrow: p.seconds }} className={i < st.index ? 'ms-done' : i === st.index ? 'ms-now' : ''} />)}</div>
      </div>
      {pad && (
        <div className="ms-pad-wrap">
          <div className="ms-score" data-testid="sim-score">
            <div className="ms-score-main"><span>OUR POINTS</span><b className="hud-tnum ms-bump" key={flash ?? 'start'} data-testid="sim-points">{sum.points.ours}</b></div>
            <dl className="hud-mono">
              <div><dt>FUEL</dt><dd>{sum.totals.fuel}{sum.totals.wasted ? ` (+${sum.totals.wasted} wasted)` : ''}</dd></div>
              <div><dt>PASSES</dt><dd>{sum.totals.pass}</dd></div>
              <div><dt>HP</dt><dd>{sum.totals.hp} in · {sum.totals.feed} fed</dd></div>
              <div><dt>FOULS</dt><dd>{sum.totals.minor} minor · {sum.totals.major} major · {sum.points.toThem} to them</dd></div>
            </dl>
            <div className="ms-rp" aria-label="Toward ranking points">{sum.rp.map((r) => <span key={r.key} className={r.met ? 'ms-rp-met' : ''}><i style={{ width: `${Math.round(r.share * 100)}%` }} />{r.label} {r.have}/{r.need}</span>)}</div>
          </div>
          <div className={`ms-pad${counts ? '' : ' ms-pad-off'}`}>
            <button className="ms-tap ms-tap-fuel" onClick={() => tap('fuel')} disabled={paused || st.done} aria-label="FUEL in our HUB">
              <b>+1 FUEL</b><small>{counts ? (inAuto ? 'AUTO · 1 pt' : '1 pt') : 'HUB INACTIVE · 0 pts'}</small></button>
            <button className="ms-tap ms-tap-pass" onClick={() => tap('pass')} disabled={paused || st.done} aria-label="Robot passed FUEL"><b>PASS</b><small>to our zone · 0 pts</small></button>
            <button className="ms-tap ms-tap-hp" onClick={() => tap('hp')} disabled={paused || st.done} aria-label="Human player scored"><b>HP +1</b><small>into HUB</small></button>
            <button className="ms-tap ms-tap-feed" onClick={() => tap('feed')} disabled={paused || st.done} aria-label="Human player fed the robot"><b>HP FEED</b><small>to robot</small></button>
            <button className="ms-tap ms-tap-foul" onClick={() => tap('minor')} disabled={paused || st.done} aria-label="Minor foul"><b>MINOR</b><small>foul · {SCORE_RULES.minorFoul} to them</small></button>
            <button className="ms-tap ms-tap-foul" onClick={() => tap('major')} disabled={paused || st.done} aria-label="Major foul"><b>MAJOR</b><small>foul · {SCORE_RULES.majorFoul} to them</small></button>
            <button className="ms-tap ms-tap-undo" onClick={undo} disabled={!events.length} aria-label="Undo"><b>UNDO</b><small>{last ? `last: ${TAP_SHORT[last.k] ?? last.k}` : 'nothing yet'}</small></button>
          </div>
          <div className="ms-climb">
            {(inAuto || autoTower) && <button className="ba-btn ms-climb-btn" aria-pressed={autoTower === 'level1'} onClick={() => setAutoTower(autoTower === 'level1' ? null : 'level1')}>AUTO climb L1 · {AUTO_TOWER_POINTS.level1}</button>}
            {(inEnd || tower) && <fieldset className="ba-seg ms-tower"><legend>TOWER at the end</legend><div className="ba-seg-opts">{TOWERS.filter(([k]) => k !== 'none').map(([k, l]) => <button key={k} type="button" aria-pressed={tower === k} onClick={() => setTower(tower === k ? null : k)}>{l}</button>)}</div></fieldset>}
          </div>
        </div>
      )}
      <div className="ms-controls">
        <button className="ba-btn" onClick={togglePause}>{paused ? 'Resume' : 'Pause'}</button>
        <button className="ba-btn" onClick={finish}>End now</button>
        <button className="ba-btn" onClick={onAbort}>Abandon</button>
      </div>
    </div>
  )
}

/** The per-phase chart after the match: scored, human player and wasted FUEL in each phase. */
function PhaseChart({ summary }) {
  const max = Math.max(1, ...summary.phases.map((p) => p.fuel + p.hp + p.wasted + p.hpWasted))
  return (
    <figure className="ms-phase-chart" data-testid="sim-phase-chart">
      <figcaption>FUEL by phase</figcaption>
      <div className="ms-pc-cols">{summary.phases.map((p) => {
        const h = (v) => `${(v / max) * 100}%`
        return (
          <div key={p.key} className="ms-pc-col" data-phase={p.key}>
            <b className="hud-tnum">{p.fuel + p.hp}{p.wasted + p.hpWasted ? <small> +{p.wasted + p.hpWasted}x</small> : null}</b>
            <div className="ms-pc-bar" aria-hidden="true">
              <i className="ms-s-waste" style={{ height: h(p.wasted + p.hpWasted) }} />
              <i className="ms-s-hp" style={{ height: h(p.hp) }} />
              <i className="ms-s-fuel" style={{ height: h(p.fuel) }} />
            </div>
            <span className="hud-mono">{PHASE_SHORT[p.key]}</span>
            <span className={`ms-pc-hub hud-mono ms-pc-${p.ourHub}`}>{p.key === 'auto' || p.key === 'transition' || p.key === 'endgame' ? 'BOTH ON' : p.ourHub === 'active' ? 'OURS ON' : 'OURS OFF'}</span>
          </div>)
      })}</div>
      <div className="ms-legend"><span><i className="ms-s-fuel" />robot FUEL scored</span><span><i className="ms-s-hp" />human player scored</span><span><i className="ms-s-waste" />wasted, HUB inactive (x)</span></div>
    </figure>
  )
}

function After({ setup, run, data, nameOf, onSaved, onDiscard }) {
  const events = run.events ?? []
  const live = useMemo(() => summarize(events, { alliance: setup.alliance, inactiveFirst: run.inactiveFirst }), [events, setup.alliance, run.inactiveFirst])
  const counted = events.length > 0
  const [v, setV] = useState({ autoResult: '', autoFuel: counted ? String(live.totals.autoFuel) : '', teleopFuel: counted ? String(live.totals.teleopFuel) : '', tower: run.tower ?? '', autoTower: run.autoTower ?? '', vb: '', va: '', brownout: 'no', human: '', problems: '' })
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const num = (s) => readNumber(s)
  const summary = useMemo(() => summarize(events, { alliance: setup.alliance, inactiveFirst: run.inactiveFirst, autoTower: v.autoTower || null, tower: v.tower || null }), [events, setup.alliance, run.inactiveFirst, v.autoTower, v.tower])
  // A typed FUEL total overrides the tapped one for the points shown and saved.
  const autoFuel = num(v.autoFuel), teleopFuel = num(v.teleopFuel)
  const points = { ...summary.points }
  points.autoFuel = (autoFuel ?? 0) * SCORE_RULES.fuel; points.teleopFuel = (teleopFuel ?? 0) * SCORE_RULES.fuel
  points.ours = points.autoFuel + points.teleopFuel + points.hp + points.autoTower + points.tower
  const seconds = Math.round((Date.parse(run.endedAt ?? new Date().toISOString()) - Date.parse(run.startedAt)) / 1000)
  async function save(e) {
    e.preventDefault()
    if (setup.routine && !v.autoResult) { setErr('How did the auto go?'); return }
    for (const [k, label] of [['autoFuel', 'Auto FUEL'], ['teleopFuel', 'Teleop FUEL']]) { const n = num(v[k]); if (Number.isNaN(n) || (n !== null && (!Number.isInteger(n) || n < 0 || n > 500))) { setErr(`${label} is a whole number from 0 to 500.`); return } }
    setSaving(true); setErr('')
    const base = {
      p_started_at: run.startedAt, p_ended_at: run.endedAt ?? new Date().toISOString(), p_alliance: setup.alliance, p_inactive_first: run.inactiveFirst,
      p_driver: setup.driver || null, p_operator: setup.operator || null, p_human_player: setup.human || null, p_drive_coach: setup.coach || null,
      p_battery: setup.battery || null, p_routine: setup.routine || null, p_auto_result: v.autoResult || null, p_auto_fuel: num(v.autoFuel), p_teleop_fuel: num(v.teleopFuel),
      p_tower: v.tower || null, p_voltage_before: num(v.vb), p_voltage_after: num(v.va), p_brownout: v.brownout, p_human_notes: v.human.trim() || null, p_problems: v.problems.trim() || null,
    }
    const cols = tallyColumns(summary)
    const logDrive = !!setup.driver && setup.logDrive !== false
    try {
      const r = await writeVia(supabase, 'sim_save_match_live', {
        p_started_at: base.p_started_at, p_ended_at: base.p_ended_at, p_alliance: base.p_alliance, p_inactive_first: base.p_inactive_first,
        p_driver: base.p_driver, p_operator: base.p_operator, p_human_player: base.p_human_player, p_drive_coach: base.p_drive_coach,
        p_battery: base.p_battery, p_routine: base.p_routine, p_auto_result: base.p_auto_result, p_auto_fuel: base.p_auto_fuel, p_teleop_fuel: base.p_teleop_fuel,
        p_tower: base.p_tower, p_voltage_before: base.p_voltage_before, p_voltage_after: base.p_voltage_after, p_brownout: base.p_brownout, p_human_notes: base.p_human_notes, p_problems: base.p_problems,
        p_auto_tower: v.autoTower || null,
        p_fuel_wasted: counted ? cols.fuel_wasted : null, p_hp_scored: counted ? cols.hp_scored : null, p_hp_fed: counted ? cols.hp_fed : null,
        p_fouls_minor: counted ? cols.fouls_minor : null, p_fouls_major: counted ? cols.fouls_major : null, p_phases: counted ? cols.phases : null, p_log_drive: logDrive })
      let note = ''
      if (r.error && isMissingFunction(r.error)) {
        // Before 0055: the FUEL totals and TOWER still save through 0028's function.
        done(await writeVia(supabase, 'sim_save_match', base))
        note = ' The phase breakdown, human player and fouls wait for migration 0055.'
      } else {
        const saved = done(r)
        if (saved?.notes?.length) note = ` ${saved.notes.join(' ')}`
        else if (saved?.drive_session_id) note = ` ${Math.max(1, Math.round(seconds / 60))} min of drive time for ${nameOf(setup.driver)}.`
      }
      await onSaved(`Match saved, ${points.ours} points${setup.routine ? ', auto run logged' : ''}${setup.battery ? ', battery run logged' : ''}.${note}`)
    } catch (x) { setErr(errText(x)); setSaving(false) }
  }
  return (
    <main className="ba-wrap ms-sim" data-page="match-sim-after">
      <header className="ba-head"><div><span className="ba-eyebrow">Match over · {fmtClock(seconds)} run</span><h1 className="ba-title">How the match went</h1><p className="ba-sub">Check the counts, then save. It feeds the auto log, the battery log and the driver's drive time too. Leave a field blank if nobody counted it.</p></div></header>
      <div className="ms-cols ms-after-cols">
        <section className="ms-result" aria-label="Breakdown">
          <div className="ms-total"><div><span>OUR POINTS</span><b className="hud-tnum" data-testid="sim-final-points">{points.ours}</b></div>
            <dl className="hud-mono"><div><dt>AUTO FUEL</dt><dd>{points.autoFuel}</dd></div><div><dt>TELEOP FUEL</dt><dd>{points.teleopFuel}</dd></div><div><dt>HUMAN PLAYER</dt><dd>{points.hp}</dd></div>
              <div><dt>TOWER</dt><dd>{points.autoTower + points.tower}</dd></div><div><dt>FOULS TO THEM</dt><dd>{points.toThem}</dd></div></dl></div>
          {counted ? <>
            <PhaseChart summary={summary} />
            <div className="ms-phase-scroll"><table className="ms-phase-table" data-testid="sim-phase-table"><caption>Every phase</caption>
              <thead><tr><th scope="col">Phase</th><th scope="col">Our HUB</th><th scope="col">FUEL</th><th scope="col">Wasted</th><th scope="col">HP in</th><th scope="col">HP fed</th><th scope="col">Passes</th><th scope="col">Fouls</th></tr></thead>
              <tbody>{summary.phases.map((p) => <tr key={p.key}><th scope="row">{p.label}</th><td>{p.ourHub === 'active' ? 'Active' : 'Inactive'}</td><td className="hud-tnum">{p.fuel}</td><td className="hud-tnum">{p.wasted + p.hpWasted}</td><td className="hud-tnum">{p.hp}</td><td className="hud-tnum">{p.feed}</td><td className="hud-tnum">{p.pass}</td><td className="hud-tnum">{p.minor + p.major}</td></tr>)}</tbody>
            </table></div>
            <div className="ms-rp ms-rp-after" aria-label="Toward ranking points">{summary.rp.map((r) => <span key={r.key} className={r.met ? 'ms-rp-met' : ''}><i style={{ width: `${Math.round(r.share * 100)}%` }} />{r.label} {r.have}/{r.need} {r.unit}{r.met ? ' · met' : ''}</span>)}</div>
          </> : <p className="ba-muted">Nobody tapped during the match, so there is no phase breakdown. Type the FUEL totals if someone counted.</p>}
        </section>
        <form className="ba-form ms-after" onSubmit={save}>
          {setup.routine && <fieldset className="ba-seg"><legend>Auto ({data.routines.find((r) => r.id === setup.routine)?.name})</legend><div className="ba-seg-opts au-results">{RESULTS.map((x) => <button type="button" key={x.key} className={`au-res-${x.key}`} aria-pressed={v.autoResult === x.key} onClick={() => setV({ ...v, autoResult: x.key })}>{x.label}</button>)}</div></fieldset>}
          <div className="ba-grid2">
            <label className="ba-num"><span>Robot FUEL in auto</span><span className="ba-num-box"><input inputMode="numeric" value={v.autoFuel} onChange={(e) => setV({ ...v, autoFuel: e.target.value })} placeholder="--" aria-label="FUEL in auto" /></span></label>
            <label className="ba-num"><span>Robot FUEL in teleop</span><span className="ba-num-box"><input inputMode="numeric" value={v.teleopFuel} onChange={(e) => setV({ ...v, teleopFuel: e.target.value })} placeholder="--" aria-label="FUEL in teleop" /></span></label>
          </div>
          <fieldset className="ba-seg"><legend>AUTO climb</legend><div className="ba-seg-opts">{AUTO_TOWERS.map(([k, l]) => <button key={k} type="button" aria-pressed={v.autoTower === k} onClick={() => setV({ ...v, autoTower: v.autoTower === k ? '' : k })}>{l}</button>)}</div></fieldset>
          <fieldset className="ba-seg"><legend>TOWER at the end</legend><div className="ba-seg-opts">{TOWERS.map(([k, l]) => <button key={k} type="button" aria-pressed={v.tower === k} onClick={() => setV({ ...v, tower: v.tower === k ? '' : k })}>{l}</button>)}</div></fieldset>
          {setup.battery && <><div className="ba-grid2">
            <label className="ba-num"><span>Battery before</span><span className="ba-num-box"><input inputMode="decimal" value={v.vb} onChange={(e) => setV({ ...v, vb: e.target.value })} placeholder="--" aria-label="Battery before" /><i>V</i></span></label>
            <label className="ba-num"><span>After</span><span className="ba-num-box"><input inputMode="decimal" value={v.va} onChange={(e) => setV({ ...v, va: e.target.value })} placeholder="--" aria-label="Battery after" /><i>V</i></span></label>
          </div>
          <fieldset className="ba-seg"><legend>Brownout</legend><div className="ba-seg-opts">{[['no', 'No'], ['yes', 'Yes'], ['unknown', 'Not sure']].map(([k, l]) => <button key={k} type="button" aria-pressed={v.brownout === k} onClick={() => setV({ ...v, brownout: k })}>{l}</button>)}</div></fieldset></>}
          <label className="ba-field"><span>Human player notes</span><textarea value={v.human} onChange={(e) => setV({ ...v, human: e.target.value })} rows={2} maxLength={1000} placeholder="CHUTE timing, throws from the OUTPOST, misses" /></label>
          <label className="ba-field"><span>Problems</span><textarea value={v.problems} onChange={(e) => setV({ ...v, problems: e.target.value })} rows={2} maxLength={1000} placeholder="What broke, stuck or went wrong" /></label>
          <p className="ba-muted">HUB inactive first: {run.inactiveFirst}. {setup.driver && setup.logDrive !== false ? `Saving logs the match as drive time for ${nameOf(setup.driver)}, which counts toward the Driver Score.` : 'No drive time is logged.'}</p>
          {err && <p className="ba-error" role="alert">{err}</p>}
          <div className="ba-row"><button className="ba-primary ba-save" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save match'}</button><button type="button" className="ba-btn" onClick={onDiscard}>Discard</button></div>
        </form>
      </div>
    </main>
  )
}
