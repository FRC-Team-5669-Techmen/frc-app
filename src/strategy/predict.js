// Match strategy predictions (ledger 0046). Pure: the page, the tests and any
// later tool call these with the same inputs and get the same answers.
//
// WHERE THE NUMBERS COME FROM. Nothing here re-derives a team's strength: the
// pick board already does that once (src/scouting/board.js rankRows over
// pickRank.js teamValue: The Blue Alliance HUB points split by least squares
// toward the 2026 season, TOWER points exact per robot, adjusted by our
// confirmed scouting). A team's expected points in a match is that row's
// points times its reliability (a robot that breaks down 1 match in 4 is
// worth less on average). An alliance's predicted score is the sum of its
// three robots, which is what an OPR fit means.
//
// WIN CHANCE. The score difference over its spread, through the normal curve
// (the same idea as Statbotics EPA win probability; EPA was right on 72
// percent of matches 2016 to 2022, OPR 70: statbotics.io/blog/epa). The
// spread is measured: the root mean square miss of these predictions over the
// event's played qualification alliances, never smaller than 12 percent of an
// average alliance score; before 8 alliances have played it is 25 percent.
//
// MUST WIN. For each of our upcoming matches: our projected average ranking
// points if we win it and if we lose it, with every other unplayed match at
// its expected value, and where each leaves us in the projected ranking. A
// match is MUST WIN when a win keeps us inside the captain line and a loss
// puts us outside it. That is the question Team 695 used its Match Strategy
// screen to answer after day 1.
//
// BONUS RANKING POINTS. 2026 breakdowns carry only the total ranking points,
// so bonus RP = total minus the win part (3 win, 1 tie, 0 loss). The chance of
// earning one is read from played alliances that scored like ours is
// predicted to: no threshold is typed here, the event's own results say it.

const finite = v => typeof v === 'number' && Number.isFinite(v)
const round1 = v => (finite(v) ? Math.round(v * 10) / 10 : null)
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null)

/** 'qm12' from '2026cabl_qm12' (or 'qm12' as it is). */
export const matchKeyOf = key => String(key ?? '').replace(/^\d{4}[a-z0-9]+_/, '').toLowerCase()
/** Q12, SF1-1, F1-2 for a person. */
export function matchLabel(key) {
  const k = matchKeyOf(key)
  let m = /^qm(\d+)$/.exec(k)
  if (m) return `Q${m[1]}`
  m = /^(ef|qf|sf|f)(\d+)m(\d+)$/.exec(k)
  if (m) return `${m[1].toUpperCase()}${m[2]}-${m[3]}`
  m = /^pm(\d+)$/.exec(k)
  return m ? `P${m[1]}` : k.toUpperCase()
}
export const qualNumber = key => { const m = /^qm(\d+)$/.exec(matchKeyOf(key)); return m ? Number(m[1]) : null }

/** Expected points a robot adds in one match, from a pick board row (board.js rankRows), or null. */
export function expectedPoints(row) {
  if (!row || !finite(row.points)) return null
  const rel = finite(row.reliability) ? row.reliability / 100 : 1
  return round1(row.points * rel)
}

/** Map team -> expected points, from the pick board rows. */
export function ratingMap(rows) {
  return new Map((rows ?? []).map(r => [Number(r.id), expectedPoints(r)]))
}

/**
 * Predicted alliance score. ratings: Map team -> points|null. A team with no
 * number counts as the event average robot and is counted in `unknown`.
 */
export function predictAlliance(teams, ratings) {
  const known = [...ratings.values()].filter(finite)
  const avg = known.length ? mean(known) : 0
  let score = 0, unknown = 0
  const parts = (teams ?? []).map(t => {
    const v = ratings.get(Number(t))
    if (!finite(v)) { unknown++; score += avg; return { team: Number(t), points: null } }
    score += v
    return { team: Number(t), points: v }
  })
  return { score: known.length ? round1(score) : null, unknown, parts }
}

