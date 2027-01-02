import { expect, test } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { parse } from '@babel/parser'
import { approveAllLoggedHours, bulkResultText } from '../src/loggedHoursBulk'
import * as reads from '../src/fetchAllRows'

const ids = Array.from({ length: 1080 }, (_, i) => 'entry-' + i)
test('Approve all reports all 1,080 changes with capped responses and never writes an ID twice', async () => {
  const writes = []
  const result = await approveAllLoggedHours({ rpc: async (_, { p_entries }) => {
    writes.push(...p_entries)
    return { data: p_entries.slice(0,1000).map(id => ({ id, hours: 1 })) }
  } }, ids, 'reviewer')
  expect(writes).toEqual(ids)
  expect(result.approvedIds.size).toBe(1080)
  expect(result.approvedHours).toBe(1080)
})
test('a later refusal preserves receipts, stops and never reports Nothing changed', async () => {
  let calls = 0
  const result = await approveAllLoggedHours({ rpc: async (_, { p_entries }) => ++calls > 1 ?
    { error: { message: 'Permission denied' } } : { data: p_entries.map(id => ({ id, hours: 1 })) }
  }, ids, 'reviewer')
  expect(result.error?.message).toBe('Permission denied')
  expect(calls).toBe(2)
  expect(result.approvedIds.size).toBeGreaterThan(0)
  expect(bulkResultText([], result).text).toContain(String(result.approvedIds.size))
})
test('named checkout lookups fit a URL, do not double count and reject partial results', async () => {
  let largest = 0
  const result = await reads.fetchByIds([...ids, ...ids], async batch => {
    largest = Math.max(largest, batch.length)
    return { data: batch.map(id => ({ id })) }
  })
  expect(largest).toBeLessThanOrEqual(100)
  expect(result.data.map(r => r.id)).toEqual(ids)
  const failed = await reads.fetchByIds(ids, async b => b.includes(ids.at(-1)) ? { error: { code: '42501' } } : { data: b })
  expect(failed).toEqual({ data: null, error: { code: '42501' } })
})

// Inventory concrete query chains in pages, API and Edge code (including TS).
// Exercise the cap with one sentinel after the first 1,000 for each growing list.
// Keep singleton lookups, exact HEAD counts and deliberate small previews separate.
const growing = new Set(('attendance_events session_reviews logged_hours logged_hours_corrections session_corrections hour_adjustments ' +
  'hour_goals events event_signups event_roles event_attendance tasks task_claims task_required_skills task_updates task_idea_cert_requirements ' +
  'driver_ratings drive_sessions hp_attempts battery_runs auto_runs robot_matches robot_match_sync_files ' +
  'absence_requests standing_records member_notices feedback survey_responses survey_answers survey_questions ' +
  'profiles member_roles guardian_links event_rosters member_conflicts subteam_status_reports team_weeks media_exceptions ' +
  'handbook_acknowledgments position_assignments member_applications parent_responses parent_link_requests access_requests surveys ' +
  'member_skills member_permissions signout_requests discord_calendar_posts').split(' '))
