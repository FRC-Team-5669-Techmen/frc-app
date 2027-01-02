import { withSessionPauses } from './attendanceRead'
import { useState, useEffect, useCallback } from 'react'
import { visiblePoll } from './visiblePoll'
import { Link } from 'react-router-dom'
import { supabase } from './supabase'
import { resolveCurrentSeason } from './seasons'
import { sessionsFromEvents, isSessionCounted, laDateKey, fmtDuration } from './hoursUtils'
import { fetchAllRows, pagedRead } from './fetchAllRows'
import { computePresence, presenceSinceISO, fmtClock, subteamOf } from './presence'
import { displayName } from './names'
import GlanceCard from './GlanceCard'
import './ParentHomePage.css'

// Parent dashboard. Renders at /dashboard only for (hasRole('parent') && !isStaff).
// Shows each linked student's live status + hours + recent certs, plus a
// read-only team glance. Reuses the existing tables, the shared hours math, and
// presence.js — no new derivation, no staff controls. Live via 15s polling.

const POLL_MS = 15_000

export default function ParentHomePage({ session }) {
  const parentId = session.user.id
  const [failed, setFailed] = useState(false)
  const [data, setData] = useState(null) // { students:[], present:Map, team:{present,total,names} }

  // Self-service student linking (kept separate from the polled `data` so the
  // 15s refresh never clobbers the form).
  const [roster, setRoster]   = useState([])   // active members for the picker
  const [myReqs, setMyReqs]   = useState([])   // my pending link requests
  const [pick, setPick]       = useState('')   // selected student id
  const [q, setQ]             = useState('')   // picker search text
  const [note, setNote]       = useState('')
  const [linkMsg, setLinkMsg] = useState(null) // { ok, text }
  const [submitting, setSubmitting] = useState(false)

  const loadLinkData = useCallback(async () => {
    const [{ data: r }, { data: reqs }] = await Promise.all([
      // Approved members only: an account that signed in but was never let onto
      // the team is not a student to link to (audit item 2).
      pagedRead(() => supabase.from('profiles').select('id, full_name, nickname', { count: 'exact' }).eq('status', 'active').eq('approved', true)),
      pagedRead(() => supabase.from('parent_link_requests')
        .select('id, student_id, status').eq('parent_id', parentId).eq('status', 'pending')),
    ])
    setRoster(r ?? [])
    setMyReqs(reqs ?? [])
  }, [parentId])

  useEffect(() => { loadLinkData() }, [loadLinkData])

  async function submitLink(e) {
    e.preventDefault()
    if (!pick) return
    setSubmitting(true)
    setLinkMsg(null)
    const { error } = await supabase.rpc('request_parent_link', { p_student: pick, p_note: note || null })
    setSubmitting(false)
    if (error) { setLinkMsg({ ok: false, text: error.message }); return }
    setLinkMsg({ ok: true, text: 'Request sent — a mentor will review it.' })
    setPick(''); setQ(''); setNote('')
    loadLinkData()
  }

  const load = useCallback(async () => {
    // Who am I linked to? A failed read is NOT "no students linked": that
    // invites a parent to request a link they already have. Keep the last good
    // view; the 15 s poll tries again.
    const { data: links, error: linkErr } = await pagedRead(() => supabase
      .from('guardian_links')
      .select('student_id', { count: 'exact' })
      .eq('parent_id', parentId), 'parent_id', 'student_id')
    if (linkErr) { setFailed(true); return }
    const studentIds = (links ?? []).map(l => l.student_id)

    // Team glance + present derivation need recent events for everyone, and the
    // active roster. These read fine for any authenticated member. Presence
    // reads from presenceSinceISO(), the window the shared rule needs, so a
    // session open across LA midnight reads present here as it does on the
    // student's own tile.
    const recent = await Promise.all([
      withSessionPauses((pauseFields) => pagedRead(() => supabase.from('attendance_events').select("id, user_id, type, event_time" + pauseFields).gte('event_time', presenceSinceISO()))),
      pagedRead(() => supabase.from('profiles').select('id, full_name, nickname', { count: 'exact' }).eq('status', 'active').eq('approved', true)),
    ])
    if (recent.some(r => r.error)) { setFailed(true); return }
    const [{ data: recentEvents }, { data: active }] = recent
    const present = computePresence(recentEvents ?? [])
    const activeRoster = active ?? []
    const team = {
      total: activeRoster.length,
      names: activeRoster.filter(m => present.has(m.id)).map(m => displayName(m)).sort(),
    }
    team.present = team.names.length

    if (studentIds.length === 0) {
      setFailed(false)
      setData({ students: [], present, team })
      return
    }

    // Per-student detail.
    const results = await Promise.all([
      pagedRead(() => supabase.from('profiles').select('id, full_name, nickname, subteams, avatar_url', { count: 'exact' }).in('id', studentIds)),
      // Every page (src/fetchAllRows.js): a student's whole ledger passes the
      // API's 1000-row cap in a couple of years, two students sooner, and an
      // unranged read would drop rows from the season total without a word.
      withSessionPauses((pauseFields) => fetchAllRows(() => supabase.from('attendance_events').select("id, user_id, type, event_time" + pauseFields).in('user_id', studentIds).order('event_time').order('id'))),
      fetchAllRows(() => supabase.from('logged_hours').select('id, member_id, hours, type').eq('status', 'verified').in('member_id', studentIds).order('id')),
      fetchAllRows(() => supabase.from('session_reviews').select('id, checkout_id').in('user_id', studentIds).in('status', ['pending','voided']).order('id')),
      supabase.from('seasons').select('id, start_date, end_date').order('start_date', { ascending: false }),
    ])
    if (results.some(r => r.error)) { setFailed(true); return }
    setFailed(false)
    const [{ data: profs }, { data: allEvents }, { data: logged }, { data: reviews }, { data: seasons }] = results
    const excluded = new Set(reviews.map(r => r.checkout_id))
    const today = laDateKey(Date.now())
    const season = resolveCurrentSeason(seasons, today)

    const eventsByStudent = {}
    for (const e of allEvents ?? []) (eventsByStudent[e.user_id] ??= []).push(e)
    const loggedByStudent = {}
    for (const l of logged ?? []) loggedByStudent[l.member_id] = (loggedByStudent[l.member_id] ?? 0) + parseFloat(l.hours)

    const students = (profs ?? []).map(p => {
      const evs = eventsByStudent[p.id] ?? []
      let todayMs = 0, seasonMs = 0
      for (const s of sessionsFromEvents(evs)) {
        if (!isSessionCounted(s, excluded)) continue
        const day = laDateKey(s.inTime)
        if (day === today) todayMs += s.ms
        if (season && day >= season.start_date && (!season.end_date || day <= season.end_date)) seasonMs += s.ms
      }
      return {
        id: p.id,
        name: displayName(p),
        subteam: subteamOf(p),
        avatar: p.avatar_url,
        since: present.get(p.id) || null,
        todayHours: fmtDuration(todayMs),
        seasonHours: season ? fmtDuration(seasonMs) : '—',
        loggedHours: loggedByStudent[p.id] ?? 0,
      }
    }).sort((a, b) => a.name.localeCompare(b.name))

    setData({ students, present, team })
  }, [parentId])

  useEffect(() => {
    load()
    return visiblePoll(load, POLL_MS)
  }, [load])

  if (failed && !data) return <div className="ph-wrap ph-loading" role="alert">Could not load attendance. Retrying…</div>
  if (data === null) {
    return <div className="ph-wrap ph-loading"><div className="ph-spinner" role="status" aria-label="Loading family dashboard" /></div>
  }

  const { students, team } = data

  const linkedIds  = new Set(students.map(s => s.id))
  const pendingIds = new Set(myReqs.map(r => r.student_id))
  const nameById   = Object.fromEntries(roster.map(m => [m.id, displayName(m)]))
  const ql = q.trim().toLowerCase()
  const candidates = roster
    .filter(m => m.id !== parentId && !linkedIds.has(m.id) && !pendingIds.has(m.id))
    .filter(m => !ql || displayName(m).toLowerCase().includes(ql) || (m.full_name ?? '').toLowerCase().includes(ql))
    .sort((a, b) => displayName(a).localeCompare(displayName(b)))

  return (
    <div className="ph-wrap" data-tour="parent-home">
      {failed && <p role="alert">Could not refresh attendance. Showing the last result.</p>}
      <div className="ph-body">
        <header className="ph-head">
          <span className="ph-eyebrow">FAMILY VIEW</span>
          <h1 className="ph-title">Your students</h1>
        </header>

        <GlanceCard flush />

        {students.length === 0 ? (
          <div className="ph-empty">
            <p className="ph-empty-h">No students linked to your account yet.</p>
            <p className="ph-empty-sub">Use “Link a student” below to request one.</p>
          </div>
        ) : (
          <div className="ph-students">
            {students.map(s => {
              const isIn = !!s.since
              return (
                <section key={s.id} className="ph-card">
                  <div className="ph-card-top">
                    {s.avatar
                      ? <img className="ph-avatar" src={s.avatar} alt="" />
                      : <div className="ph-avatar ph-avatar-init">{(s.name[0] || '?').toUpperCase()}</div>}
                    <div className="ph-id">
                      <span className="ph-name">{s.name}</span>
                      <span className="ph-sub hud-mono">{s.subteam}</span>
                    </div>
                    <span className={`ph-badge${isIn ? ' ph-in' : ' ph-out'}`}>
                      {isIn ? `IN · ${fmtClock(s.since)}` : 'NOT IN'}
                    </span>
                  </div>

                  <div className="ph-stats">
                    <div className="ph-stat">
                      <span className="ph-stat-val hud-tnum">{s.todayHours}</span>
                      <span className="ph-stat-label">Today</span>
                    </div>
                    <div className="ph-stat-divider" />
                    <div className="ph-stat">
                      <span className="ph-stat-val hud-tnum">{s.seasonHours}</span>
                      <span className="ph-stat-label">Season</span>
                    </div>
                    <div className="ph-stat-divider" />
                    <div className="ph-stat">
                      <span className="ph-stat-val hud-tnum">{s.loggedHours ? `${Math.round(s.loggedHours * 10) / 10}h` : '—'}</span>
                      <span className="ph-stat-label">Logged</span>
                    </div>
                  </div>

                  {/* The old skills chips were retired with the old skills
                      system (decision 27). A parent sees their student's
                      official IDEA certifications on /certifications, which
                      RLS narrows to their linked students. */}
                  <div className="ph-certs">
                    <span className="ph-certs-label">Certifications</span>
                    <Link to="/certifications" className="ph-certs-none" data-testid="ph-certs-link">IDEA certifications →</Link>
                  </div>
                  <div className="ph-certs">
                    <span className="ph-certs-label">Standing</span>
                    <Link to={`/standing?member=${s.id}`} className="ph-certs-none" data-testid="ph-standing-link">Attendance, hours and standing →</Link>
                  </div>
                  <div className="ph-certs">
                    <span className="ph-certs-label">Emergency</span>
                    <Link to={`/emergency-info?member=${s.id}`} className="ph-certs-none" data-testid="ph-medical-link">Emergency information →</Link>
                  </div>
                </section>
              )
            })}
          </div>
        )}

        {/* Self-service: request a link to a student */}
        <section className="ph-link" data-tour="parent-link">
          <header className="ph-link-head">
            <span className="ph-eyebrow">LINK A STUDENT</span>
          </header>
          <p className="ph-link-sub">
            Request to follow your student. A mentor approves it, then they appear above.
          </p>

          {myReqs.length > 0 && (
            <div className="ph-req-list">
              {myReqs.map(r => (
                <span key={r.id} className="ph-req-chip">
                  {nameById[r.student_id] || 'Student'} · pending review
                </span>
              ))}
            </div>
          )}

          <form className="ph-link-form" onSubmit={submitLink}>
            <input
              className="ph-link-search"
              aria-label="Search students"
              type="search"
              placeholder="Search students…"
              value={q}
              onChange={e => setQ(e.target.value)}
            />
            <select
              className="ph-link-select"
              aria-label="Select a student"
              value={pick}
              onChange={e => setPick(e.target.value)}
            >
              <option value="">{candidates.length ? 'Select a student…' : 'No matching students'}</option>
              {candidates.map(m => (
                <option key={m.id} value={m.id}>{displayName(m)}</option>
              ))}
            </select>
            <input
              className="ph-link-note"
              aria-label="Note (optional)"
              type="text"
              placeholder="Note (optional)"
              value={note}
              maxLength={200}
              onChange={e => setNote(e.target.value)}
            />
            <button className="ph-link-btn" type="submit" disabled={!pick || submitting}>
              {submitting ? 'Sending…' : 'Request link'}
            </button>
          </form>
          {linkMsg && (
            <p className={`ph-link-msg${linkMsg.ok ? ' ph-link-ok' : ' ph-link-err'}`}>
              {linkMsg.text}
            </p>
          )}
        </section>

        {/* Read-only team glance */}
        <section className="ph-team">
          <header className="ph-team-head">
            <span className="ph-eyebrow">TEAM GLANCE</span>
            <span className="ph-team-count hud-tnum">
              <span className="ph-team-now">{team.present}</span>
              <span className="ph-team-sep">/</span>
              <span className="ph-team-total">{team.total}</span>
              <span className="ph-team-word">present</span>
            </span>
          </header>
          {team.present === 0
            ? <p className="ph-team-empty">No one is checked in right now.</p>
            : <p className="ph-team-names hud-mono">{team.names.join(' · ')}</p>}
          <Link to="/hours" className="ph-team-link">View Team Hours →</Link>
        </section>
      </div>
    </div>
  )
}
