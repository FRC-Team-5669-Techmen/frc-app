// Independent oracle. Start with pairs and sum elapsed time before scrambling
// the ledger. SQL standing omits volunteer hours. No app helpers are imported.
const H = 3600000
export const seasons = [
  { id: 'off', start_date: '2026-09-01', end_date: '2027-01-06' },
  { id: 'build', start_date: '2027-01-07', end_date: null },
]
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles' })
const iso = ms => new Date(ms).toISOString()
export const event = (id, type, time) => ({ user_id: 'u', id, type, event_time: iso(time), category: 'build' })

export function* histories() {
  let seed = 20270109
  const draw = n => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2**32) * n)
  for (let run = 0; run < 250; run++) {
    const events = [], reviews = [], excluded = new Set()
    const days = {}, season = { off: 0, build: 0 }
    let total = 0, frc = 0
    for (let i = 0; i < 16; i++) {
      const start = i === 15 ? Date.parse('2027-03-14T01:30-08:00')
        : i === 0 ? Date.parse('2027-01-06T23:30-08:00')
        : Date.parse('2027-01-09T08:00-08:00') + (i-1)*72*H + draw(18*H)
      const duration = i === 15 ? H : i === 0 ? 2*H : 600000 + draw(15*H)
      const pause = draw(240000)
      const entry = event('i'+i, 'in', start)
      entry.category = ['build','competition','outreach','volunteer'][draw(4)]
      entry.pauses = [{ start: iso(start+60000), end: iso(start+60000+pause) }]
      const exit = event('o'+i, 'out', start+duration)
      events.push(entry, exit)
      if (i > 0 && i < 15 && !draw(4)) {
        excluded.add(exit.id)
        reviews.push({ checkin_id: entry.id, checkout_id: exit.id, status: draw(2) ? 'voided' : 'pending' })
        continue
      }
      const key = day.format(start)
      const h = (Math.min(duration, 12*H) - pause)/H
      days[key] = (days[key] || 0) + h
      season[key < '2027-01-07' ? 'off' : 'build'] += h
      total += h
      if (entry.category !== 'volunteer') frc += h
    }
    events.reverse()
    yield { events, reviews, excluded, total, days, season, frc }
  }
}
