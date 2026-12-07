// The security watch (ledger 0040, migration 0054, docs/subsystems/security.md).
// Pure: no React. The page (src/SecurityPage.jsx) and its test read the same
// rules, so what a kind is called and how a day is drawn live in one place.
import { isSchemaMissing } from './schemaMissing.js'

// Every kind the log holds, in the order the chart stacks them. The tone is a
// design token name; the label is always shown beside it (color is never the
// only signal).
export const KINDS = Object.freeze([
  { key: 'privileged', label: 'Staff-only action', tone: 'gold', what: 'A member, or someone signed out, called something only staff or an admin may run, and was refused.' },
  { key: 'other_member', label: "Another member's records", tone: 'fault', what: 'The refused call named a member other than the caller.' },
  { key: 'request_failed', label: 'Failed request', tone: 'warn', what: 'A parent link or account claim request that was refused.' },
  { key: 'connector', label: 'Connector', tone: 'steel', what: 'The Claude connector was reached with an account that may not use it.' },
  { key: 'flood', label: 'Flood', tone: 'muted', what: 'Refusals came faster than the watch could keep each one; the count is in the detail.' },
])
const KEY = new Set(KINDS.map((k) => k.key))

export function kindLabel(key) {
  return KINDS.find((k) => k.key === key)?.label ?? 'Other'
}

/** Days for the chart: each with its total and one segment per kind present. */
export function dayBars(days = []) {
  const rows = (Array.isArray(days) ? days : []).map((d) => {
    const segments = KINDS.map((k) => ({ key: k.key, tone: k.tone, label: k.label, n: Math.max(0, Number(d?.[k.key]) || 0) })).filter((s) => s.n > 0)
    return { day: String(d?.day ?? ''), total: segments.reduce((n, s) => n + s.n, 0), segments }
  })
  const max = rows.reduce((m, r) => Math.max(m, r.total), 0)
  return { rows, max, total: rows.reduce((n, r) => n + r.total, 0) }
}

/** A short day label, read as a calendar date (never shifted by the device zone). */
export function shortDay(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day))
  if (!m) return String(day)
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${names[Number(m[2]) - 1]} ${Number(m[3])}`
}

/** The kind totals, in chart order, with zero kinds left out. */
export function kindTotals(kinds = {}) {
  return KINDS.map((k) => ({ ...k, n: Math.max(0, Number(kinds?.[k.key]) || 0) })).filter((k) => k.n > 0)
}

/** Who the attempt came from, in words. */
export function whoLabel(row) {
  if (row?.name) return row.name
  if (row?.signed_out) return 'Someone signed out'
  if (row?.member_id) return 'A member not on the roster'
  return 'Not matched to one member'
}

/** The function a refused call reached, as a person reads it. */
export function siteLabel(site) {
  const s = String(site ?? '')
  if (s === 'ring') return 'Many at once'
  if (s === 'connector') return 'Claude connector'
  return s.replace(/_/g, ' ')
}

/** One plain sentence for a person's row: how many, of which kinds. */
export function personLine(p) {
  const parts = Object.entries(p?.kinds ?? {})
    .filter(([k, n]) => KEY.has(k) && Number(n) > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${n} ${kindLabel(k).toLowerCase()}`)
  return parts.join(', ')
}

/**
 * Brings the watch up to the minute and reads it. The refresh is best effort
 * (a page never fails because the harvest did); the read decides the state:
 * ok, missing (0054 not applied yet), denied (not staff: the page shows the
 * same not-found as any unknown address) or error.
 */
export async function loadSecurityWatch(supabase, { days = 14 } = {}) {
  try { await supabase.rpc('security_watch_refresh') } catch { /* best effort */ }
  const { data, error } = await supabase.rpc('security_watch_summary', { p_days: days })
  if (error) {
    if (isSchemaMissing(error)) return { status: 'missing' }
    if (error.code === '42501') return { status: 'denied' }
    return { status: 'error', message: 'The security watch could not be read. Try again in a minute.' }
  }
  return { status: 'ok', data: data ?? {} }
}
