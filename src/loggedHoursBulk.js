// Approve all on /verify-hours (feedback c4f9a940, migration 0040). Pure apart
// from the client passed in, so tests/logged-hours-bulk.test.js drives it with
// a stand-in.
//
// The rule the page keeps: nothing is reported approved that the database did
// not change. staff_approve_logged_hours answers the rows it approved (still
// pending AND listed), and before 0040 is pasted the fallback is one direct
// UPDATE with RETURNING, which answers the same rows. Either way the page
// counts what came back, never what it asked for.

import { writeVia } from './writeVia.js'

// "10.5" / "31.25" / "4": hours as a plain number, no trailing zeros.
export function fmtHoursNumber(h) {
  const n = Math.round((Number(h) || 0) * 100) / 100
  return String(n)
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// What the confirmation states, from exactly the entries shown.
export function summarizeEntries(entries) {
  const list = entries ?? []
  const hours = list.reduce((s, e) => s + (Number(e.hours) || 0), 0)
  return {
    ids: list.map((e) => e.id),
    count: list.length,
    hours,
    question: `Approve ${plural(list.length, 'entry', 'entries')}, ${fmtHoursNumber(hours)} ${hours === 1 ? 'hour' : 'hours'}?`,
  }
}

// -> { approvedIds: Set, approvedHours, error }. Bound each receipt and the legacy fallback URL.
export async function approveAllLoggedHours(client, ids, uid, now = new Date()) {
  const list = [...new Set(ids ?? [])]
  const result = { approvedIds: new Set(), approvedHours: 0, error: null }
  for (let i = 0; i < list.length; i += 100) {
    const batch = list.slice(i, i + 100)
    const { data, error } = await writeVia(client, 'staff_approve_logged_hours', { p_entries: batch },
      { table: 'logged_hours', op: 'update',
        values: { status: 'verified', verified_by: uid, verified_at: now.toISOString() },
        eq: { status: 'pending' }, in: { id: batch }, select: 'id, hours' })
    if (error) return { ...result, error }
    for (const r of data ?? []) {
      if (!batch.includes(r.id) || result.approvedIds.has(r.id)) continue
      result.approvedIds.add(r.id)
      result.approvedHours += Number(r.hours) || 0
    }
  }
  return result
}

// The result line. `entries` is what was shown when the confirm was tapped;
// `nameOf(entry)` names a member. Every entry not approved is named; the page
// then reloads the pending list, so one still waiting shows there again.
export function bulkResultText(entries, result, nameOf = () => 'Member') {
  const shown = entries ?? []
  if (result.error) {
    if (result.approvedIds.size) return { ok: false, text: `Approved ${result.approvedIds.size} entries before the error. Check the pending list before trying again.` }
    const code = result.error.code ? ` (${result.error.code})` : ''
    return { ok: false, text: `Not approved${code}: ${result.error.message ?? 'try again'}. Nothing changed.` }
  }
  const missed = shown.filter((e) => !result.approvedIds.has(e.id))
  const done = `Approved ${plural(result.approvedIds.size, 'entry', 'entries')}, ${fmtHoursNumber(result.approvedHours)} ${result.approvedHours === 1 ? 'hour' : 'hours'}.`
  if (!missed.length) return { ok: true, text: done }
  const who = missed.map((e) => `${nameOf(e)} ${fmtHoursNumber(e.hours)}h`).join(', ')
  return { ok: false, text: `${done} ${missed.length} not approved: ${who}.` }
}
