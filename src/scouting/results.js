// A republished schedule can contain the original and a correction. Keep
// one row per match, with the last publication winning in its original slot.
export function uniqueMatches(matches) {
  const rows = new Map()
  for (const m of Array.isArray(matches) ? matches : []) {
    if (typeof m?.key === 'string') rows.set(m.key.toLowerCase(), m)
  }
  return [...rows.values()]
}

export const scored = side => [side?.red?.score, side?.blue?.score].every(n => Number.isFinite(n) && n >= 0)
export const playedQual = m => m.level === 'qm' && scored(m)
