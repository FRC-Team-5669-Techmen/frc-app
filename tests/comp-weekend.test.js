import { test, expect } from 'vitest'
import { compactMatches, dataRatings, teamValue, rankingFromMatches } from '../src/scouting/pickRank'
import { boardView, feedResults, latestResults } from '../src/scouting/board'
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
