// Fixture: the quiet school network check (supabase/migrations/0070_checkin_network.sql).
// Contract: src/dev/fixture/README.md. A browser-only port of the three RPCs the
// mentor panel calls; fixture mode has no triggers or request addresses, so the
// scan side is proven by 0070_checkin_network_rls_test.sql and mutants-0070.mjs.
// The report turns up once a network is named, with one student off it.
const refuse = () => ({ data: null, error: { code: '42501', message: 'Only mentors can see this', details: null, hint: null } })
const mentor = (persona) => ['mentor', 'admin'].some((r) => persona?.roles?.includes(r)) || ['mentor', 'admin'].includes(persona?.key)
const rows = (db) => (Array.isArray(db.school_networks) ? db.school_networks : (db.school_networks = []))

export default {
  migration: '0070',
  creates: { tables: ['school_networks'], rpcs: ['checkin_network_report', 'school_network_add', 'school_network_remove'] },
  rpcs: {
    checkin_network_report: ({ db, persona, now }) => {
      if (!mentor(persona)) return refuse()
      const nets = rows(db)
      const at = new Date(now instanceof Date ? now : now ?? Date.now()).toISOString()
      const people = (db.profiles ?? []).filter((p) => p.approved).map((p) => p.id)
      const days = nets.length ? [
        { day: at.slice(0, 10), checked: 9, other: people.slice(-1).map((id) => ({ member_id: id, at, category: 'build' })) },
        { day: '2026-09-29', checked: 3, other: people.slice(-2).map((id) => ({ member_id: id, at, category: 'volunteer' })) },
      ] : []
      return { data: { networks: nets.map(({ id, net, set_at }) => ({ id, net, set_at })), here: nets.length ? 'school' : 'unset', days }, error: null }
    },
    school_network_add: ({ persona, engine, user, now }) => {
      if (!mentor(persona)) return refuse()
      engine.insertRow('school_networks', { net: '198.51.100.0/24', set_by: user.id, set_at: new Date(now ?? Date.now()).toISOString() })
      return { data: '198.51.100.0/24', error: null }
    },
    school_network_remove: ({ args, db, persona }) => {
      if (!mentor(persona)) return refuse()
      db.school_networks = rows(db).filter((r) => r.id !== args.p_id)
      return { data: null, error: null }
    },
  },
}
