import { useEffect, useState } from 'react'
import { freshness } from './freshness'
import { visiblePoll } from './visiblePoll'

// Only the clock needs to tick between reads, including on offline pages.
export default function ReadAge({ at, label }) {
  const [, tick] = useState(0)
  useEffect(() => visiblePoll(() => tick(n => n + 1), 30000), [])
  const stamp = typeof at === 'number' ? at : Date.parse(at)
  const iso = Number.isFinite(stamp) ? new Date(stamp).toISOString() : undefined
  return <time data-read={label} dateTime={iso} title={iso}>{label} {iso ? freshness(stamp, Date.now()).text : 'age unknown'}</time>
}
