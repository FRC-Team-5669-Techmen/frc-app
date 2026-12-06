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
    const out = { event_key: q.event, ...fieldQueue(await r.json()), source: 'nexus' }
    // Matches move every few minutes: one read per 15 seconds for every device.
    res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=60')
    res.status(200).send(JSON.stringify(out))
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store')
    res.status(502).send(JSON.stringify({ error: String(e?.message ?? e).slice(0, 200) }))
  }
}
