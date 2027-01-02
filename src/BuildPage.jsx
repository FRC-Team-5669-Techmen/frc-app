import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from './supabase'
import { isSchemaMissing } from './schemaMissing'
import { visiblePoll } from './visiblePoll'
import { buildRead, sourceAge, laToday, seasonClock, robotTally, pct, upcoming, shortDate, roleWeeks, roleProgress, weekName, STATE_LABEL } from './build/season'
import { PHASES, ROLES, BUILD_SITE, rolesFor, stepsPhase } from './build/roles'
import './Hub.css'
import './BuildPage.css'

// /build (ledger 0043, migration 0057): the build season inside the Techmen
// app. The robot build itself runs on ideabosco.com (Robot build: parts,
// counts, the plan, leads); its picture is mirrored here after every write
// there, and this page reads it with `build_season_read`, which strips every
// address but returns the member's own work and lead areas. Under it, every
// role's season, phase by phase, linked to the page in either app where that
// work happens. Before 0057 is applied the page says so and still shows the
// role workflows, which need no data.

function Donut({ value, label }) {
  const r = 26, c = 2 * Math.PI * r
  return (
    <svg className="bs-donut" viewBox="0 0 64 64" role="img" aria-label={label}>
      <circle cx="32" cy="32" r={r} className="bs-donut-track" />
      {value > 0 && <circle cx="32" cy="32" r={r} className="bs-donut-fill" strokeDasharray={`${(c * value) / 100} ${c}`} transform="rotate(-90 32 32)" />}
      <text x="32" y="36" textAnchor="middle" className="bs-donut-num">{value}%</text>
    </svg>
  )
}

function Ext({ to, children, className }) {
  return to.startsWith('http')
    ? <a className={className} href={to} target="_blank" rel="noopener noreferrer">{children}<span className="hub-sr"> (opens ideabosco.com)</span></a>
    : <Link className={className} to={to}>{children}</Link>
}

const synced = (iso) => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }) : null

