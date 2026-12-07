// Fixture: match strategy (supabase/migrations/0060_match_strategy.sql,
// ledger 0046). A port of 0060's rules for browser workflows; the SQL is
// proven by 0060_match_strategy_rls_test.sql and tools/sql-harness/mutants-0060.mjs.
//
// Seed: Riley (student2) is the drive coach for the Fixture Regional scouting
// event (an event_roles row), so a spec can show a coach editing while Sam,
// an ordinary scout, only reads.
import { planProblem } from '../../../strategy/plan.js'

const EVENT = '16000000-0000-4000-8000-000000000001'
const rows = (db, name) => db[name] ?? []
const ok = (data) => ({ data, error: null })
const fail = (message, code = '22023') => ({ data: null, error: { message, code } })
const stamp = (now) => new Date(now).toISOString()
const MATCH = /^[a-z0-9_]{1,40}$/
const SLUG = /^[a-z][a-z0-9_]{0,23}$/
// scouting_private.caller_access (0022): an approved, active student or staff account, never parent-only.
const eligible = ({ user, persona, db }) => !!user?.id && !persona?.isParent && rows(db, 'profiles').some(p => p.id === user.id && p.approved && p.status === 'active') && (persona?.isStaff || persona?.roles?.includes('student'))
// scouting_private.can_manage (0022): staff, scouting.manage, or this event's scouting lead.
const manages = (ctx, event) => eligible(ctx) && (ctx.persona?.isStaff
  || rows(ctx.db, 'event_roles').some(r => r.event_id === event && r.member_id === ctx.user.id && r.role === 'scouting_lead')
  || rows(ctx.db, 'member_permissions').some(r => r.member_id === ctx.user.id && r.capability === 'scouting.manage'))
// scouting_private.strategy_coach_ranges (0060).
function coachRanges({ db, user }, event) {
  const out = rows(db, 'event_roles').filter(r => r.event_id === event && r.member_id === user?.id && r.role === 'drive_coach').map(() => [null, null])
  for (const rr of rows(db, 'role_requests').filter(r => r.member_id === user?.id && r.role === 'drive_coach' && r.status === 'assigned')) {
    const s = rows(db, 'role_slots').find(x => x.id === rr.slot_id && x.event_id === event)
    if (s) out.push([s.match_from ?? null, s.match_to ?? s.match_from ?? null])
  }
  return out
}
function canEdit(ctx, event, match) {
  if (!eligible(ctx)) return false
  if (manages(ctx, event)) return true
  const m = /^qm([0-9]{1,3})$/.exec(match)
  return coachRanges(ctx, event).some(([a, b]) => a == null || (m && Number(m[1]) >= a && Number(m[1]) <= b))
}
const nameOf = (db, id) => { const p = rows(db, 'profiles').find(x => x.id === id); return (p?.nickname || '').trim() || (p?.full_name || '').trim() || null }
const planJson = (db, r) => ({ match_key: r.match_key, plan: structuredClone(r.plan), version: r.version, updated_at: r.updated_at, by_name: nameOf(db, r.plan?.by) })

export default {
  migration: '0060',
  creates: { tables: ['match_strategy', 'match_strategy_plays'], rpcs: ['match_strategy_get', 'match_strategy_save', 'match_strategy_plays_save'] },
  visible: { match_strategy: () => false, match_strategy_plays: () => false },
  seed: ({ ids }) => ({
    event_roles: [{ event_id: EVENT, member_id: ids.student2, role: 'drive_coach', reason: 'Drive coach for the fixture event', assigned_by: ids.mentor }],
  }),
  rpcs: {
    match_strategy_get: (ctx) => {
      if (!eligible(ctx)) return fail('Match strategy is for students and staff who can scout.', '42501')
      const e = ctx.args.p_event
      return ok({
        event_id: e,
        plans: rows(ctx.db, 'match_strategy').filter(r => r.event_id === e).sort((a, b) => a.match_key.localeCompare(b.match_key)).map(r => planJson(ctx.db, r)),
        plays: structuredClone(rows(ctx.db, 'match_strategy_plays').find(r => r.event_id === e)?.plays ?? null),
        manager: manages(ctx, e),
        coach: coachRanges(ctx, e),
      })
    },
    match_strategy_save: (ctx) => {
      const { args: a, db, engine, user, now } = ctx
      const match = String(a.p_match ?? '')
      if (!canEdit(ctx, a.p_event, match)) return fail('Only staff, scouting leads and the drive coach for this match can change its plan.', '42501')
      if (!rows(db, 'events').some(e => e.id === a.p_event && ['competition', 'training'].includes(e.kind))) return fail('Choose a competition or training event.')
      if (!MATCH.test(match)) return fail('Name the match.')
      const problem = planProblem(a.p_plan)
      if (problem) return fail(problem)
      const cur = rows(db, 'match_strategy').find(r => r.event_id === a.p_event && r.match_key === match)
      if (Number(a.p_expected ?? 0) !== (cur?.version ?? 0)) return fail('Someone else changed this plan. Look at theirs, then save again.', 'PT409')
      const plan = { ...structuredClone(a.p_plan), by: user.id, at: stamp(now) }
      const row = cur
        ? engine.updateRows('match_strategy', r => r === cur || (r.event_id === a.p_event && r.match_key === match), { plan, version: cur.version + 1, updated_at: stamp(now) })[0]
        : engine.insertRow('match_strategy', { event_id: a.p_event, match_key: match, plan, version: 1, updated_at: stamp(now) })
      return ok(planJson(db, row))
    },
    match_strategy_plays_save: (ctx) => {
      const { args: a, db, engine, now } = ctx
      if (!manages(ctx, a.p_event)) return fail('Only scouting managers can change the plays.', '42501')
      const list = a.p_plays
      if (!Array.isArray(list) || list.length < 1 || list.length > 10) return fail('Name 1 to 10 plays.')
      const ids = new Set()
      for (const p of list) {
        if (!p || typeof p !== 'object' || Object.keys(p).some(k => !['id', 'label', 'hint'].includes(k))) return fail('A play has an id, a name and a hint.')
        if (!SLUG.test(p.id ?? '') || ids.has(p.id)) return fail('Each play needs its own short id.')
        if (typeof p.label !== 'string' || !p.label.trim() || p.label.length > 24) return fail('A play name is 1 to 24 characters.')
        if ('hint' in p && (typeof p.hint !== 'string' || p.hint.length > 80)) return fail('A hint is up to 80 characters.')
        ids.add(p.id)
      }
      engine.deleteRows('match_strategy_plays', r => r.event_id === a.p_event)
      const row = engine.insertRow('match_strategy_plays', { event_id: a.p_event, plays: structuredClone(list), updated_at: stamp(now) })
      return ok({ event_id: row.event_id, plays: row.plays })
    },
  },
}
