// Fixture: the automatic robot match import (supabase/migrations/
// 0056_robot_match_auto_import.sql, ledger 0042). Contract:
// src/dev/fixture/README.md. Plain data, no side effects. A test-only PORT of
// the two writer functions, so /robot/matches can show and drive the status
// panel; the rule is the SQL, proven by 0056_robot_match_auto_import_rls_test.sql
// and tools/sql-harness/mutants-0056.mjs. The service-role functions the
// scheduled sync calls are never reached from a browser and are not ported.
//
// The URL and secret live in a private table the browser cannot read, so the
// fixture answers "not_configured" to Check now, as a project that has not
// done the one-time setup does.

import { writer } from './robotmatches.js'

const rows = (db, t) => (Array.isArray(db[t]) ? db[t] : (db[t] = []))
const ms = (now) => (now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.now())
const iso = (t) => new Date(t).toISOString()
const refuse = (message, code) => ({ data: null, error: { code, message, details: null, hint: null } })
const MID = (n) => `38000000-0000-4000-8000-${String(n).padStart(12, '0')}` // features/robotmatches.js
const eligible = ({ user, persona, db }) => !!user?.id && !persona?.isParent
  && rows(db, 'profiles').some((p) => p.id === user.id && p.approved && (p.status ?? 'active') === 'active')
  && (persona?.isStaff || (persona?.roles ?? []).includes('student'))

export default {
  migration: '0056',
  creates: {
    tables: ['robot_match_sync', 'robot_match_sync_files'],
    rpcs: ['robot_match_sync_set', 'robot_match_sync_check_now'],
  },
  // Checked 4 minutes ago, one match imported 2 hours ago; one file the robot
  // wrote badly (failed, with its reason), and practice 3 imported with a
  // typed name that needs a person to choose.
  seed: ({ now }) => {
    const t = ms(now)
    return {
      robot_match_sync: [{ id: true, enabled: true, last_checked_at: iso(t - 4 * 60e3), last_change_at: iso(t - 2 * 3600e3), last_commit: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
        last_imported_at: iso(t - 2 * 3600e3), last_imported_count: 1, last_result: { status: 'unchanged', imported: 0 }, last_error: null, requested_at: null, updated_at: iso(t - 4 * 60e3) }],
      robot_match_sync_files: [
        { file_name: '20261030-181200_practice_7.json', status: 'failed', error: 'This file is not valid JSON.', needs: [], match_id: null, tries: 2, first_seen_at: iso(t - 30 * 3600e3), last_tried_at: iso(t - 2 * 3600e3) },
        { file_name: 'practice_3_import.json', status: 'imported', error: null, needs: ['driver "Sam" could be Sam Student or Sam Mentor'], match_id: MID(3), tries: 1, first_seen_at: iso(t - 24 * 3600e3), last_tried_at: iso(t - 24 * 3600e3) },
      ],
    }
  },
  visible: {
    robot_match_sync: eligible,
    robot_match_sync_files: eligible,
  },
  rpcs: {
    robot_match_sync_set: (ctx) => {
      const { args: a, db, engine, now } = ctx
      if (!writer(ctx)) return refuse('Only staff or a drive-team lead can change the automatic import.', '42501')
      if (typeof a.p_enabled !== 'boolean') return refuse('On or off?', '22023')
      engine.updateRows('robot_match_sync', () => true, { enabled: a.p_enabled, updated_at: iso(ms(now)) })
      return { data: rows(db, 'robot_match_sync')[0] ?? null, error: null }
    },
    robot_match_sync_check_now: (ctx) => {
      if (!writer(ctx)) return refuse('Only staff or a drive-team lead can start a check.', '42501')
      return { data: { status: 'not_configured' }, error: null }
    },
  },
}
