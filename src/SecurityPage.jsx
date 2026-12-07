import { useCallback, useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { supabase } from './supabase'
import { KINDS, dayBars, kindTotals, loadSecurityWatch, personLine, shortDay, siteLabel, whoLabel, kindLabel } from './securityWatch'
import './SecurityPage.css'

// /security (ledger 0040, migration 0054, docs/subsystems/security.md): refused
// attempts to reach what someone may not, by day, kind and person. Staff only;
// anyone else is sent where any unknown address goes, so the page's existence
// is not confirmed. Charts first, every attempt behind a disclosure.
const fmtTime = (iso) => {
  try { return new Date(iso).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }
  catch { return String(iso) }
}

export default function SecurityPage({ hasRole = () => false }) {
  const isStaff = ['mentor', 'lead', 'admin'].some(hasRole)
  const [days, setDays] = useState(14)
  const [state, setState] = useState({ status: 'loading' })

  const load = useCallback(async () => {
    setState((s) => (s.status === 'ok' ? s : { status: 'loading' }))
    setState(await loadSecurityWatch(supabase, { days }))
  }, [days])
  useEffect(() => { if (isStaff) load() }, [isStaff, load])

  if (!isStaff || state.status === 'denied') return <Navigate to="/" replace />

  const d = state.data ?? {}
  const bars = dayBars(d.days)
  const totals = kindTotals(d.kinds)
  const people = Array.isArray(d.people) ? d.people : []
  const recent = Array.isArray(d.recent) ? d.recent : []
  const sites = Array.isArray(d.sites) ? d.sites : []

  return (
    <main className="sec-wrap" data-page="security">
      <header className="sec-head">
        <div>
          <span className="sec-eyebrow">Staff</span>
          <h1 className="sec-title">Security watch</h1>
          <p className="sec-sub">Refused attempts to reach something a person may not. Nobody was let in; this is who tried.</p>
        </div>
        <div className="sec-range" role="group" aria-label="How many days">
          {[7, 14, 30, 90].map((n) => (
            <button key={n} type="button" className={`sec-chip${n === days ? ' is-on' : ''}`} aria-pressed={n === days} onClick={() => setDays(n)}>{n} days</button>
          ))}
        </div>
      </header>

      {state.status === 'loading' && <p className="sec-note">Reading the watch…</p>}
      {state.status === 'missing' && <p className="sec-note">The security watch is not set up yet. It starts once its database update is applied.</p>}
      {state.status === 'error' && <p className="sec-note sec-note-fault">{state.message} <button type="button" className="sec-link" onClick={load}>Try again</button></p>}

      {state.status === 'ok' && (
        <>
          <section className="sec-panel" aria-label="Attempts by day">
            <div className="sec-panel-head">
              <h2 className="sec-h2">By day</h2>
              <span className="sec-count">{bars.total} in {days} days</span>
            </div>
            {bars.total === 0 ? <p className="sec-quiet">No refused attempts in this time. That is what quiet looks like.</p> : (
              <div className="sec-bars" role="img" aria-label={`${bars.total} refused attempts over ${days} days`}>
                {bars.rows.map((r) => (
                  <div key={r.day} className="sec-bar-col" title={`${shortDay(r.day)}: ${r.total}`}>
                    <div className="sec-bar">
                      {r.segments.map((s) => (
                        <span key={s.key} className={`sec-seg sec-tone-${s.tone}`} style={{ height: `${(s.n / bars.max) * 100}%` }} />
                      ))}
                    </div>
                    <span className="sec-bar-n">{r.total || ''}</span>
                  </div>
                ))}
              </div>
            )}
            {bars.rows.length > 0 && (
              <div className="sec-axis" aria-hidden="true"><span>{shortDay(bars.rows[0].day)}</span><span>{shortDay(bars.rows[bars.rows.length - 1].day)}</span></div>
            )}
            <ul className="sec-legend">
              {KINDS.map((k) => <li key={k.key}><span className={`sec-swatch sec-tone-${k.tone}`} aria-hidden="true" />{k.label}</li>)}
            </ul>
          </section>

          <div className="sec-grid">
            <section className="sec-panel" aria-label="By kind">
              <h2 className="sec-h2">By kind</h2>
              {totals.length === 0 ? <p className="sec-quiet">None.</p> : (
                <ul className="sec-kinds">
                  {totals.map((k) => (
                    <li key={k.key}>
                      <span className={`sec-swatch sec-tone-${k.tone}`} aria-hidden="true" />
                      <span className="sec-kind-label">{k.label}</span>
                      <span className="sec-kind-n">{k.n}</span>
                    </li>
                  ))}
                </ul>
              )}
              <details className="sec-details">
                <summary>What each kind means</summary>
                <dl className="sec-dl">{KINDS.map((k) => <div key={k.key}><dt>{k.label}</dt><dd>{k.what}</dd></div>)}</dl>
              </details>
            </section>

            <section className="sec-panel" aria-label="By person">
              <h2 className="sec-h2">By person</h2>
              {people.length === 0 ? <p className="sec-quiet">Nobody.</p> : (
                <ul className="sec-people">
                  {people.slice(0, 12).map((p, i) => (
                    <li key={p.member_id ?? `x${i}`}>
                      <span className="sec-person">{whoLabel(p)}</span>
                      <span className="sec-person-n">{p.count}</span>
                      <span className="sec-person-line">{personLine(p)} · last {fmtTime(p.last_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="sec-panel" aria-label="Every attempt">
            <details className="sec-details">
              <summary>Every attempt ({recent.length}{recent.length >= 300 ? ', newest 300' : ''})</summary>
              <ul className="sec-recent">
                {recent.map((r, i) => (
                  <li key={`${r.at}-${i}`}>
                    <span className="sec-when">{fmtTime(r.at)}</span>
                    <span className="sec-what">{kindLabel(r.kind)}: {siteLabel(r.site)}</span>
                    <span className="sec-who">{whoLabel(r)}{r.target_name ? `, naming ${r.target_name}` : ''}</span>
                    {r.detail && <span className="sec-detail">{r.detail}</span>}
                  </li>
                ))}
              </ul>
            </details>
            <details className="sec-details">
              <summary>Most refused ({sites.length})</summary>
              <ul className="sec-sites">{sites.map((s) => <li key={s.site}><span>{siteLabel(s.site)}</span><span className="sec-kind-n">{s.count}</span></li>)}</ul>
            </details>
            <details className="sec-details">
              <summary>How the watch is running</summary>
              <p className="sec-small">{d.watched ?? 0} staff-only functions are watched. {d.unwatched ? `${d.unwatched} were changed since and are not watched yet; an admin runs the watch setup again to cover them.` : 'Every one that should be is watched.'} {d.lost ? `${d.lost} attempts arrived too fast to keep each one.` : ''} Last brought up to date {d.last_harvest ? fmtTime(d.last_harvest) : 'never'}.</p>
              <p className="sec-small">Admins get one push for a burst (five refusals, or three different staff-only actions, from one account in ten minutes, or twenty across the team), never for a single refusal.</p>
            </details>
          </section>
        </>
      )}
    </main>
  )
}
