const MIN = 60000
const finite = Number.isFinite

/**
 * How old a piece of data is, in words a person reads from across the pit,
 * and how worried to be: 'live' (under liveMs), 'stale' (under staleMs) or
 * 'old'. A time that does not parse is 'none' ("No data yet").
 */
export function freshness(at, now, { liveMs = 2 * MIN, staleMs = 15 * MIN } = {}) {
  const t = typeof at === 'number' ? at : Date.parse(at ?? '')
  if (!finite(t)) return { level: 'none', ageMs: null, text: 'No data yet' }
  if (t > now + MIN) return { level: 'none', ageMs: null, text: 'Age unknown (check clock)' }
  const age = Math.max(0, now - t)
  const s = Math.round(age / 1000), m = Math.round(age / MIN), h = Math.round(age / (60 * MIN))
  const text = s < 45 ? 'just now' : m < 60 ? `${m} min ago` : h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`
  return { level: age <= liveMs ? 'live' : age <= staleMs ? 'stale' : 'old', ageMs: age, text }
}
