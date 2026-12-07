/**
 * The field's live queue from Nexus (frc.nexus), for scouting's "Now" panel.
 *
 * Why this exists (research, 2026-12-06): The Blue Alliance only knows a match
 * happened once its score posts, a few minutes after it ends, so a current
 * match read from scores runs one match behind the field. Nexus is the queuing
 * system event volunteers drive ("Queuing soon", "Now queuing", "On deck",
 * "On field"), and the strongest team tools (Maneuver, Octoshift) read it.
 * When the event uses Nexus, this tells scouting which match is on the field
 * right now; otherwise it answers nothing and the app keeps reading scores.
 *
 *   GET /api/nexus?event=2026cabl
 *       -> { event_key, on_field, now_queuing, as_of, source: 'nexus' }
 *          on_field / now_queuing: qualification match numbers, or null.
 *          Also (ledger 0045, the pit display): matches [{ label, status, red,
 *          blue, times }] with Nexus's estimated and scheduled times (ms),
 *          announcements [{ id, text, at }] and parts_requests [{ id, text,
 *          team, at }], so a pit screen shows a queue countdown and how far
 *          behind the field runs. Unknown or missing fields are left out.
 *   503 { error, status: 'not_configured' } while NEXUS_API_KEY is not set.
 *
 * Read-only, public event data. The key stays on the server (Vercel env
 * NEXUS_API_KEY; the same key the scouting-import function uses for pit maps).
 * Nexus asks every project that shows its data to link back to frc.nexus;
 * ShiftNow.jsx does.
 */
const BASE = 'https://frc.nexus/api/v1/event/'

/** "Qualification 24" -> 24; anything that is not a qualification match -> null. */
export function qualNumber(label) {
  const m = /^\s*(?:qualification|quals?|qm|q)\s*(\d{1,3})\s*$/i.exec(String(label ?? ''))
  return m ? Number(m[1]) : null
}

/** Nexus's event status -> { on_field, now_queuing, as_of } (qualification matches only). */
export function fieldQueue(status) {
  const matches = Array.isArray(status?.matches) ? status.matches : []
  const onField = matches.filter(m => /on field/i.test(String(m?.status ?? ''))).map(m => qualNumber(m?.label)).filter(n => n !== null)
  return {
    on_field: onField.length ? Math.max(...onField) : null,
    now_queuing: qualNumber(status?.nowQueuing),
    as_of: Number.isFinite(status?.dataAsOfTime) ? new Date(status.dataAsOfTime).toISOString() : null,
  }
}

const num = v => (Number.isFinite(v) ? v : null)
const str = (v, max = 400) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const TIME_FIELDS = ['scheduledStartTime', 'estimatedQueueTime', 'estimatedOnDeckTime', 'estimatedOnFieldTime', 'estimatedStartTime', 'actualQueueTime']

/**
 * The rest of Nexus's event status a pit display reads (ledger 0045): every
 * match with its status, teams and times, the event's announcements and its
 * parts requests. Bounded and plain: strings are trimmed and capped, times are
 * numbers or absent, and nothing Nexus sends is passed through unread.
 */
export function statusDetail(status) {
  const matches = (Array.isArray(status?.matches) ? status.matches : []).slice(0, 400).map(m => {
    const times = {}
    for (const k of TIME_FIELDS) { const v = num(m?.times?.[k]); if (v !== null) times[k] = v }
    return { label: str(m?.label, 40), status: str(m?.status, 40), red: (Array.isArray(m?.redTeams) ? m.redTeams : []).map(String).slice(0, 4), blue: (Array.isArray(m?.blueTeams) ? m.blueTeams : []).map(String).slice(0, 4), times }
  }).filter(m => m.label)
  const announcements = (Array.isArray(status?.announcements) ? status.announcements : []).slice(0, 20)
    .map(a => ({ id: String(a?.id ?? ''), text: str(a?.announcement ?? a?.text ?? a?.message), at: num(a?.postedTime) })).filter(a => a.text)
  const parts_requests = (Array.isArray(status?.partsRequests) ? status.partsRequests : []).slice(0, 20)
    .map(p => ({ id: String(p?.id ?? ''), text: str(p?.parts ?? p?.text), team: str(String(p?.requestedByTeam ?? p?.team ?? ''), 8), at: num(p?.postedTime) })).filter(p => p.text)
  return { matches, announcements, parts_requests }
}

export default async function handler(req, res, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const q = req.query ?? {}
  res.setHeader('Content-Type', 'application/json')
  // One name only, so the CDN keeps one shared answer per event.
  if (Object.keys(q).some(k => k !== 'event') || typeof q.event !== 'string' || !/^20\d{2}[a-z0-9]{1,16}$/.test(q.event)) {
    res.status(400).send(JSON.stringify({ error: 'Ask for ?event=<key>, such as 2026cabl.' }))
    return
  }
  if (!env.NEXUS_API_KEY) {
    res.setHeader('Cache-Control', 'public, s-maxage=300')
    res.status(503).send(JSON.stringify({ error: 'Nexus is not configured.', status: 'not_configured' }))
    return
  }
  try {
    const r = await fetchImpl(`${BASE}${q.event}`, { headers: { 'Nexus-Api-Key': env.NEXUS_API_KEY } })
    if (r.status === 404) { res.setHeader('Cache-Control', 'public, s-maxage=300'); res.status(404).send(JSON.stringify({ error: `Nexus has no event ${q.event}.` })); return }
    if (!r.ok) throw new Error(`Nexus answered ${r.status}.`)
    const body = await r.json()
    const out = { event_key: q.event, ...fieldQueue(body), ...statusDetail(body), source: 'nexus' }
    // Matches move every few minutes: one read per 15 seconds for every device.
    res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=60')
    res.status(200).send(JSON.stringify(out))
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store')
    res.status(502).send(JSON.stringify({ error: String(e?.message ?? e).slice(0, 200) }))
  }
}
