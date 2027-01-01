// Fixture: quick pulse through staff_pulse (supabase/migrations/0071_hours_true.sql).
// Contract: src/dev/fixture/README.md. Same refusals, in the same order, as the
// SQL body; the member lock and the stale-session close are proven against a
// real PostgreSQL by 0071_hours_true_rls_test.sql and tools/sql-harness/hours-true.mjs.
const refuse = (message, code = '22023') => ({ data: null, error: { code, message, details: null, hint: null } })
const staff = (persona) => ['mentor', 'lead', 'admin'].some((r) => persona?.roles?.includes(r) || persona?.key === r)

export default {
  migration: '0071',
  creates: { rpcs: ['staff_pulse'] },
  rpcs: {
    staff_pulse: ({ args, db, persona, user, engine, now }) => {
      if (!staff(persona)) return refuse('Permission denied: staff role required', '42501')
      if (!['in', 'out'].includes(args.p_type)) return refuse('Type must be in or out')
      if (!(db.profiles ?? []).some((p) => p.id === args.p_member)) return refuse('No member with that id', 'P0002')
      const at = new Date(now instanceof Date ? now : now ?? Date.now()).getTime()
      const last = (db.attendance_events ?? []).filter((e) => e.user_id === args.p_member)
        .sort((a, b) => Date.parse(b.event_time) - Date.parse(a.event_time) || (String(a.id) < String(b.id) ? 1 : -1))[0] ?? null
      if ((last?.id ?? null) !== (args.p_expect ?? null)) return refuse('Attendance changed. Check the current status first.')
      const open = last?.type === 'in' && at - Date.parse(last.event_time) <= 12 * 3600000
      if (args.p_type === 'in' && open) return refuse('Already signed in.')
      if (args.p_type === 'out' && !open) return refuse('Not signed in.')
      if (args.p_type === 'out' && (db.signout_requests ?? []).some((r) => r.in_event_id === last.id && r.status === 'pending')) {
        return refuse('A sign-out request is waiting. Approve it instead.')
      }
      const row = engine.insertRow('attendance_events', {
        user_id: args.p_member, type: args.p_type, category: 'build',
        event_time: new Date(Math.max(at, last ? Date.parse(last.event_time) + 1 : 0)).toISOString(),
        method: 'manual', location: 'manual', manual_entry: true, verified: true, overridden_by: user.id,
      })
      engine.insertRow('attendance_audit', {
        event_id: row.id, member_id: args.p_member, actor_id: user.id, action: 'insert',
        reason: 'Staff override from the presence board', old_value: null,
        new_value: { type: row.type, event_time: row.event_time, category: row.category, location: row.location, method: row.method },
      })
      return { data: row.id, error: null }
    },
  },
}
