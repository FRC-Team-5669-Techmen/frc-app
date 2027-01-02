import { test, expect } from 'vitest'
import { compactMatches, dataRatings, teamValue, rankingFromMatches } from '../src/scouting/pickRank'
import { parseEvent, parseMatchBreakdown } from '../src/scouting/tbaPages'
import { boardView, draftFrom, feedResults, latestResults } from '../src/scouting/board'
import { scheduleFrom, covered } from '../src/scouting/eventLink'
import { strategyOutlook } from '../src/strategy/predict'
import { freshness, ourSchedule } from '../src/pit/model'

const key = '2027fixture'
function game(n, red, blue, bd) {
  return { key: key + '_qm' + n, alliances: { red: { teams: [5669, 2, 3], score: red, score_breakdown: bd }, blue: { teams: [4, 5, 6], score: blue } } }
}
const results = (games, hour) => feedResults({ fetched_at: '2027-03-20T' + hour + ':00Z', matches: games }, key)
test('one complete result per key across repeat publication, replay and partial scores', () => {
  const matches = [game(1, 88, 90), game(2, 9, -1), game(1, 98, 90), game(2, 9, -1)]
  const list = compactMatches(matches)
  expect.soft(scheduleFrom({ matches }).map(m => m.played)).toEqual([true, false])
  expect.soft(ourSchedule(list).map(o => o.ourScore)).toEqual([98, null])
  expect.soft(rankingFromMatches(list)[0].n).toBe(1)
  expect.soft(boardView({ state: { matches: { matches: list } } }).played).toBe(1)
})
test('an hour-late correction beats an equally complete saved pull, a lagging feed cannot erase scores', () => {
  const saved = results([game(1, 11, 10)], 14)
  const newer = results([game(1, 9, 10)], 15)
  expect.soft(latestResults(newer, saved)).toEqual(newer)
  expect.soft(latestResults(saved, newer)).toEqual(newer)
  expect.soft(latestResults(results([game(1, 11, -1)], 16), saved)).toEqual(saved)
  expect.soft(latestResults({ ...results([], 16), teams: [{ n: 2 }] }, saved).matches).toEqual(saved.matches)
  expect.soft(latestResults(newer, { ...saved, event_key: '2026old' })).toEqual(newer)
})
test('partial breakdown has measured zeros but no invented tower observations or climb attempts', () => {
  const bd = { hubScore: { totalPoints: 30 }, autoTowerRobot1: 'None', endGameTowerRobot1: 'None', autoTowerRobot3: 'None', endGameTowerRobot3: 'Level2' }
  const games = compactMatches([game(1, 70, 20, bd), game(2, 80, 30, { ...bd, autoTowerRobot2: 'None', endGameTowerRobot2: 'Level1' })])
  expect.soft(games[0].red.tower).toEqual([0, null, 20])
  const map = dataRatings([5669, 2, 3, 4, 5, 6], games)
  expect.soft(map.get(5669).tower).toBe(0)
  expect.soft(map.get(2).tower).toBe(10)
  expect.soft(teamValue(map.get(2)).reasons.join(' ')).toContain('climbed 1 of 1')
  expect.soft(map.get(4).matches).toBe(2)
  expect.soft(map.get(4).tower).toBeNull()
})
test('an old observation of a substituted team does not cover the new station', () => {
  const [m] = scheduleFrom({ matches: [game(1, -1, -1)] })
  const records = [2, 2, 8].map(team_number => ({ kind: 'observation', match_key: 'qm1', team_number, payload: {} }))
  expect([...covered(m, records)]).toEqual([2])
})
test('no ratings yet means unknown scores, odds and flag on the drive screen', () => {
  const games = compactMatches([game(1, -1, -1)])
  const o = strategyOutlook({ matches: games, rows: [], ourTeam: 5669 })
  expect(o.list[0]).toMatchObject({ chance: null, flag: null, prediction: { ours: null, theirs: null } })
})
test('a phone behind the source clock cannot label it just now', () => {
  expect(freshness(7200000, 600000).text).toMatch(/clock|unknown/i)
})

test('a blank endgame cell is unknown, an explicit None is zero', () => {
  const row = (k, a, b) => '<tr><td class="red">' + a + '</td><td>' + k + '</td><td class="blue">' + b + '</td></tr>'
  const result = parseMatchBreakdown(row('Total Score', 50, 50) + row('Robot 1 Endgame', '', 'None'))
  expect(result.red.endGameTowerRobot1).toBeNull()
  expect(result.blue.endGameTowerRobot1).toBe('None')
})
test('an unmeasured team has no modeled odds of being available', () => {
  const view = boardView({ state: {
    selection: { alliances: 2, seeds: [2, 5669, 3, 4], rounds: 2 },
    matches: { teams: [2, 5669, 3, 4].map(n => ({ n })), matches: [] },
  } })
  expect(view.odds?.get(3) ?? null).toBeNull()
})
test('a declined team can still move up to captain under the event rule', () => {
  const { draft } = draftFrom({ seeds: [1, 2, 3, 4, 5], rounds: 2, alliances: 3, log: [
    { type: 'decline', team: 4 }, { type: 'pick', team: 3 },
  ] })
  expect(draft.alliances).toEqual([[1, 3], [2], [4]])
})
test('a replay listed twice on the source page uses the last score', () => {
  const row = score => `<tr class="visible-lg"><td><a href="/match/2027fixture_qm1">Q1</a></td>
    <td class="red"><a href="/team/5669/2027">5669</a></td><td class="blue"><a href="/team/1/2027">1</a></td>
    <td class="redScore"><span>${score}</span></td><td class="blueScore"><span>60</span></td></tr>`
  expect(parseEvent(row(55) + row(65), key).matches.map(m => m.red.score)).toEqual([65])
})