function inventory(path, source) {
  const calls = []
  const visit = (node, ancestors) => {
    if (!node?.type) return
    if (node.type === 'CallExpression' && ['from','rpc'].includes(node.callee.property?.name) && node.arguments[0]?.type === 'StringLiteral') {
      const table = node.arguments[0].value
      const chain = []
      for (const x of ancestors) {
        if (x.type === 'MemberExpression') continue
        if (x.type !== 'CallExpression' || x.callee.property?.name === 'then') break
        chain.push(x)
      }
      const has = k => chain.find(x => x.callee.property?.name === k)
      const select = has('select')
      const rpc = node.callee.property.name === 'rpc'
      if (rpc || (select && !['insert','delete','update','upsert'].some(has))) {
        const code = source.slice(node.start, chain.at(-1)?.end ?? node.end)
        const limit = has('limit')?.arguments[0].value
        const wrapper = ancestors.find(x => ['fetchAllRows','fetchByIds','allRows','pagedRead'].includes(x.callee?.name))
        const bounded = (table === 'member_roles' && has('eq')?.arguments[0].value === 'member_id') || has('maybeSingle') || has('single') || /head:\s*true/.test(code) || limit < 1000 && !['battery_runs', 'robot_match_sync_files'].includes(table)
        const many = rpc ? ['admin_get_members','driver_rating_scores','staff_standing_overview','staff_participation','tour_completion_overview','staff_emergency_sheet'].includes(table)
          : growing.has(table)
        if (!bounded && many) calls.push({ path, line: node.loc.start.line, table, paged: !!wrapper, method: wrapper?.callee.name, keys: wrapper?.arguments.slice(1).map(arg => arg.value) })
      }
    }
    for (const v of Object.values(node)) {
      if (Array.isArray(v)) v.forEach(x => visit(x, [node, ...ancestors]))
      else if (v?.type) visit(v, [node, ...ancestors])
    }
  }
  visit(parse(source, { sourceType: 'module', plugins: ['jsx','typescript'] }).program, [])
  return calls
}
test('season lists are fully paged, including large declared limits and set-returning functions', async () => {
  const rows = Array.from({ length: 1001 }, (_, id) => ({ id }))
  const seen = new Set()
  let total = 0
  const unpaged = []
  for (const dir of ['src','api','supabase/functions']) {
    for (const f of readdirSync(dir, { recursive: true })) {
      if (!/\.[jt]sx?$/.test(f) || f.startsWith('dev/') || f.includes('.generated.') || f.includes('.test.')) continue
      const path = dir + '/' + f
      for (const q of inventory(path, readFileSync(path, 'utf8'))) {
        total++
        seen.add(q.table)
        const ordered = []
        const query = () => ({
          order(k) { ordered.push(k); return this },
          range(i, j) { return { data: rows.slice(i, Math.min(i + 1000, j + 1)) } },
          then(resolve) { resolve(this.range(0, 999)) },
        })
        // Replay the pagination decision, with every row matching the filters.
        // The Edge handlers and individual ID lookups have separate tests.
        if (q.method === 'fetchByIds' || q.method === 'allRows') continue
        const result = q.paged ? await reads[q.method](query, ...q.keys) : await query()
        if (result.data.at(-1)?.id !== 1000) unpaged.push(q.path + ':' + q.line + ' ' + q.table + ' lost row 1001')
        if (q.method === 'pagedRead') expect(ordered[0]).toBeTruthy()
      }
    }
  }
  expect(inventory('broken', "db.from('tasks').select('*').limit(3000)")[0].paged).toBe(false)
  expect(inventory('preview', "db.from('tasks').select('*').limit(5)")).toHaveLength(0)
  console.log('Growing queries', total, 'tables or functions', seen.size)
  expect(total).toBeGreaterThan(100)
  expect(unpaged).toEqual([])
})

test('the two single-file Edge deployments and Discord use identical pagination', () => {
  const helpers = ['calendar-feed/index.ts', 'cron-notify/index.ts', 'discord-calendar/lib/calendarSync.js']
    .map(path => readFileSync('supabase/functions/' + path, 'utf8').split('async function allRows')[1]
      .replace(': () => any', '').replace(': string[]', '').replace(': any[]', '').trim())
  expect(new Set(helpers).size).toBe(1)
})

test('bulk feedback receipts cover every move and undo without replaying any write', async () => {
  const changes = ids.map(id => ({ id, previous_status: 'new' }))
  const send = async values => ({ data: values.slice(0, 1000) })
  const moved = await reads.collectReceipts(changes, send)
  expect(moved.data).toEqual(changes)
  const undone = await reads.collectReceipts(moved.data, send)
  expect(undone.data).toEqual(changes)
  let calls = 0
  const partial = await reads.collectReceipts(changes, batch => ++calls === 1 ? send(batch) : { error: { code: '42501' } })
  expect(partial.error.code).toBe('42501')
  expect(partial.data).toEqual(changes.slice(0,1000))
  expect(calls).toBe(2)
})

test('losing the approval response cannot prove that nothing changed', async () => {
  const res = await approveAllLoggedHours({ rpc: async () => ({ error: { message: 'Failed to fetch', code: '' } }) }, ids, 'reviewer')
  expect(bulkResultText([], res).text).not.toContain('Nothing changed')
})
