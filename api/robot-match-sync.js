/**
 * The automatic robot match import (0056, ledger 0042).
 *
 * Who calls it, and why three ways:
 *   1. pg_cron in the database, every 10 minutes, through pg_net
 *      (public.invoke_robot_match_sync), with the header x-sync-secret. This
 *      is the main path: Vercel Hobby crons run at most once a day, and a
 *      GitHub Actions schedule in a public repo is switched off after 60 days
 *      with no commits (the off-season), so neither can be the heartbeat.
 *   2. A writer's "Check now" on /robot/matches (robot_match_sync_check_now),
 *      the same pg_net request with force set.
 *   3. A daily Vercel cron (vercel.json), with Vercel's own
 *      Authorization: Bearer CRON_SECRET: a backstop if pg_cron or pg_net is
 *      ever off. Optional, and the robot repo can also call it with the
 *      secret on every push to match-data/ (docs/subsystems/robot-matches.md).
 *
 * Every rule lives in api/_lib/robotMatchSync.js and src/robotMatches.js; this
 * file only checks who is calling, builds the service-role client and answers
 * a summary. Nothing here is a second statement of an import rule.
 *
 * SECRETS. Never logged, echoed or returned. Compared as sha256 digests.
 *   ROBOT_MATCH_SYNC_SECRET    required: the same value as
 *                              private.robot_match_sync_config.secret.
 *   CRON_SECRET                already set for the week-ahead post; accepted
 *                              as the Vercel cron's bearer.
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   required.
 *   ROBOT_REPO_TOKEN           optional: a read-only GitHub token, so the
 *                              GitHub calls get 5,000 an hour instead of the
 *                              60 an hour an address gets without one (Vercel
 *                              functions share addresses).
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { runSync, supabaseSyncDb } from './_lib/robotMatchSync.js'
import { displayName } from '../src/names.js'

export const config = { maxDuration: 60 }

const digest = (s) => createHash('sha256').update(String(s), 'utf8').digest()
const same = (a, b) => !!a && !!b && timingSafeEqual(digest(a), digest(b))

/** 'sync' for the database's call, 'cron' for Vercel's, or null. */
export function caller(headers = {}, env = process.env) {
  const h = (k) => headers[k] ?? headers[k.toLowerCase()] ?? ''
  if (env.ROBOT_MATCH_SYNC_SECRET && env.ROBOT_MATCH_SYNC_SECRET.length >= 24 && same(h('x-sync-secret'), env.ROBOT_MATCH_SYNC_SECRET)) return 'sync'
  const auth = h('authorization')
  if (env.CRON_SECRET && auth.startsWith('Bearer ') && same(auth.slice(7), env.CRON_SECRET)) return 'cron'
  return null
}

function scrub(value) {
  let out = typeof value === 'string' ? value : String(value ?? '')
  for (const name of ['ROBOT_MATCH_SYNC_SECRET', 'CRON_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'ROBOT_REPO_TOKEN']) {
    const secret = process.env[name]
    if (secret && secret.length > 3) out = out.split(secret).join(`[${name} redacted]`)
  }
  return out
}

/** fetch with the optional GitHub token on api.github.com calls only. */
export function githubFetch(token, fetchImpl = globalThis.fetch) {
  return (url, init = {}) => fetchImpl(url, token && String(url).startsWith('https://api.github.com/')
    ? { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } } : init)
}

export default async function handler(req, res) {
  const who = caller(req.headers ?? {})
  if (!who) { res.status(401).json({ ok: false, error: 'unauthorized' }); return }
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) { res.status(500).json({ ok: false, error: 'not configured' }); return }
  let body = req.body
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = {} } }
  const force = who === 'sync' && body?.force === true
  try {
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    const out = await runSync({ db: supabaseSyncDb(client, { displayName }), fetchImpl: githubFetch(process.env.ROBOT_REPO_TOKEN), force })
    console.log(`robot-match-sync: ${who} ${out.status}`)
    res.status(200).json({ ok: true, ...out })
  } catch (e) {
    const msg = scrub(e?.message ?? e)
    console.error(`robot-match-sync failed: ${msg}`)
    res.status(500).json({ ok: false, error: msg })
  }
}
