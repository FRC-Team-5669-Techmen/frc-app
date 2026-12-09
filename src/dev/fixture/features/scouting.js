import { matchIdentity } from '../../../scouting/provenance.js'
import { nexusMap } from '../nexus-map.js'
import { validMapKey } from '../../../scouting/pit-map-model.js'
import { superProblem } from './scoutingshifts.js'
import { customProblem } from './scoutingoptions.js'
import { fixtureResults } from './pickboard.js'
// Fixture-only port of scouting rules. This proves browser workflows; SQL and
// RLS are independently exercised by 0022_scouting_rls_test.sql.
const EVENT = '16000000-0000-4000-8000-000000000001'
const id = (n) => `22000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const rows = (db, name) => db[name] ?? []
const ok = (data) => ({ data, error: null })
const fail = (message, code = '22023') => ({ data: null, error: { message, code } })
const stamp = (now) => new Date(now).toISOString()
const eligible = ({ user, persona, db }) => !!user?.id && !persona?.isParent && rows(db, 'profiles').some(p => p.id === user.id && p.approved && ['active', 'folded'].includes(p.status)) && (persona?.isStaff || persona?.roles?.includes('student'))
const manages = (ctx, event) => eligible(ctx) && (ctx.persona?.isStaff
  || rows(ctx.db, 'event_roles').some(r => r.event_id === event && r.member_id === ctx.user.id && r.role === 'scouting_lead')
  || rows(ctx.db, 'member_permissions').some(r => r.member_id === ctx.user.id && r.capability === 'scouting.manage'))

const YNS = ['yes', 'no', 'did_not_see']
function matchProblem(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return 'Match fields must be an object.'
  for (const [k, v] of Object.entries(m)) {
    if (v === null) return 'Leave a match field out when it was not recorded; null is not an answer.'
    if (['auto_fuel', 'teleop_fuel', 'teleop_missed'].includes(k)) { if (!Number.isInteger(v) || v < 0 || v > 500) return 'A FUEL count is a whole number from 0 to 500.' }
    else if (['auto_climb', 'shuttled', 'died', 'tipped', 'stuck', 'broke'].includes(k)) { if (!YNS.includes(v)) return 'Choose yes, no or did not see.' }
    else if (k === 'defense') { if (!['none', 'some', 'most'].includes(v)) return 'Defense is none, some or most of the match.' }
    else if (['defense_rating', 'driver_skill'].includes(k)) { if (![1, 2, 3, 4, 5].includes(v)) return 'A rating is a whole number from 1 to 5.' }
    else if (k === 'tower') { if (!['none', 'level1', 'level2', 'level3', 'failed', 'did_not_see'].includes(v)) return 'Choose the TOWER level reached.' }
    else if (k === 'fouls') { if (typeof v !== 'string' || v.length > 500) return 'Fouls and cards are a note of at most 500 characters.' }
    else return 'Unknown match field.'
  }
  return null
}

function save(ctx) {
  const { args: a, db, user, engine, now, uuid } = ctx
  if (!eligible(ctx)) return fail('Scouting is available to approved students and staff.', '42501')
  if (a.p_actor !== user.id) return fail('This save belongs to another account.', '42501')
  if (!rows(db, 'events').some(e => e.id === a.p_event)) return fail('Event not found.')
  const oldOperation = rows(db, 'scouting_operations').find(r => r.operation_id === a.p_operation && r.member_id === user.id)
  if (oldOperation) return JSON.stringify(oldOperation.request) === JSON.stringify(a) ? ok(oldOperation.result) : fail('This operation was already used with different data.')
  const old = rows(db, 'scouting_records').find(r => r.id === a.p_id)
  const manager = manages(ctx, a.p_event)
  if (['assignment', 'team'].includes(a.p_kind) && !manager) return fail('Scouting manager required.', '42501')
  if (old && old.member_id !== user.id && (!manager || ['observation', 'pick_list'].includes(old.kind))) return fail('Only the author can change that record.', '42501')
  if (old && (old.event_id !== a.p_event || old.kind !== a.p_kind || old.team_number !== a.p_team || old.match_key !== a.p_match)) return fail('The identity of a record cannot change.')
  if ((old?.version ?? 0) !== a.p_expected_version) return fail('This record changed. Review the newer version before applying your edit.', 'PT409')
  const p = a.p_payload
  if (!p || Array.isArray(p) || typeof p !== 'object') return fail('A record needs an object payload.')
  if (!['pit', 'observation', 'assignment', 'message', 'pick_list', 'team'].includes(a.p_kind)) return fail('Unknown record kind.')
  if (a.p_kind !== 'pick_list' && (!Number.isInteger(a.p_team) || a.p_team < 1)) return fail('Choose a team.')
  if (['assignment', 'observation'].includes(a.p_kind) && !a.p_match?.trim()) return fail('Enter the match.')
  if (a.p_kind === 'observation' && (!['live', 'video'].includes(p.source) || Object.values(p.answers ?? {}).some(v => !['yes', 'no', 'did_not_see', 'not_applicable'].includes(v)))) return fail('Choose an observation state explicitly.')
  if (['observation', 'assignment'].includes(a.p_kind)) {
    if ('source_scope' in p && !['current', 'external'].includes(p.source_scope)) return fail('Invalid footage scope.')
    if ('source_event' in p && p.source_scope !== 'external') return fail('A source event needs external scope.')
    if (p.source_scope === 'external' && (!/^\d{4}[a-z0-9]{2,40}$/.test(p.source_event || '') || !a.p_match.startsWith(`${p.source_event}_`) || !/^https:\/\/[^\s]+$/.test(p.video_url || '') || (a.p_kind === 'observation' && p.source !== 'video'))) return fail('Prior-event footage needs its source event, full match key and video URL.')
    if (a.p_kind === 'observation' && p.assignment_id && !rows(db, 'scouting_records').some(r => r.id === p.assignment_id && r.kind === 'assignment' && r.event_id === a.p_event && r.team_number === a.p_team && r.match_key === a.p_match && r.payload.assignee === user.id && r.payload.status !== 'cancelled' && (r.payload.source_scope || 'current') === (p.source_scope || 'current') && (r.payload.source_event || null) === (p.source_event || null))) return fail('This assignment does not match your observation.')
  }
  // 0027 (port of scouting_private.validate_match): the REBUILT match fields.
  if ('match' in p) {
    if (a.p_kind !== 'observation' || !ctx.engine.applied('0027')) return fail('Unknown scouting field.')
    const problem = matchProblem(p.match)
    if (problem) return fail(problem)
  }
  // 0030 (port of the super-scout rules in scouting_private.validate).
  if (['role', 'super', 'alliance', 'teams'].some(k => k in p)) {
    if (!ctx.engine.applied('0030')) return fail('Unknown scouting field.')
    const problem = superProblem(a, p)
    if (problem) return fail(problem)
  }
  // 0037 (port of scouting_private.validate_custom): observation options.
  if ('custom' in p) {
    if (a.p_kind !== 'observation' || !ctx.engine.applied('0037')) return fail('Unknown scouting field.')
    if (p.role === 'super') return fail('A super-scout note carries no observation option answers.')
    const problem = customProblem(db, p.custom)
    if (problem) return fail(problem)
  }
  if (a.p_kind === 'pit' && Object.values(p.capabilities ?? {}).some(v => !['yes', 'no', 'unknown'].includes(v))) return fail('Choose a pit claim state.')
  if (a.p_kind === 'message' && (!p.text?.trim() || !['open', 'resolved'].includes(p.status))) return fail('Enter a message and status.')
  if (a.p_kind === 'message' && p.reply_to && !rows(db, 'scouting_records').some(r => r.id === p.reply_to && r.kind === 'message' && r.event_id === a.p_event && r.team_number === a.p_team && !r.payload.reply_to)) return fail('A reply must reference an original pit message for the same team and event.')
  if (old && a.p_kind === 'message' && old.payload.reply_to !== p.reply_to) return fail('A reply cannot move to another conversation.')
  if (a.p_kind === 'pick_list') {
    if (!Array.isArray(p.entries) || new Set(p.entries.map(e => e.team)).size !== p.entries.length || p.entries.some(e => !Number.isInteger(e.team) || e.team <= 0 || ![1, 2, 3, 'dnp'].includes(e.tier) || !Number.isInteger(e.rank) || e.rank <= 0)) return fail('A pick list needs unique teams, tiers, and positive ranks.')
    if (!old && rows(db, 'scouting_records').some(r => r.event_id === a.p_event && r.member_id === user.id && r.kind === 'pick_list')) return fail('Your pick list already exists. Reload it before editing.', 'PT409')
  }
  if (!old && rows(db, 'scouting_records').some(r => r.event_id === a.p_event && r.kind === a.p_kind && (
    (['team', 'pit'].includes(a.p_kind) && r.team_number === a.p_team)
    || (a.p_kind === 'observation' && r.member_id === user.id && r.team_number === a.p_team && matchIdentity(r) === matchIdentity({ match_key: a.p_match, payload: p }))
    || (a.p_kind === 'assignment' && p.status !== 'cancelled' && r.payload.status !== 'cancelled' && r.payload.assignee === p.assignee && r.team_number === a.p_team && matchIdentity(r) === matchIdentity({ match_key: a.p_match, payload: p }))
  ))) return fail('A record already exists. Refresh and edit it.', 'PT409')
  const at = stamp(now)
  const record = { id: a.p_id, event_id: a.p_event, member_id: old?.member_id ?? user.id, kind: a.p_kind, team_number: a.p_team, match_key: a.p_match, payload: structuredClone(p), version: (old?.version ?? 0) + 1, created_at: old?.created_at ?? at, updated_at: at }
  if (old) engine.updateRows('scouting_records', r => r.id === record.id, record)
  else engine.insertRow('scouting_records', record)
  engine.insertRow('scouting_revisions', { record_id: record.id, event_id: record.event_id, member_id: record.member_id, changed_by: user.id, version: record.version, snapshot: structuredClone(record), created_at: at })
  engine.insertRow('scouting_operations', { operation_id: a.p_operation, member_id: user.id, request: structuredClone(a), result: structuredClone(record), created_at: at })
  if (['message', 'observation'].includes(a.p_kind) && p.request_delivery) engine.insertRow('scouting_delivery', { id: uuid(), record_id: record.id, event_id: record.event_id, record_version: record.version, status: 'queued', created_at: at, updated_at: at })
  return ok(record)
}

export default {
  migration: '0022',
  creates: {
    tables: ['scouting_records', 'scouting_revisions', 'scouting_operations', 'scouting_delivery'],
    rpcs: ['scouting_save', 'scouting_can_manage', 'scouting_can_access', 'scouting_roster'],
  },
  seed: ({ ids, now }) => {
    const at = stamp(now)
    const record = (n, kind, team, payload, member = ids.mentor, match = null) => ({ id: id(n), event_id: EVENT, member_id: member, kind, team_number: team, match_key: match, payload, version: 1, created_at: at, updated_at: at })
    const records = [
      ...[[4414, 'HighTide', 86], [5669, 'Techmen', 62], [1538, 'The Holy Cows', 74], [1323, 'MadTown Robotics', null]].map(([team, name, epa], i) => record(i + 1, 'team', team, { name, pit_location: `A${i + 10}`, source: 'manual', source_url: '', fetched_at: at, epa, epa_source: 'statbotics', epa_fetched_at: at })),
      record(10, 'pit', 4414, { capabilities: { trench: 'yes', bump: 'yes', ground_intake: 'yes' }, notes: 'Claims all three capabilities. Verify in matches.', pit_location: 'A10' }),
      record(11, 'pit', 5669, { capabilities: { trench: 'unknown', bump: 'yes', ground_intake: 'yes' }, notes: '', pit_location: 'A11' }),
      record(20, 'assignment', 4414, { assignee: ids.student, status: 'assigned', instructions: 'Watch their intake and crossing routes.', video_url: '' }, ids.mentor, 'qm1'),
      record(21, 'assignment', 1538, { assignee: ids.student2, status: 'assigned', instructions: 'Review a previous match.', video_url: 'https://www.youtube.com/watch?v=XM7l9Z1HiDs' }, ids.mentor, 'qm2'),
      record(30, 'message', 1538, { text: 'Ask whether the intake jam was repaired.', status: 'open', request_delivery: true }, ids.student2),
      record(40, 'observation', 4414, { answers: { trench: 'yes', bump: 'did_not_see', ground_intake: 'yes' }, notes: 'Clean trench crossing.', source: 'live', video_url: '' }, ids.student2, 'qm3'),
      record(41, 'observation', 4414, { answers: { trench: 'no', bump: 'yes', ground_intake: 'yes' }, notes: 'Stopped at the trench.', source: 'live', video_url: '' }, ids.student2, 'qm4'),
      record(50, 'pick_list', null, { entries: [{ team: 4414, tier: 1, rank: 1 }, { team: 1538, tier: 1, rank: 2 }, { team: 5669, tier: 2, rank: 1 }, { team: 1323, tier: 3, rank: 1 }] }, ids.student),
      record(51, 'pick_list', null, { entries: [{ team: 1538, tier: 1, rank: 1 }, { team: 4414, tier: 1, rank: 2 }, { team: 5669, tier: 2, rank: 1 }, { team: 1323, tier: 'dnp', rank: 1 }] }, ids.student2),
    ]
    return {
      scouting_records: records,
      scouting_revisions: records.map((r, i) => ({ record_id: r.id, event_id: EVENT, member_id: r.member_id, changed_by: r.member_id, version: 1, snapshot: structuredClone(r), created_at: at })),
      scouting_operations: [],
      scouting_delivery: [{ id: id(200), record_id: id(30), event_id: EVENT, record_version: 1, status: 'failed', error: 'Fixture: Discord unavailable. The scouting note is saved.', created_at: at, updated_at: at }],
    }
  },
  visible: {
    scouting_records: eligible,
    scouting_revisions: eligible,
    scouting_operations: () => false,
    scouting_delivery: eligible,
  },
  rpcs: {
    scouting_can_access: ctx => ok(eligible(ctx)),
    scouting_can_manage: ctx => ok(manages(ctx, ctx.args.p_event)),
    scouting_roster: ctx => manages(ctx, ctx.args.p_event) ? ok(rows(ctx.db, 'profiles').filter(p => p.approved && p.status === 'active' && (!rows(ctx.db, 'member_roles').some(r => r.member_id === p.id && r.role === 'parent') || rows(ctx.db, 'member_roles').some(r => r.member_id === p.id && ['admin','mentor','lead'].includes(r.role)))).map(p => ({ id:p.id, full_name:p.full_name, nickname:p.nickname }))) : fail('Scouting manager required.', '42501'),
    scouting_save: save,
  },
  functions: {
    // api/tba.js (ledger 0035): the public Blue Alliance feed. Fixture Regional
    // links to 2026cabl by its dates; 40 of its 60 qualification matches are played.
    'api-tba': ({ body, db, now }) => {
      // A spec can take The Blue Alliance away (no event, or the site down):
      // localStorage 'fx:tba-off' = '1' answers 503 for every request.
      try { if (globalThis.localStorage?.getItem('fx:tba-off') === '1') return fail('The Blue Alliance is not answering.', '503') } catch { /* no storage */ }
      const comp = rows(db, 'events').find(e => e.id === EVENT)
      const day = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
      if (body?.team) return ok({ team: Number(body.team), year: Number(body.year), events: [
        { key: '2026casgv', title: 'CA District San Gabriel Valley Event (2026)', start: '2026-03-27', end: '2026-03-29' },
        ...(comp ? [{ key: '2026cabl', title: 'Beach Blitz presented by the Gene Haas Foundation (2026)', start: day(comp.starts_at), end: day(new Date(Date.parse(comp.ends_at ?? comp.starts_at) - 1).toISOString()) }] : []),
      ] })
      if (body?.event !== '2026cabl') return fail(`The Blue Alliance has no event ${body?.event}.`, '404')
      const r = fixtureResults({ played: 40, now })
      return ok({ event_key: '2026cabl', title: 'Beach Blitz presented by the Gene Haas Foundation (2026)', start: null, end: null,
        teams: r.teams.map(t => ({ team_number: t.team_number, payload: { name: t.payload.name, source: 'tba' } })), matches: r.matches, alliances: [], fetched_at: r.fetched_at, source: 'tba-pages' })
    },
    // api/nexus.js: the field queue. Off (not configured) unless a spec sets
    // localStorage 'fx:nexus' to the qualification match on the field.
    'api-nexus': ({ body }) => {
      let n = null
      try { n = Number(globalThis.localStorage?.getItem('fx:nexus') ?? '') || null } catch { /* no storage */ }
      if (!n) return fail('Nexus is not configured.', '503')
      // The pit display (ledger 0045) also reads match times, announcements and
      // parts requests: every match 7 minutes apart, the field 6 minutes behind.
      const t0 = Date.now(), MIN = 60e3
      const status = q => (q === n ? 'On field' : q === n + 1 ? 'On deck' : q === n + 2 ? 'Now queuing' : q === n + 3 ? 'Queuing soon' : q < n ? 'Completed' : null)
      const matches = Array.from({ length: 60 }, (_, i) => i + 1).map(q => ({ label: `Qualification ${q}`, status: status(q), red: [], blue: [],
        times: { scheduledStartTime: t0 + (q - n) * 7 * MIN, estimatedStartTime: t0 + (q - n) * 7 * MIN + 6 * MIN, ...(q > n + 2 ? { estimatedQueueTime: t0 + (q - n - 2) * 7 * MIN } : {}) } }))
      return ok({ event_key: body?.event, on_field: n, now_queuing: n + 2, as_of: new Date().toISOString(), source: 'nexus', matches,
        announcements: [{ id: 'fx-a1', text: 'Fixture announcement: robot inspection closes at 5 PM.', at: t0 }],
        parts_requests: [{ id: 'fx-p1', text: 'Fixture part: one 10-32 shoulder bolt', team: '1538', at: t0 }] })
    },
    'scouting-import': ({ body, persona, now }) => {
      if (!persona || persona.isParent) return fail('Not permitted.', '42501')
      // A roster import answers only for 2026cabl, with the pick board's TBA
      // stand-in (features/pickboard.js); any other key is not configured here.
      if (body?.mode !== 'pit_map') return body?.event_key === '2026cabl' && body.event_id === EVENT ? ok(fixtureResults({ now })) : fail('Roster import is not configured in this fixture.', '503')
      if (body.event_id !== EVENT || !validMapKey(body.event_key)) return fail('Choose a fixture event and valid key.', '22023')
      return ok({ map: structuredClone(nexusMap), event_key: body.event_key, fetched_at: stamp(now), source: 'nexus', source_url: `https://frc.nexus/api/v1/event/${body.event_key}/map`, schema: 'nexus-v1.8.0' })
    },
    'scouting-dispatch': ({ body, persona, engine, now }) => {
      if (!persona || persona.isParent) return fail('Not permitted.', '42501')
      const changed = engine.updateRows('scouting_delivery', r => r.record_id === body?.record_id && ['queued', 'failed', 'not_configured'].includes(r.status), { status: 'not_configured', error: 'Discord is not configured in fixture mode.', updated_at: stamp(now) })
      return ok({ status: 'not_configured', sent: false, count: changed.length })
    },
  },
}
