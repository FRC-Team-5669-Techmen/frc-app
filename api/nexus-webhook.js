/**
 * Nexus pushes the field queue here, so scouts' shift pings follow the field
 * with nobody's browser open (ledger 0037, migration 0053).
 *
 * Nexus (frc.nexus) is the queuing system event volunteers drive. Its API can
 * push the live event status to a registered URL "when a match status is
 * updated" (https://frc.nexus/api/v1/docs, Live event status push), with a
 * Nexus-Token header to prove it came from Nexus. This route takes that push,
 * reads the qualification match on the field (fieldQueue, the same reader as
 * GET /api/nexus) and moves every scouting event linked to that Blue Alliance
 * key forward (public.scouting_field_push, service role only). pg_cron runs
 * the pings from there (public.scouting_shift_pings_run, every minute).
 *
 *   POST /api/nexus-webhook   body: Nexus's live event status JSON
 *        header Nexus-Token: <NEXUS_WEBHOOK_TOKEN>
 *   -> 200 { ok, event_key, on_field, moved }
 *
 * Without it, the Now panel of any scout with the page open reports the
 * field match itself (public.scouting_field_seen); this route is what keeps
 * pings going when every phone is in a pocket.
 *
 * SETUP (by hand, once): Vercel env NEXUS_WEBHOOK_TOKEN (the token Nexus shows
 * when the webhook is registered), SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
 * (already set for /api/discord-week-ahead); register
 * https://frc-app-liard.vercel.app/api/nexus-webhook as the event webhook at
 * frc.nexus/api. Nexus disables a webhook that keeps failing, so every
 * authenticated push answers 200, and a database problem is reported in the
 * body, not the status.
 */
import { timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { fieldQueue } from './nexus.js'

const KEY = /^20\d{2}[a-z0-9]{1,16}$/

function sameToken(a, b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''))
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y)
}

/** What a push asks for: { key, match } or null when there is nothing to move. */
export function pushTarget(body) {
  const key = String(body?.eventKey ?? '').toLowerCase()
  if (!KEY.test(key)) return null
  const { on_field } = fieldQueue(body)
  return Number.isInteger(on_field) && on_field >= 1 && on_field <= 999 ? { key, match: on_field } : null
}

export default async function handler(req, res, { env = process.env, makeClient = createClient } = {}) {
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') { res.status(405).send(JSON.stringify({ error: 'POST only.' })); return }
  if (!env.NEXUS_WEBHOOK_TOKEN) { res.status(503).send(JSON.stringify({ error: 'The Nexus webhook is not configured.', status: 'not_configured' })); return }
  const token = req.headers?.['nexus-token'] ?? req.headers?.['Nexus-Token']
  if (!sameToken(token, env.NEXUS_WEBHOOK_TOKEN)) { res.status(401).send(JSON.stringify({ error: 'Not from Nexus.' })); return }
  let body = req.body
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = null } }
  const target = pushTarget(body)
  if (!target) { res.status(200).send(JSON.stringify({ ok: true, moved: 0, note: 'No qualification match on the field.' })); return }
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) { res.status(200).send(JSON.stringify({ ok: false, moved: 0, error: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set.' })); return }
  try {
    const db = makeClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const { data, error } = await db.rpc('scouting_field_push', { p_key: target.key, p_match: target.match, p_via: 'nexus' })
    if (error) throw new Error(error.message || 'The database refused the push.')
    res.status(200).send(JSON.stringify({ ok: true, event_key: target.key, on_field: target.match, moved: Number(data) || 0 }))
  } catch (e) {
    res.status(200).send(JSON.stringify({ ok: false, event_key: target.key, on_field: target.match, moved: 0, error: String(e?.message ?? e).slice(0, 200) }))
  }
}