export default function BuildPage({ today: todayIn = null }) {
  const [st, setSt] = useState({ loading: true })
  const [day, setDay] = useState(() => laToday())
  useEffect(() => visiblePoll(() => setDay(laToday()), 15000), [])
  const today = todayIn ?? day

  useEffect(() => {
    let request = 0
    const load = async () => {
      const id = ++request
      try {
        const { data, error } = await supabase.rpc('build_season_read')
        if (error) throw error
        if (request === id) setSt(prev => buildRead(prev.data, data))
      } catch (error) {
        if (request === id) setSt(prev => isSchemaMissing(error) ? { missing: true } : buildRead(prev.data, null))
      }
    }
    load()
    const stop = visiblePoll(load, 60000)
    return () => { request++; stop() }
  }, [])

  const d = st.data
  const season = d?.season ?? null
  const clock = season ? seasonClock(season, d.milestones, today) : null
  const myAreas = d?.my_areas ?? []
  const [phase, setPhase] = useState(null)
  const shownPhase = phase ?? stepsPhase(clock?.phase ?? 'before')
  const roles = useMemo(() => rolesFor(myAreas), [myAreas.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  const leadOf = (key) => (d?.leads ?? []).filter((l) => l.area === key).map((l) => l.name)
  const parts = d?.parts ?? []
  const planItems = d?.roles ?? []

  return (
    <main className="hub-wrap hub-wrap-wide bs" data-page="build">
      <header className="hub-head hub-head-row">
        <div>
          <span className="hub-eyebrow">Robot</span>
          <h1 className="hub-title">Build season</h1>
          <p className="hub-sub">Both robots, the season plan, your build work and every role's job, phase by phase.</p>
        </div>
        <a className="hub-btn bs-go" href={BUILD_SITE} target="_blank" rel="noopener noreferrer">Open Robot build<span className="hub-sr"> on ideabosco.com</span></a>
      </header>

      {st.loading && <p className="hub-empty" aria-live="polite">Loading the season…</p>}
      {st.missing && <p className="hub-empty" data-testid="build-not-set-up">The build season link is not set up yet. The role guide below works now.</p>}
      {st.stale && <p className="hub-empty" data-testid="build-stale">Update unavailable or older. Showing the previous snapshot.</p>}
      {st.failed && <p className="hub-empty">The season could not be loaded. Refresh to try again.</p>}
      {d && !season && <p className="hub-empty" data-testid="build-no-season">No season has been sent from ideabosco.com yet. Open Robot build there once and it appears here.</p>}

      {season && (
        <>
          <section className="bs-top" data-testid="build-season">
            <div className="bs-clock">
              <span className="bs-year">{season.year}{season.game_name ? ` · ${season.game_name}` : ''}</span>
              <span className="bs-headline" data-testid="build-clock">{clock.headline}</span>
              <span className="bs-sub">
                {clock.phase === 'before' && `Kickoff ${shortDate(season.kickoff_on)} · both robots functional ${shortDate(season.functional_on)}`}
                {clock.phase === 'build' && `${clock.toGate} day${clock.toGate === 1 ? '' : 's'} to both robots functional`}
                {clock.phase === 'integrate' && `${clock.toGate} day${clock.toGate === 1 ? '' : 's'} to integration complete`}
                {(clock.phase === 'compete' || clock.phase === 'after') && `Synced ${synced(d.received_at)}`}
              </span>
              <span className="bs-sub" data-testid="build-age">
                {season.year < Number(today.slice(0, 4)) && 'Prior season · '}Source snapshot {sourceAge(d.source_revision)}
              </span>
            </div>
            <div className="bs-robots">
              {(d.robots ?? []).map((r) => {
                const t = robotTally(parts, r.code)
                return (
                  <div className="bs-robot" key={r.code} data-robot={r.code}>
                    <Donut value={pct(t.installed, t.need)} label={`${r.name}: ${t.installed} of ${t.need} pieces installed`} />
                    <span className="bs-rname">{r.code} · {r.name}</span>
                    <span className="bs-rline">{t.need ? `${t.installed} of ${t.need} installed · ${t.made} made` : 'No parts planned yet'}</span>
                  </div>
                )
              })}
            </div>
          </section>

          <div className="bs-cols">
            <section className="bs-panel" data-testid="build-mine">
              <h2 className="hub-group-title">Your build work</h2>
              {myAreas.length > 0 && <p className="bs-areas">You lead {myAreas.map((a) => ROLES.find((r) => r.key === a)?.title ?? a).join(', ')}.</p>}
              {(d.mine ?? []).length === 0
                ? <p className="bs-meta">Nothing taken yet. <a href={`${BUILD_SITE}`} target="_blank" rel="noopener noreferrer">Pick a part on Robot build</a> and press I'll make it.</p>
                : <ul className="bs-list">{d.mine.map((w) => {
                    const p = parts.find((x) => x.part_number === w.part_number)
                    return <li key={`${w.part_number}-${w.robot}`}><span className="bs-pn">{w.part_number}</span> {p?.description ?? ''} <span className="bs-meta">robot {w.robot} · {w.made}/{p?.qty_per_robot ?? '?'} made</span></li>
                  })}</ul>}
            </section>
            <section className="bs-panel" data-testid="build-next">
              <h2 className="hub-group-title">Coming up</h2>
              <ul className="bs-list">
                {upcoming(d.milestones, today).map((m) => (
                  <li key={`${m.title}-${m.due_on}`} className={m.inDays < 0 ? 'bs-late' : ''}>
                    <span className="bs-when">{shortDate(m.due_on)}</span> {m.title}
                    <span className="bs-meta"> · {m.inDays < 0 ? `${-m.inDays} day${m.inDays === -1 ? '' : 's'} late` : m.inDays === 0 ? 'today' : `in ${m.inDays} day${m.inDays === 1 ? '' : 's'}`}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}

      <section className="bs-roles" data-testid="build-roles" aria-labelledby="bs-roles-h">
        <div className="bs-roles-head">
          <h2 className="hub-group-title" id="bs-roles-h">Every role's season</h2>
          <div className="bs-phases" role="tablist" aria-label="Season phase">
            {PHASES.map((p) => (
              <button key={p.key} type="button" role="tab" aria-selected={shownPhase === p.key} className={`bs-phase${shownPhase === p.key ? ' active' : ''}`} onClick={() => setPhase(p.key)}>
                {p.label}{clock && stepsPhase(clock.phase) === p.key ? ' · now' : ''}
              </button>
            ))}
          </div>
        </div>
        <div className="bs-grid">
          {roles.map((r) => {
            const leads = leadOf(r.key)
            const mine = myAreas.includes(r.key)
            return (
              <article key={r.key} className={`bs-role${mine ? ' bs-role-mine' : ''}`} data-role={r.key}>
                <header className="bs-role-head">
                  <h3>{r.title}</h3>
                  {mine ? <span className="bs-tag">You lead</span> : leads.length > 0 && <span className="bs-lead">{leads.join(', ')}</span>}
                </header>
                {(() => {
                  const live = roleWeeks(planItems, r.key, shownPhase, today)
                  const steps = <ol className="bs-steps">{r.steps[shownPhase].map((s) => <li key={s}>{s}</li>)}</ol>
                  if (live.length === 0) return steps
                  const prog = roleProgress(live)
                  return (
                    <>
                      <div className="bs-plan" data-testid="build-role-plan">
                        <div className="bs-plan-bar" role="img" aria-label={`${prog.done} of ${prog.of} done`}><span style={{ width: `${pct(prog.done, prog.of)}%` }} /></div>
                        <ul className="bs-tasks">
                          {live.map((i) => (
                            <li key={`${i.week}-${i.title}`} className={`bs-task bs-task-${i.state}${i.late ? ' bs-task-late' : ''}`} data-state={i.state}>
                              <span className="bs-chip">{i.late ? 'Late' : STATE_LABEL[i.state] ?? i.state}</span>
                              <span className="bs-task-title" title={i.done_when ? `Done when: ${i.done_when}` : undefined}>{i.title}</span>
                              <span className="bs-task-meta">{weekName(i.week)}{i.due_on ? `, due ${shortDate(i.due_on)}` : ''}{i.task_number ? ` · #${i.task_number}` : ''}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <details className="bs-guide"><summary>How top teams run this phase</summary>{steps}</details>
                    </>
                  )
                })()}
                <div className="bs-links">{r.links.map((l) => <Ext key={l.to} to={l.to} className="bs-link">{l.label}</Ext>)}</div>
              </article>
            )
          })}
        </div>
      </section>
    </main>
  )
}
