// Fixture: scouting shift pings (supabase/migrations/0053_scout_shift_pings.sql,
// ledger 0037). A port of 0053's three client functions for browser
// workflows; the SQL, the pg_cron sender and the Nexus webhook path are proven
// by 0053_scout_shift_pings_rls_test.sql and mutants-0053.mjs, never here.
// The event window rule is left out on purpose: the fixture's competition is
// always "on".
const rows = (db, name) => db[name] ?? []
const ok = (data) => ({ data, error: null })
const fail = (message, code = '22023') => ({ data: null, error: { message, code } })
const KEY = /^20[0-9]{2}[a-z0-9]{1,16}$/
const eligible = ({ user, persona, db }) => !!user?.id && !persona?.isParent && rows(db, 'profiles').some(p => p.id === user.id && p.approved && p.status === 'active') && (persona?.isStaff || persona?.roles?.includes('student'))
const manages = (ctx, event) => eligible(ctx) && (ctx.persona?.isStaff
  || rows(ctx.db, 'event_roles').some(r => r.event_id === event && r.member_id === ctx.user.id && r.role === 'scouting_lead')
  || rows(ctx.db, 'member_permissions').some(r => r.member_id === ctx.user.id && r.capability === 'scouting.manage'))
const shape = (event, r) => ({ event_id: event, field_match: r?.field_match ?? null, field_via: r?.field_via ?? null, field_at: r?.field_at ?? null,
  ping_lead: r?.ping_lead ?? 2, pings_on: r?.pings_on ?? true, meet_at: r?.meet_at ?? null, tba_key: r?.tba_key ?? null })

function upsert(ctx, event, patch) {
  const old = rows(ctx.db, 'scouting_now').find(r => r.event_id === event)
  const next = { ...(old ?? { event_id: event, match_number: 0, block_size: 12, updated_at: new Date(ctx.now).toISOString() }), ...patch }
  if (old) ctx.engine.updateRows('scouting_now', r => r.event_id === event, next)
  else ctx.engine.insertRow('scouting_now', next)
  return next
}

export default {
  migration: '0053',
  creates: {
    columns: { scouting_now: ['field_match', 'field_via', 'field_at', 'ping_lead', 'pings_on', 'meet_at', 'tba_key'] },
    rpcs: ['scouting_pings_get', 'scouting_ping_settings_set', 'scouting_field_seen'],
  },
  rpcs: {
    scouting_pings_get: (ctx) => {
      if (!eligible(ctx)) return fail('Scouting is available to approved student and staff accounts.', '42501')
      return ok(shape(ctx.args.p_event, rows(ctx.db, 'scouting_now').find(r => r.event_id === ctx.args.p_event)))
    },
    scouting_ping_settings_set: (ctx) => {
      const { p_event: event, p_on: on, p_lead: lead, p_meet_at: meetRaw } = ctx.args
      if (!manages(ctx, event)) return fail('Only scouting managers can change shift pings.', '42501')
      if (on == null && lead == null && meetRaw == null) return fail('Change something: on or off, the lead, or where scouts sit.')
      if (lead != null && (!Number.isInteger(lead) || lead < 1 || lead > 4)) return fail('Pings go out 1 to 4 matches ahead.')
      const meet = meetRaw == null ? undefined : (String(meetRaw).trim() || null)
      if (meet && meet.length > 120) return fail('Where scouts sit is 120 characters at most.')
      const old = rows(ctx.db, 'scouting_now').find(r => r.event_id === event)
      const next = upsert(ctx, event, { pings_on: on ?? old?.pings_on ?? true, ping_lead: lead ?? old?.ping_lead ?? 2, meet_at: meet === undefined ? old?.meet_at ?? null : meet })
      return ok(shape(event, next))
    },
    scouting_field_seen: (ctx) => {
      const { p_event: event, p_match: match, p_via: via, p_key: key } = ctx.args
      if (!eligible(ctx)) return fail('Scouting is available to approved student and staff accounts.', '42501')
      if (!Number.isInteger(match) || match < 1 || match > 999) return fail('A match number is 1 to 999.')
      if (!['nexus', 'tba'].includes(via)) return fail('The field match comes from Nexus or The Blue Alliance.')
      if (key != null && !KEY.test(key)) return fail('That is not a Blue Alliance event key.')
      const manager = manages(ctx, event)
      const old = rows(ctx.db, 'scouting_now').find(r => r.event_id === event)
      const field = old?.field_match ?? 0, cur = Math.max(old?.match_number ?? 0, field)
      const patch = {}
      if (!old?.tba_key || (manager && key)) patch.tba_key = key ?? old?.tba_key ?? null
      if (match > field || manager) {
        const recent = old?.field_at && Date.parse(old.field_at) > new Date(ctx.now).getTime() - 15 * 60e3
        if (!manager && cur > 0 && match > cur + 3 && recent) return fail('That is more than 3 matches past the field. A scouting lead can move it.')
        Object.assign(patch, { field_match: match, field_via: via, field_at: new Date(ctx.now).toISOString() })
      }
      return ok(shape(event, upsert(ctx, event, patch)))
    },
  },
}
