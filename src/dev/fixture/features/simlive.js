// Fixture: the match simulator's live tally
// (supabase/migrations/0055_match_sim_live.sql, ledger 0039). Contract:
// src/dev/fixture/README.md. Plain data, no side effects. A test-only PORT of
// sim_save_match_live so /match-sim can be driven in a browser; the rule is
// the SQL, proven by 0055_match_sim_live_rls_test.sql and
// tools/sql-harness/mutants-0055.mjs.
//
// Named to sort after robotmatches.js: it saves through that plugin's
// sim_save_match (which wraps 0028's and adds the robot match row, as 0038's
// trigger does), then fills the live columns and logs the drive time once.

import matches from './robotmatches.js'

const rows = (db, t) => (Array.isArray(db[t]) ? db[t] : (db[t] = []))
const ms = (now) => (now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.now())
const iso = (now) => new Date(ms(now)).toISOString()
const refuse = (message, code) => ({ data: null, error: { code, message, details: null, hint: null } })
const LIVE = ['auto_tower', 'fuel_wasted', 'hp_scored', 'hp_fed', 'fouls_minor', 'fouls_major', 'phases', 'drive_session_id']
const bounded = (v, hi) => v == null || (Number.isInteger(v) && v >= 0 && v <= hi)
const targetOk = (db, id) => rows(db, 'profiles').some((p) => p.id === id && p.approved && (p.status ?? 'active') === 'active')
  && rows(db, 'member_roles').some((r) => r.member_id === id && ['student', 'mentor', 'lead', 'admin'].includes(r.role))
const laDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })

export default {
  migration: '0055',
  creates: {
    columns: { sim_matches: LIVE },
    rpcs: ['sim_save_match_live'],
  },
  rpcs: {
    sim_save_match_live: (ctx) => {
      const { args: a, db, user, persona, engine, now } = ctx
      const ph = a.p_phases
      if (ph != null && (!Array.isArray(ph) || ph.length > 8 || JSON.stringify(ph).length > 4000 || ph.some((e) => !e || typeof e !== 'object' || Array.isArray(e)))) return refuse('The phase breakdown is a short list.', '22023')
      if (a.p_auto_tower != null && !['none', 'level1', 'failed'].includes(a.p_auto_tower)) return refuse('new row for relation "sim_matches" violates check constraint "sim_matches_live_check"', '23514')
      if (!bounded(a.p_fuel_wasted, 500) || !bounded(a.p_hp_scored, 500) || !bounded(a.p_hp_fed, 500) || !bounded(a.p_fouls_minor, 50) || !bounded(a.p_fouls_major, 50)) return refuse('new row for relation "sim_matches" violates check constraint "sim_matches_live_check"', '23514')
      const base = Object.fromEntries(Object.entries(a).filter(([k]) => !['p_auto_tower', 'p_fuel_wasted', 'p_hp_scored', 'p_hp_fed', 'p_fouls_minor', 'p_fouls_major', 'p_phases', 'p_log_drive'].includes(k)))
      const res = matches.rpcs.sim_save_match({ ...ctx, args: base })
      if (res.error || !res.data) return res
      const id = res.data.id
      const patch = { auto_tower: a.p_auto_tower ?? null, fuel_wasted: a.p_fuel_wasted ?? null, hp_scored: a.p_hp_scored ?? null, hp_fed: a.p_hp_fed ?? null,
        fouls_minor: a.p_fouls_minor ?? null, fouls_major: a.p_fouls_major ?? null, phases: ph ?? null, drive_session_id: null }
      let note = null
      if (a.p_log_drive && a.p_driver) {
        const may = a.p_driver === user.id || persona?.isStaff || rows(db, 'member_permissions').some((r) => r.member_id === user.id && r.capability === 'robot.matches')
        if (!may) note = 'Drive time not logged: only the driver, staff or a drive-team lead can log it.'
        else if (!targetOk(db, a.p_driver)) note = 'Drive time not logged: the driver is not an approved, active student or staff member.'
        else {
          const secs = ((a.p_ended_at ? Date.parse(a.p_ended_at) : Date.parse(a.p_started_at) + 160e3) - Date.parse(a.p_started_at)) / 1000
          const ds = engine.insertRow('drive_sessions', { member_id: a.p_driver, session_date: laDay(Date.parse(a.p_started_at)), minutes: Math.max(1, Math.min(600, Math.round(secs / 60))), kind: 'practice_field', sim_score: null,
            notes: 'Simulated match', logged_by: user.id, updated_by: user.id, voided_at: null, voided_by: null, void_reason: null, created_at: iso(now), updated_at: iso(now) })
          patch.drive_session_id = ds.id
        }
      }
      engine.updateRows('sim_matches', (x) => x.id === id, patch)
      const fouls = [a.p_fouls_minor > 0 && `${a.p_fouls_minor} minor`, a.p_fouls_major > 0 && `${a.p_fouls_major} major`].filter(Boolean).join(', ') || null
      for (const r of rows(db, 'robot_matches').filter((x) => x.sim_match_id === id)) {
        engine.updateRows('robot_matches', (x) => x.id === r.id, { drive_session_id: r.drive_session_id ?? patch.drive_session_id, fouls: r.fouls ?? fouls })
      }
      const m = rows(db, 'sim_matches').find((x) => x.id === id)
      return { data: { ...m, notes: note ? [note] : [] }, error: null }
    },
  },
}