// Abramowitz and Stegun 7.1.26: |error| < 1.5e-7.
function erf(x) {
  const s = Math.sign(x), a = Math.abs(x), t = 1 / (1 + 0.3275911 * a)
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a)
  return s * y
}
/** Chance the alliance ahead by `diff` points wins, for an alliance score spread `sd`. Kept within 2 and 98 percent. */
export function winChance(diff, sd) {
  if (!finite(diff)) return null
  const spread = Math.SQRT2 * (finite(sd) && sd > 0 ? sd : 1)
  const p = 0.5 * (1 + erf(diff / (spread * Math.SQRT2)))
  return Math.min(0.98, Math.max(0.02, p))
}

const playedQual = m => m?.level === 'qm' && finite(m.red?.score) && finite(m.blue?.score)

/** The spread of one alliance score around its prediction, measured on the played qualification matches. */
export function scoreSpread(matches, ratings) {
  const misses = [], scores = []
  for (const m of (matches ?? []).filter(playedQual)) {
    for (const side of [m.red, m.blue]) {
      scores.push(side.score)
      const p = predictAlliance(side.teams, ratings)
      if (!p.unknown) misses.push(side.score - p.score)
    }
  }
  const avg = mean(scores) ?? 0
  if (misses.length < 8) return { sd: Math.max(12, 0.25 * avg), measured: false, n: misses.length }
  const rms = Math.sqrt(mean(misses.map(x => x * x)))
  return { sd: round1(Math.max(rms, 0.12 * avg, 5)), measured: true, n: misses.length }
}

const winRp = (mine, theirs) => (mine > theirs ? 3 : mine === theirs ? 1 : 0)

/** Played alliances with known total RP: [{ score, bonus }], bonus = RP beyond the win part. */
export function bonusSamples(matches) {
  const out = []
  for (const m of (matches ?? []).filter(playedQual)) {
    for (const [a, b] of [[m.red, m.blue], [m.blue, m.red]]) {
      if (finite(a.rp)) out.push({ score: a.score, bonus: Math.max(0, a.rp - winRp(a.score, b.score)) })
    }
  }
  return out
}

/**
 * Bonus RP an alliance predicted to score `score` is likely to earn: the
 * played alliances nearest that score (at least 6, all within 15 percent when
 * there are more). Answers { expected, chance, n } or null without RP data.
 */
export function bonusOutlook(samples, score) {
  if (!samples?.length || !finite(score)) return null
  const band = Math.max(15, 0.15 * score)
  let near = samples.filter(s => Math.abs(s.score - score) <= band)
  if (near.length < 6) near = [...samples].sort((a, b) => Math.abs(a.score - score) - Math.abs(b.score - score)).slice(0, 6)
  return { expected: round1(mean(near.map(s => s.bonus))), chance: near.filter(s => s.bonus >= 1).length / near.length, n: near.length }
}

/** One match predicted: { red, blue, sd, redWins, blueWins }. */
export function predictMatch(match, ratings, spread) {
  const red = predictAlliance(match.red?.teams, ratings), blue = predictAlliance(match.blue?.teams, ratings)
  const sd = spread?.sd ?? 20
  const redWins = finite(red.score) && finite(blue.score) ? winChance(red.score - blue.score, sd) : null
  return { red, blue, sd, redWins, blueWins: redWins == null ? null : 1 - redWins }
}

/** Our matches in schedule order: [{ key, match, color, partners, opponents, played, result }]. */
export function ourMatches(matches, ourTeam) {
  const us = Number(ourTeam)
  const order = m => (m.level === 'qm' ? 0 : 1) * 1e6 + (qualNumber(m.key) ?? 0)
  return (matches ?? []).filter(m => [...(m.red?.teams ?? []), ...(m.blue?.teams ?? [])].map(Number).includes(us))
    .map(m => {
      const color = (m.red?.teams ?? []).map(Number).includes(us) ? 'red' : 'blue'
      const mine = m[color], theirs = m[color === 'red' ? 'blue' : 'red']
      const played = finite(mine?.score) && finite(theirs?.score)
      return { key: matchKeyOf(m.key), match: m, color, partners: mine.teams.map(Number).filter(t => t !== us), alliance: mine.teams.map(Number), opponents: theirs.teams.map(Number),
        played, result: played ? { ours: mine.score, theirs: theirs.score, won: mine.score > theirs.score ? 'W' : mine.score === theirs.score ? 'T' : 'L' } : null }
    })
    .sort((a, b) => order(a.match) - order(b.match))
}

