// Sending a match plan (ledger 0046). A plan is edited on the device first:
// every change is a draft in the scouting store (IndexedDB, per member and
// event, the same place the match brief keeps its draft), so a coach with no
// signal in the stands loses nothing. The draft remembers the server version
// it was edited from; sending names that version, and the server refuses a
// stale one (PT409) instead of overwriting another person's plan.
import { writeVia } from '../writeVia.js'
import { isSchemaMissing } from '../schemaMissing.js'
import { cleanPlan, samePlan } from './plan.js'

export const draftKey = matchKey => `strategy:${matchKey}`

/** A draft: { plan, base, at }. base is the server version this plan was edited from. */
export const makeDraft = (plan, base, at = new Date().toISOString()) => ({ plan: cleanPlan(plan), base: Number(base) || 0, at })

/** Does this draft still need sending? Not when the server already holds the same plan. */
export function draftPending(draft, server) {
  if (!draft) return false
  if (!server) return true
  return !samePlan(draft.plan, server.plan)
}

/**
 * Send one draft. Answers { status, row?, error? }:
 *   saved     the server took it (row is the new server copy)
 *   conflict  someone else saved first (PT409): keep the draft, show both
 *   offline   no connection: keep the draft, try again later
 *   missing   0060 is not applied yet: keep the draft on the device
 *   refused   this account may not edit this plan, or the plan is malformed
 */
export async function sendDraft({ client, eventId, matchKey, draft, online = () => globalThis.navigator?.onLine !== false }) {
  if (!online()) return { status: 'offline' }
  let r
  try {
    r = await writeVia(client, 'match_strategy_save', { p_event: eventId, p_match: matchKey, p_plan: cleanPlan(draft.plan), p_expected: draft.base })
  } catch (e) {
    return { status: 'offline', error: e }
  }
  if (r.error) {
    const code = r.error.code
    if (code === 'PT409' || code === '40001' || r.error.status === 409) return { status: 'conflict', error: r.error }
    if (isSchemaMissing(r.error)) return { status: 'missing', error: r.error }
    if (code === '42501' || code === '22023' || code === 'PGRST301') return { status: 'refused', error: r.error }
    return { status: 'offline', error: r.error }
  }
  if (r.via !== 'function') return { status: 'missing' }
  return { status: 'saved', row: r.data }
}

const readLocal = k => { try { return JSON.parse(localStorage.getItem(k) || 'null') } catch { return null } }
const writeLocal = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private window */ } }
/** The last server copy of an event's plans, kept for a device with no signal. */
export const cachedStrategy = eventId => readLocal(`techmen:strategy:${eventId}`)
export const cacheStrategy = (eventId, value) => writeLocal(`techmen:strategy:${eventId}`, value)

// Which matches of an event have a draft not yet on the server, so the list
// page (and coming back online) can send them without opening each match.
const pendingName = eventId => `techmen:strategy-pending:${eventId}`
export const pendingMatches = eventId => { const v = readLocal(pendingName(eventId)); return Array.isArray(v) ? v.filter(k => typeof k === 'string') : [] }
export function markPending(eventId, matchKey, on) {
  const now = new Set(pendingMatches(eventId))
  if (on) now.add(matchKey); else now.delete(matchKey)
  writeLocal(pendingName(eventId), [...now])
}

/**
 * Send every waiting draft of an event. Answers { sent: [rows], conflicts:
 * [matchKey], status } where status is the last non-saved status, or 'saved'.
 */
export async function flushDrafts({ store, client, memberId, eventId, online }) {
  const out = { sent: [], conflicts: [], status: 'saved' }
  for (const matchKey of pendingMatches(eventId)) {
    const draft = await store.getDraft(memberId, eventId, draftKey(matchKey))
    if (!draft) { markPending(eventId, matchKey, false); continue }
    const r = await sendDraft({ client, eventId, matchKey, draft, online })
    if (r.status === 'saved') {
      out.sent.push(r.row)
      await store.saveDraft(memberId, eventId, draftKey(matchKey), makeDraft(draft.plan, r.row?.version, draft.at))
      markPending(eventId, matchKey, false)
    } else {
      if (r.status === 'conflict') out.conflicts.push(matchKey)
      if (r.status === 'refused') markPending(eventId, matchKey, false)
      out.status = r.status
      if (r.status === 'offline' || r.status === 'missing') break
    }
  }
  return out
}
