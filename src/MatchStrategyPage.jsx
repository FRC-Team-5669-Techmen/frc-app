import ReadAge from './ReadAge'
// Match strategy (ledger 0046, migration 0060).
//   /strategy/:eventId              our matches: predicted score, win chance,
//                                   Must win / Swing, bonus RP, plan status
//   /strategy/:eventId/:matchKey    one match: six team cards, the shared
//                                   plan (roles, autos, note, drawing)
//   ?view=drive                     the drive team view: big and simple
//
// Numbers come from the pick board's rows (src/scouting/board.js, never
// re-derived) through src/strategy/predict.js. The plan is edited on the
// device first (a draft in the scouting store) and sent with the version it
// was edited from, so no signal loses nothing and nobody overwrites another
// person's plan without seeing it (src/strategy/sync.js).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from './supabase'
import { writeVia } from './writeVia'
import { isSchemaMissing } from './schemaMissing'
import { useStrategyData } from './strategy/useStrategyData'
import { FLAG_TEXT, matchLabel, pct } from './strategy/predict'
import {
  DEFAULT_PLAYS, KINDS, LIMITS, PHASES, canEditPlan, cleanPlays, emptyPlan, planProblem, playsOf, restorePlan, samePlan, suggestRoles, threatOf,
} from './strategy/plan'
import { draftKey, draftPending, flushDrafts, makeDraft, markPending, sendDraft } from './strategy/sync'
import FieldPad, { INKS, inkOf } from './strategy/FieldPad'
import './MatchStrategyPage.css'

const fmt = v => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v)) : '--')
const ord = n => (n ? `${n}${[, 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th'}` : '--')
const errText = e => e?.message || String(e || 'Something went wrong.')

export default function MatchStrategyPage({ session, hasRole = () => false }) {
  const { eventId, matchKey } = useParams()
  const uid = session?.user?.id
  const staff = ['admin', 'mentor', 'lead'].some(hasRole)
  if (!uid || (hasRole('parent') && !staff)) {
    return <main className="stg-wrap"><h1>Match strategy</h1><p className="stg-help" data-strategy-refused>Match strategy is for students and staff.</p><Link to="/dashboard">Back to dashboard</Link></main>
  }
  return <Strategy key={`${uid}:${eventId}`} uid={uid} eventId={eventId} matchKey={matchKey ? String(matchKey).toLowerCase() : null} />
}

function Strategy({ uid, eventId, matchKey }) {
  const d = useStrategyData(uid, eventId)
  const [params] = useSearchParams()
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  // Send any drafts left from no signal, on open and when the signal returns.
  const { store, reload } = d
  useEffect(() => {
    if (!store || !online || d.missing) return
    let live = true
    flushDrafts({ store, client: supabase, memberId: uid, eventId }).then(r => { if (live && r.sent.length) reload() }).catch(() => {})
    return () => { live = false }
  }, [store, online, uid, eventId, d.missing, reload])

  if (d.denied) return <main className="stg-wrap"><h1>Match strategy</h1><p className="stg-help" data-strategy-refused>Match strategy is for students and staff who can scout.</p><Link to="/scouting">Back to scouting</Link></main>
  const entry = matchKey ? d.outlook.list.find(o => o.key === matchKey) : null
  if (matchKey && params.get('view') === 'drive') return <DriveView d={d} eventId={eventId} matchKey={matchKey} entry={entry} />
  if (matchKey) return <MatchView d={d} uid={uid} eventId={eventId} matchKey={matchKey} entry={entry} online={online} />
  return <ListView d={d} eventId={eventId} online={online} />
}

function Ages({ d }) {
  return <small><ReadAge label="Feed" at={d.results?.fetched_at} /> · <ReadAge label="Scouts" at={d.data?.cachedAt} /> · <ReadAge label="Plans" at={d.shared?.readAt} /></small>
}

function Notes({ d, online }) {
  return <>
    <Ages d={d} />
    {d.missing && <p className="stg-note" data-strategy-missing>Shared plans are not set up yet. You can still see predictions; plans stay on this device until they are.</p>}
    {!online && <p className="stg-note" data-strategy-offline>No signal. Showing the last copy; changes wait on this device.</p>}
    {d.error && <p className="stg-error" role="alert">{d.error}</p>}
  </>
}