/**
 * The projected qualification ranking: every team current RP plus the
 * expected RP of every unplayed qualification match. force: Map matchKey ->
 * 'red' | 'blue' fixes a winner. Answers [{ team, avgRp }] best first.
 */
export function projectRanking(matches, ratings, spread, samples, force = new Map()) {
  const by = new Map()
  const add = (t, rp) => { const r = by.get(t) ?? { team: t, rp: 0, n: 0 }; r.rp += rp; r.n++; by.set(t, r) }
  for (const m of (matches ?? []).filter(x => x.level === 'qm')) {
    if (playedQual(m)) {
      for (const [a, b] of [[m.red, m.blue], [m.blue, m.red]]) {
        const rp = finite(a.rp) ? a.rp : winRp(a.score, b.score)
        for (const t of a.teams) add(Number(t), rp)
      }
      continue
    }
    const p = predictMatch(m, ratings, spread)
    const f = force.get(matchKeyOf(m.key))
    const redWin = f === 'red' ? 1 : f === 'blue' ? 0 : p.redWins ?? 0.5
    for (const [side, win, pred] of [[m.red, redWin, p.red], [m.blue, 1 - redWin, p.blue]]) {
      const bonus = bonusOutlook(samples, pred.score)?.expected ?? 0
      for (const t of side.teams ?? []) add(Number(t), 3 * win + bonus)
    }
  }
  return [...by.values()].map(r => ({ team: r.team, avgRp: r.n ? r.rp / r.n : 0 }))
    .sort((a, b) => b.avgRp - a.avgRp || a.team - b.team)
}

const rankOf = (table, team) => table.findIndex(r => r.team === team) + 1

/**
 * Everything the match list shows, for each of our matches: prediction, our
 * win chance, bonus RP outlook, rank if we win or lose, and the flag
 * ('must' | 'swing' | 'favored' | 'underdog' | null for a played match).
 */
export function strategyOutlook({ matches, rows, ourTeam, captains = 8 }) {
  const ratings = ratingMap(rows)
  const spread = scoreSpread(matches, ratings)
  const samples = bonusSamples(matches)
  const us = Number(ourTeam)
  const list = ourMatches(matches, us).map(o => {
    const p = predictMatch(o.match, ratings, spread)
    const ours = p[o.color], theirs = p[o.color === 'red' ? 'blue' : 'red']
    const chance = o.color === 'red' ? p.redWins : p.blueWins
    return { ...o, prediction: { ours: ours.score, theirs: theirs.score, unknown: ours.unknown + theirs.unknown, sd: p.sd, parts: { ours: ours.parts, theirs: theirs.parts } },
      chance, bonus: bonusOutlook(samples, ours.score) }
  })
  for (const o of list) {
    if (o.played || o.match.level !== 'qm' || !finite(o.chance)) { o.flag = null; continue }
    const win = projectRanking(matches, ratings, spread, samples, new Map([[o.key, o.color]]))
    const loss = projectRanking(matches, ratings, spread, samples, new Map([[o.key, o.color === 'red' ? 'blue' : 'red']]))
    o.rankIfWin = rankOf(win, us); o.rankIfLoss = rankOf(loss, us)
    o.flag = o.rankIfWin <= captains && o.rankIfLoss > captains ? 'must'
      : o.chance >= 0.35 && o.chance <= 0.65 ? 'swing' : o.chance > 0.65 ? 'favored' : 'underdog'
  }
  const projected = projectRanking(matches, ratings, spread, samples)
  return { list, spread, samples: samples.length, projectedRank: [...ratings.values()].some(finite) ? rankOf(projected, us) || null : null, teams: projected.length, captains }
}

export const FLAG_TEXT = Object.freeze({ must: 'Must win', swing: 'Swing', favored: 'Favored', underdog: 'Underdog' })
export const pct = v => (finite(v) ? `${Math.round(v * 100)}%` : '--')