function Gauge({ chance, color, big = false }) {
  const w = Number.isFinite(chance) ? Math.round(chance * 100) : 0
  return (
    <div className={`stg-gauge ${big ? 'stg-gauge-big' : ''}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={w} aria-label="Our win chance">
      <span className={`stg-gauge-fill stg-${color}`} style={{ width: `${w}%` }} />
      <b>{pct(chance)}</b><i>win</i>
    </div>
  )
}

function Flag({ flag }) {
  if (!flag) return null
  return <span className={`stg-flag stg-flag-${flag}`} data-flag={flag}>{flag === 'must' ? '!! ' : flag === 'swing' ? '~ ' : ''}{FLAG_TEXT[flag]}</span>
}

function ListView({ d, eventId, online }) {
  const { outlook, plans } = d
  const next = outlook.list.find(o => !o.played)
  const counts = outlook.list.reduce((c, o) => { if (o.flag) c[o.flag] = (c[o.flag] ?? 0) + 1; return c }, {})
  return (
    <main className="stg-wrap" data-strategy-list>
      <header className="stg-top">
        <Link className="stg-back" to={`/scouting/${eventId}`}>← Event scouting</Link>
        <div className="stg-title">
          <span className="stg-eyebrow">{d.event?.title ?? 'Event'} · {d.ourTeam}</span>
          <h1>Match strategy</h1>
        </div>
        <div className="stg-chips">
          <span className="stg-chip" data-projected-rank>Projected {ord(outlook.projectedRank)} of {outlook.teams || '--'}</span>
          <span className="stg-chip">Captain line {outlook.captains}</span>
          {counts.must ? <span className="stg-chip stg-chip-must">{counts.must} must win</span> : null}
          <Link className="stg-btn" to={`/scouting/${eventId}/board`}>Pick board</Link>
        </div>
      </header>
      <Notes d={d} online={online} />
      {d.loading && <p className="stg-help">Loading…</p>}
      {!d.loading && !d.error && !outlook.list.length && (
        <p className="stg-note" data-strategy-empty>No schedule with {d.ourTeam} yet. It appears here once The Blue Alliance posts the qualification schedule.</p>
      )}
      {next && <NextUp o={next} eventId={eventId} plan={plans.get(next.key)} />}
      {outlook.list.length > 0 && (
        <ol className="stg-grid" aria-label="Our matches">
          {outlook.list.map(o => <MatchCard key={o.key} o={o} eventId={eventId} plan={plans.get(o.key)} next={o === next} />)}
        </ol>
      )}
      {outlook.list.length > 0 && (
        <p className="stg-foot">Score = sum of each robot's expected points (pick board, times reliability). Spread {fmt(outlook.spread.sd)} points{outlook.spread.measured ? `, measured on ${outlook.spread.n} played alliances` : ', estimated until 8 alliances have played'}. Must win: a win keeps us in the top {outlook.captains}, a loss drops us out.</p>
      )}
      {d.access.manager && !d.missing && <PlaysEditor d={d} eventId={eventId} />}
    </main>
  )
}

function NextUp({ o, eventId, plan }) {
  return (
    <section className={`stg-next stg-edge-${o.color}`} data-next-up>
      <div>
        <span className="stg-eyebrow">Next up</span>
        <h2>{matchLabel(o.key)} <span className={`stg-side stg-${o.color}`}>{o.color.toUpperCase()}</span> <Flag flag={o.flag} /></h2>
        <p className="stg-teams">With <b>{o.partners.join(' · ')}</b> vs <b>{o.opponents.join(' · ')}</b></p>
      </div>
      <div className="stg-score stg-score-big"><b>{fmt(o.prediction.ours)}</b><span>to</span><b>{fmt(o.prediction.theirs)}</b></div>
      <Gauge chance={o.chance} color={o.color} big />
      <div className="stg-next-go">
        <Link className="stg-btn stg-primary" to={`/strategy/${eventId}/${o.key}`}>{plan ? 'Open plan' : 'Make plan'}</Link>
        <Link className="stg-btn" to={`/strategy/${eventId}/${o.key}?view=drive`}>Drive team view</Link>
      </div>
    </section>
  )
}

function MatchCard({ o, eventId, plan, next }) {
  return (
    <li className={`stg-card stg-edge-${o.color} ${o.played ? 'stg-played' : ''} ${next ? 'stg-is-next' : ''}`} data-match={o.key} data-flag={o.flag ?? ''}>
      <Link to={`/strategy/${eventId}/${o.key}`} className="stg-card-link" aria-label={`${matchLabel(o.key)} plan`}>
        <div className="stg-card-head">
          <strong>{matchLabel(o.key)}</strong>
          <span className={`stg-side stg-${o.color}`}>{o.color.toUpperCase()}</span>
          <Flag flag={o.flag} />
          <span className={`stg-plan ${plan ? 'stg-plan-yes' : ''}`}>{plan ? '✓ Plan' : 'No plan'}</span>
        </div>
        {o.played
          ? <div className="stg-score"><b className={`stg-res stg-res-${o.result.won}`}>{o.result.won}</b><b>{fmt(o.result.ours)}</b><span>to</span><b>{fmt(o.result.theirs)}</b></div>
          : <div className="stg-score"><b>{fmt(o.prediction.ours)}</b><span>to</span><b>{fmt(o.prediction.theirs)}</b></div>}
        {!o.played && <Gauge chance={o.chance} color={o.color} />}
        <div className="stg-card-meta">
          {!o.played && o.bonus && <span title="Bonus ranking points, from played alliances that scored like this">Bonus RP {o.bonus.expected ?? '--'} ({pct(o.bonus.chance)})</span>}
          {!o.played && o.rankIfWin ? <span>W {ord(o.rankIfWin)} · L {ord(o.rankIfLoss)}</span> : null}
          {o.prediction.unknown > 0 && !o.played && <span className="stg-warn">{o.prediction.unknown} unscouted</span>}
        </div>
      </Link>
    </li>
  )
}

function PlaysEditor({ d, eventId }) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState(() => playsOf(d.plays).map(p => ({ ...p })))
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!open) setList(playsOf(d.plays).map(p => ({ ...p }))) }, [d.plays, open])
  const set = (i, k, v) => setList(l => l.map((p, j) => (j === i ? { ...p, [k]: v } : p)))
  const save = async () => {
    setBusy(true); setMsg('')
    const plays = cleanPlays(list)
    const r = await writeVia(supabase, 'match_strategy_plays_save', { p_event: eventId, p_plays: plays })
    setBusy(false)
    if (r.error) { setMsg(isSchemaMissing(r.error) ? 'Shared plans are not set up yet.' : errText(r.error)); return }
    setMsg('Plays saved.'); d.reload()
  }
  return (
    <section className="stg-plays" data-plays-editor>
      <button type="button" className="stg-btn" aria-expanded={open} onClick={() => setOpen(v => !v)}>Plays ({playsOf(d.plays).length})</button>
      {open && <>
        <p className="stg-help">Name the plays before the event. Every match plan picks one per robot.</p>
        {list.map((p, i) => (
          <div className="stg-play-row" key={i}>
            <input aria-label="Play name" value={p.label} maxLength={LIMITS.playLabel} onChange={e => set(i, 'label', e.target.value)} />
            <input aria-label="What it means" value={p.hint ?? ''} maxLength={LIMITS.playHint} onChange={e => set(i, 'hint', e.target.value)} />
            <button type="button" className="stg-btn" aria-label={`Remove ${p.label || 'play'}`} onClick={() => setList(l => l.filter((_, j) => j !== i))} disabled={list.length <= 1}>Remove</button>
          </div>
        ))}
        <div className="stg-row">
          <button type="button" className="stg-btn" onClick={() => setList(l => [...l, { label: '', hint: '' }])} disabled={list.length >= LIMITS.plays}>Add play</button>
          <button type="button" className="stg-btn" onClick={() => setList(DEFAULT_PLAYS.map(p => ({ ...p })))}>Reset</button>
          <button type="button" className="stg-btn stg-primary" onClick={save} disabled={busy}>Save plays</button>
          {msg && <span className="stg-help" role="status">{msg}</span>}
        </div>
      </>}
    </section>
  )
}

// ---------------------------------------------------------------- one match

/** The plan being edited: the device draft when there is one, else the server copy. */
function usePlan({ d, uid, eventId, matchKey }) {
  const server = d.plans.get(matchKey) ?? null
  const [draft, setDraft] = useState(null)
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState('idle')
  const [conflict, setConflict] = useState(null)
  const timer = useRef(null)
  const latest = useRef(null)

  useEffect(() => {
    let live = true
    setReady(false); setDraft(null); setConflict(null)
    if (!d.store) return
    d.store.getDraft(uid, eventId, draftKey(matchKey)).then(v => { if (live) { setDraft(v); setReady(true) } }).catch(() => live && setReady(true))
    return () => { live = false }
  }, [d.store, uid, eventId, matchKey])

  // The same plan reached the server another way (sent from the list page or
  // another tab): edit on top of the version it now has.
  useEffect(() => {
    if (draft && server && draft.base !== server.version && samePlan(draft.plan, server.plan)) setDraft(makeDraft(draft.plan, server.version, draft.at))
  }, [draft, server])
  const plan = useMemo(() => restorePlan(draft?.plan ?? server?.plan ?? emptyPlan()), [draft, server])
  const pending = draftPending(draft, server)

  const send = useCallback(async next => {
    if (!d.store || d.missing) return
    setStatus('sending')
    const r = await sendDraft({ client: supabase, eventId, matchKey, draft: next })
    if (latest.current !== next) return // a newer edit will send itself
    if (r.status === 'saved') {
      const kept = makeDraft(next.plan, r.row?.version, next.at)
      await d.store.saveDraft(uid, eventId, draftKey(matchKey), kept)
      markPending(eventId, matchKey, false)
      setDraft(kept); setStatus('saved'); setConflict(null)
      const plans = (d.shared?.plans ?? []).filter(p => p.match_key !== matchKey)
      d.setShared({ ...(d.shared ?? {}), plans: [...plans, r.row] })
    } else if (r.status === 'conflict') {
      setStatus('conflict'); setConflict(true); d.reload()
    } else {
      setStatus(r.status)
    }
  }, [d, uid, eventId, matchKey])

  const change = useCallback(fn => {
    const base = draft?.base ?? server?.version ?? 0
    const next = makeDraft(fn(plan), draft ? draft.base : base)
    latest.current = next
    setDraft(next); setStatus('draft')
    d.store?.saveDraft(uid, eventId, draftKey(matchKey), next).catch(() => {})
    markPending(eventId, matchKey, true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => send(next), 1200)
  }, [draft, server, plan, d.store, uid, eventId, matchKey, send])
  useEffect(() => () => clearTimeout(timer.current), [])

  const takeTheirs = async () => {
    const kept = makeDraft(restorePlan(server?.plan ?? emptyPlan()), server?.version ?? 0)
    await d.store?.saveDraft(uid, eventId, draftKey(matchKey), kept)
    markPending(eventId, matchKey, false)
    latest.current = kept; setDraft(kept); setConflict(null); setStatus('saved')
  }
  const keepMine = () => {
    const next = makeDraft(plan, server?.version ?? 0)
    latest.current = next; setDraft(next); setConflict(null)
    d.store?.saveDraft(uid, eventId, draftKey(matchKey), next).catch(() => {})
    send(next)
  }
  const saveNow = () => { if (draft) { clearTimeout(timer.current); latest.current = draft; send(draft) } }
  return { server, plan, ready, pending, status, conflict, change, takeTheirs, keepMine, saveNow }
}

function statusText(p, online, missing) {
  if (p.conflict) return 'Someone else changed this plan'
  if (missing && p.pending) return 'Kept on this device'
  if (!online && p.pending) return 'Saved on this device, sends when back online'
  if (p.status === 'sending') return 'Saving…'
  if (p.status === 'draft') return 'Editing…'
  if (p.status === 'refused') return 'Not saved: you cannot change this plan'
  if (p.status === 'offline' && p.pending) return 'Saved on this device, will retry'
  if (p.pending) return 'Not sent yet'
  return p.server ? `Saved${p.server.by_name ? ` by ${p.server.by_name}` : ''}` : 'No plan yet'
}

// A name that only repeats the number (The Blue Alliance before a team names itself) is left out.
function teamName(d, t) { const n = d.rowOf.get(t)?.name ?? ''; return n === `Team ${t}` ? '' : n }

function MatchView({ d, uid, eventId, matchKey, entry, online }) {
  const p = usePlan({ d, uid, eventId, matchKey })
  const plays = playsOf(d.plays)
  const editable = canEditPlan(d.access, matchKey)
  const robots = entry?.alliance ?? []
  const [team, setTeam] = useState(null)
  const [kind, setKind] = useState('path')
  const [phase, setPhase] = useState('auto')
  const [show, setShow] = useState('all')
  const [drawing, setDrawing] = useState(false)
  const active = team ?? robots[0] ?? d.ourTeam
  const idx = d.outlook.list.findIndex(o => o.key === matchKey)
  const prev = d.outlook.list[idx - 1], next = d.outlook.list[idx + 1]
  const problem = planProblem(p.plan)

  if (!entry) {
    return (
      <main className="stg-wrap" data-strategy-match={matchKey}>
        <header className="stg-top"><Link className="stg-back" to={`/strategy/${eventId}`}>← Our matches</Link><h1>{matchLabel(matchKey)}</h1></header>
        <Notes d={d} online={online} />
        {!d.error && <p className="stg-note">{d.loading ? 'Loading…' : `${d.ourTeam} is not in ${matchLabel(matchKey)} on the schedule we have.`}</p>}
      </main>
    )
  }

  const ours = entry.alliance.map(t => d.rowOf.get(t)).filter(Boolean)
  const theirs = entry.opponents.map(t => d.rowOf.get(t)).filter(Boolean)
  const threat = threatOf(theirs)
  const suggested = suggestRoles(ours, theirs, plays)
  const setRole = (t, v) => p.change(x => ({ ...x, roles: { ...x.roles, [t]: v || undefined } }))
  const setAuto = (t, v) => p.change(x => ({ ...x, autos: { ...x.autos, [t]: v } }))

  return (
    <main className="stg-wrap" data-strategy-match={matchKey} data-editable={editable ? 'yes' : 'no'}>
      <header className="stg-top">
        <Link className="stg-back" to={`/strategy/${eventId}`}>← Our matches</Link>
        <div className="stg-title">
          <span className="stg-eyebrow">{d.event?.title ?? 'Event'}</span>
          <h1>{matchLabel(matchKey)} <span className={`stg-side stg-${entry.color}`}>{entry.color.toUpperCase()}</span> <Flag flag={entry.flag} /></h1>
        </div>
        <div className="stg-chips">
          {prev && <Link className="stg-btn" to={`/strategy/${eventId}/${prev.key}`} aria-label={`Previous match ${matchLabel(prev.key)}`}>‹ {matchLabel(prev.key)}</Link>}
          {next && <Link className="stg-btn" to={`/strategy/${eventId}/${next.key}`} aria-label={`Next match ${matchLabel(next.key)}`}>{matchLabel(next.key)} ›</Link>}
          <Link className="stg-btn stg-primary" to={`/strategy/${eventId}/${matchKey}?view=drive`} data-drive-link>Drive team view</Link>
          {editable && <span className={`stg-chip ${p.conflict ? 'stg-chip-must' : ''}`} aria-hidden="true">{statusText(p, online, d.missing)}</span>}
        </div>
      </header>
      <Notes d={d} online={online} />

      <section className="stg-predict">
        {entry.played
          ? <div className="stg-score stg-score-big"><b className={`stg-res stg-res-${entry.result.won}`}>{entry.result.won}</b><b>{fmt(entry.result.ours)}</b><span>to</span><b>{fmt(entry.result.theirs)}</b></div>
          : <div className="stg-score stg-score-big"><b>{fmt(entry.prediction.ours)}</b><span>to</span><b>{fmt(entry.prediction.theirs)}</b></div>}
        {!entry.played && <Gauge chance={entry.chance} color={entry.color} big />}
        <div className="stg-card-meta">
          {entry.bonus && <span>Bonus RP {entry.bonus.expected ?? '--'} ({pct(entry.bonus.chance)})</span>}
          {entry.rankIfWin ? <span>Win: {ord(entry.rankIfWin)} · Loss: {ord(entry.rankIfLoss)}</span> : null}
        </div>
      </section>

      <div className="stg-body">
      <div className="stg-teams-grid">
        <section aria-label="Our alliance" className={`stg-alliance stg-edge-${entry.color}`}>
          <h2>Us</h2>
          {entry.alliance.map((t, i) => (
            <TeamCard key={t} d={d} team={t} ink={INKS[i]} us={t === d.ourTeam} hint={suggested[t] && suggested[t] !== p.plan.roles[t] ? `Data says ${plays.find(pl => pl.id === suggested[t])?.label}` : ''}>
              <label className="stg-field"><span>Play</span>
                {editable
                  ? <select value={p.plan.roles[t] ?? ''} onChange={e => setRole(String(t), e.target.value)} data-role-for={t}>
                      <option value="">Choose…</option>
                      {plays.map(pl => <option key={pl.id} value={pl.id}>{pl.label}</option>)}
                    </select>
                  : <b data-role-for={t}>{plays.find(pl => pl.id === p.plan.roles[t])?.label ?? '--'}</b>}
              </label>
              <label className="stg-field"><span>Auto</span>
                {editable
                  ? <input value={p.plan.autos[t] ?? ''} maxLength={LIMITS.auto} onChange={e => setAuto(String(t), e.target.value)} placeholder="Which auto" data-auto-for={t} />
                  : <b>{p.plan.autos[t] || '--'}</b>}
              </label>
            </TeamCard>
          ))}
          {editable && Object.keys(suggested).length > 0 && (
            <button type="button" className="stg-btn" onClick={() => p.change(x => ({ ...x, roles: { ...x.roles, ...suggested } }))} data-suggest>Use suggested plays</button>
          )}
        </section>
        <section aria-label="Opponents" className={`stg-alliance stg-edge-${entry.color === 'red' ? 'blue' : 'red'}`}>
          <h2>Them</h2>
          {entry.opponents.map(t => <TeamCard key={t} d={d} team={t} threat={threat?.id === t} />)}
        </section>
      </div>

      <div className="stg-right">
      <section className="stg-draw" aria-label="Drawn plan">
        <div className="stg-toolbar">
          <div className="stg-seg" role="group" aria-label="Show phase">
            {[['all', 'All'], ...PHASES].map(([id, label]) => <button type="button" key={id} aria-pressed={show === id} onClick={() => setShow(id)}>{label}</button>)}
          </div>
          {editable && <button type="button" className={`stg-btn ${drawing ? 'stg-primary' : ''}`} aria-pressed={drawing} onClick={() => setDrawing(v => !v)} data-draw-toggle>{drawing ? 'Done drawing' : 'Draw'}</button>}
        </div>
        {editable && drawing && (
          <div className="stg-toolbar" data-draw-tools>
            <div className="stg-seg" role="group" aria-label="Robot">
              {robots.map((t, i) => (
                <button type="button" key={t} aria-pressed={active === t} onClick={() => setTeam(t)} style={{ '--ink': INKS[i].color }} className="stg-robot">
                  <svg width="26" height="10" aria-hidden="true"><line x1="1" y1="5" x2="25" y2="5" stroke="currentColor" strokeWidth="4" strokeDasharray={INKS[i].dash ? INKS[i].dash.split(' ').map(n => n / 4).join(' ') : undefined} /></svg>{t}
                </button>
              ))}
            </div>
            <div className="stg-seg" role="group" aria-label="Kind">
              {KINDS.map(([id, label]) => <button type="button" key={id} aria-pressed={kind === id} onClick={() => setKind(id)}>{label}</button>)}
            </div>
            <div className="stg-seg" role="group" aria-label="Phase">
              {PHASES.map(([id, label]) => <button type="button" key={id} aria-pressed={phase === id} onClick={() => setPhase(id)}>{label}</button>)}
            </div>
            <button type="button" className="stg-btn" onClick={() => p.change(x => ({ ...x, strokes: x.strokes.slice(0, -1) }))} disabled={!p.plan.strokes.length} data-undo>Undo</button>
            <button type="button" className="stg-btn" onClick={() => { if (window.confirm('Clear the whole drawing?')) p.change(x => ({ ...x, strokes: [] })) }} disabled={!p.plan.strokes.length} data-clear>Clear</button>
          </div>
        )}
        <FieldPad strokes={p.plan.strokes} robots={robots} phase={show} color={entry.color}
          draw={editable && drawing ? { team: active, kind, phase, onAdd: s => p.change(x => (x.strokes.length >= LIMITS.strokes ? x : { ...x, strokes: [...x.strokes, s] })) } : null} />
        <Legend robots={robots} />
      </section>

      <section className="stg-notebox">
        <label className="stg-field stg-field-wide"><span>Note for the drive team</span>
          {editable
            ? <textarea rows={3} maxLength={LIMITS.note} value={p.plan.note} onChange={e => p.change(x => ({ ...x, note: e.target.value }))} data-note />
            : <p className="stg-noteread">{p.plan.note || '--'}</p>}
        </label>
      </section>
        <footer className="stg-save" data-save-status={p.conflict ? 'conflict' : p.pending ? 'pending' : p.server ? 'saved' : 'none'}>
        <span role="status">{statusText(p, online, d.missing)}</span>
        {problem && <span className="stg-error">{problem}</span>}
        {editable && p.pending && !p.conflict && online && !d.missing && <button type="button" className="stg-btn stg-primary" onClick={p.saveNow} data-save>Save now</button>}
        {p.conflict && <>
          <button type="button" className="stg-btn" onClick={p.takeTheirs}>Use theirs</button>
          <button type="button" className="stg-btn stg-primary" onClick={p.keepMine}>Keep mine</button>
        </>}
        {!editable && <span className="stg-help" data-readonly>Staff, scouting leads and this match's drive coach can change the plan.</span>}
      </footer>
      </div>
      </div>

    </main>
  )
}

function Legend({ robots }) {
  return (
    <ul className="stg-legend" aria-label="Robot key">
      {robots.map(t => { const ink = inkOf(t, robots); return (
        <li key={t} style={{ '--ink': ink.color }}><svg width="30" height="10" aria-hidden="true"><line x1="1" y1="5" x2="29" y2="5" stroke="currentColor" strokeWidth="4" strokeDasharray={ink.dash ? ink.dash.split(' ').map(n => n / 4).join(' ') : undefined} /></svg>{t} ({ink.name})</li>
      ) })}
    </ul>
  )
}

function TeamCard({ d, team, ink, us = false, threat = false, hint = '', children }) {
  const r = d.rowOf.get(team)
  return (
    <article className={`stg-team ${us ? 'stg-us' : ''} ${threat ? 'stg-threat' : ''}`} data-team={team} style={ink ? { '--ink': ink.color } : undefined}>
      <div className="stg-team-head">
        <strong>{team}</strong>
        <span className="stg-team-name">{teamName(d, team)}</span>
        {threat && <span className="stg-flag stg-flag-must">Top threat</span>}
        {hint && <span className="stg-hint">{hint}</span>}
      </div>
      {r ? (
        <dl className="stg-stats">
          <div><dt>Points</dt><dd>{fmt(r.points)}</dd></div>
          <div><dt>Fuel</dt><dd>{fmt(r.fuel)}</dd></div>
          <div><dt>Tower</dt><dd>{fmt(r.tower)}</dd></div>
          <div><dt>Works</dt><dd>{fmt(r.reliability)}%</dd></div>
          {Number.isFinite(r.signals?.defense) && <div><dt>Defense</dt><dd>{Math.round(r.signals.defense * 5)}/5</dd></div>}
        </dl>
      ) : <p className="stg-help">No data yet</p>}
      {children && <div className="stg-team-edit">{children}</div>}
    </article>
  )
}

// ---------------------------------------------------------- drive team view

function DriveView({ d, eventId, matchKey, entry }) {
  const server = d.plans.get(matchKey)
  const plan = restorePlan(server?.plan ?? emptyPlan())
  const plays = playsOf(d.plays)
  const theirs = (entry?.opponents ?? []).map(t => d.rowOf.get(t)).filter(Boolean)
  const threat = threatOf(theirs)
  return (
    <main className={`stg-wrap stg-drive stg-edge-${entry?.color ?? 'blue'}`} data-drive-view>
      <header className="stg-drive-top">
        <Link className="stg-back" to={`/strategy/${eventId}/${matchKey}`}>← Plan</Link>
        <h1>{matchLabel(matchKey)} {entry && <span className={`stg-side stg-${entry.color}`}>{entry.color.toUpperCase()}</span>}</h1>
        {entry && !entry.played && <Gauge chance={entry.chance} color={entry.color} big />}
      </header>
      <Ages d={d} />
      {!server && <p className="stg-note">No plan saved for this match yet.</p>}
      <ol className="stg-drive-roles">
        {(entry?.alliance ?? []).map((t, i) => (
          <li key={t} style={{ '--ink': INKS[i].color }} data-drive-team={t}>
            <b>{t}</b>
            <span className="stg-drive-play">{plays.find(pl => pl.id === plan.roles[t])?.label ?? '--'}</span>
            <span className="stg-drive-auto">{plan.autos[t] ? `Auto: ${plan.autos[t]}` : ''}</span>
          </li>
        ))}
      </ol>
      {threat && <p className="stg-drive-threat">Watch <b>{threat.id}</b> {teamName(d, threat.id) ? `(${teamName(d, threat.id)})` : ''}</p>}
      <FieldPad strokes={plan.strokes} robots={entry?.alliance ?? []} color={entry?.color ?? 'blue'} big label="The drawn plan" />
      {plan.note && <p className="stg-drive-note">{plan.note}</p>}
    </main>
  )
}
