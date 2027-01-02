import { expect, test } from 'vitest'
import { buildBreakdown, sumBreakdown } from '../src/hoursUtils'
import { myHoursModel } from '../src/myHoursModel'
import { historyByDay, historyTotals, hoursByDay } from '../src/attendanceHistory'
import { buildRows, totalsByCategory, rowsToCsv } from '../src/reporting'
import { currentStatus } from '../src/attendanceState'
import { computePresenceDetail } from '../src/presence'
import { approveSignout } from '../src/signout'

import { event, histories, seasons } from './hours-histories.js'

test('250 synthetic histories vs elapsed time from known pairs, including LA midnight and spring forward', () => {
  for (const { events, reviews, excluded, total, days, season } of histories()) {
    const logged = [{ member_id:'u', type:'outreach', date:'2027-01-09', hours:1.25 }]
    const adjustments = [{ category:'build', created_at:'2027-01-07T04:00:00Z', hours:-0.25 }]
    const mine = myHoursModel({ events, seasons, logged, adjustments, reviews, memberId:'u' })
    const team = buildBreakdown(seasons, events, logged, excluded, adjustments)
    expect(mine.allTime.total).toBeCloseTo(total+1, 9)
    expect(sumBreakdown(team).total).toBeCloseTo(total+1, 9)
    expect(team.off.total).toBeCloseTo(season.off-0.25, 9)
    expect(team.build.total).toBeCloseTo(season.build+1.25, 9)
    expect(hoursByDay(events, excluded)).toEqual(days)
    expect(historyTotals(historyByDay(events, { excluded })).total).toBeCloseTo(total, 9)
    const rows = buildRows({u:'Test'}, events, logged, {u:excluded})
    // Decision 13 excludes adjustments in exports.
    expect(totalsByCategory(rows).total).toBeCloseTo(total+1.25, 9)
    const csv = rowsToCsv(rows.filter(r => !r.review)).split('\r\n').slice(1)
    // Each row is written to four decimals (a third of a second).
    expect(csv.reduce((n, line) => n+Number(line.split('","')[6]), 0)).toBeCloseTo(total+1.25, 2)
  }
})

test('same-millisecond server events keep their microsecond order even on a descending read', () => {
  const entry = { ...event('b','in',0), event_time:'2027-01-09T16:00:00.123100Z' }
  const exit = { ...event('a','out',0), event_time:'2027-01-09T16:00:00.123900Z' }
  for (const pair of [[entry,exit],[exit,entry]]) {
    expect(currentStatus(pair, Date.parse(entry.event_time)+5000).checkedIn).toBe(false)
    expect(computePresenceDetail(pair, Date.parse(entry.event_time)+5000).size).toBe(0)
    expect(historyByDay(pair)[0].sessions[0].outId).toBe('a')
  }
})

test('a request returned on a different phone is not an approval', async () => {
  const client = status => ({ rpc: async () => ({ data: {status} }) })
  await expect(approveSignout(client('approved'),'r')).resolves.toEqual({status:'approved'})
  await expect(approveSignout(client('returned'),'r')).rejects.toMatchObject({code:'P0002'})
})

test('two phones asking together read back the winning request without another write', async () => {
  const { requestSignout } = await import('../src/signout.js')
  let writes = 0
  const client = {
    rpc: async () => { writes++; return {error:{code:'23505'}} },
    from: () => ({
      select(){return this}, eq(){return this}, in(){return this}, order(){return this},
      limit: async () => ({ data:[{id:'first',status:'pending'}] }),
    }),
  }
  expect(await requestSignout(client,{ uid:'u', note:'Tested intake' })).toMatchObject({row:{id:'first'}})
  expect(writes).toBe(1)
})

test('three one-minute visits download as 0.05 hours, not 0.06, in cells that read as hours', () => {
  const t0 = Date.parse('2027-01-09T18:00:00Z'), M = 60000
  const events = [0,1,2].flatMap(i => [event(`i${i}`,'in',t0+i*10*M), event(`o${i}`,'out',t0+(i*10+1)*M)])
  const cells = rowsToCsv(buildRows({u:'Test'}, events, [], {})).split('\r\n').slice(1).map(line => line.split('","')[6])
  expect(cells).toEqual(['0.0167','0.0167','0.0167'])
  expect(Math.round(cells.reduce((n, c) => n+Number(c), 0)*100)/100).toBe(0.05)
})

test('event order takes a Date or a number for the time, and ids in plain order', async () => {
  const { compareEvents, sessionsFromEvents } = await import('../src/hoursUtils.js')
  const at = Date.parse('2027-01-09T16:00:00.500Z')
  // Date.parse(new Date(...)) would drop the half second and put the OUT first.
  const pair = [{ id:'b', type:'out', event_time:new Date(at+400) }, { id:'a', type:'in', event_time:new Date(at) }]
  expect(sessionsFromEvents(pair)[0]).toMatchObject({ open:false, ms:400 })
  expect(sessionsFromEvents([{ id:'a', type:'in', event_time:at }, { id:'b', type:'out', event_time:at+60000 }])[0].ms).toBe(60000)
  const same = '2027-01-09T16:00:00.123456Z'
  expect(compareEvents({ id:'0a', event_time:same }, { id:'a0', event_time:same })).toBeLessThan(0)
  expect(compareEvents({ id:'a0', event_time:same }, { id:'a0', event_time:same })).toBe(0)
})

test('a dropped meeting scan is sent again and keeps its first mark; one that never lands says so', async () => {
  const { meetingCheckin } = await import('../src/signout.js')
  const dropped = { message:'TypeError: Failed to fetch' }
  const marks = { select(){return this}, eq(){return this}, limit: async () => ({ data:[] }) }
  let calls = 0
  const flaky = { rpc: async () => (++calls < 3 ? { error:dropped } : { data:{ status:'present', scanned_at:'t' } }), from: () => marks }
  expect(await meetingCheckin(flaky,'e','u')).toMatchObject({ status:'present' })
  expect(calls).toBe(3)
  const dead = { rpc: async () => ({ error:dropped }), from: () => marks }
  expect(await meetingCheckin(dead,'e','u')).toEqual({ missed:true })
  // Landed on the server, every answer lost: the mark is read back.
  const landed = { rpc: async () => ({ error:dropped }), from: () => ({ ...marks, limit: async () => ({ data:[{ status:'late', scanned_at:'t' }] }) }) }
  expect(await meetingCheckin(landed,'e','u')).toMatchObject({ status:'late' })
  // A refusal (the meeting ended) is not a missed mark.
  expect(await meetingCheckin({ rpc: async () => ({ error:{ code:'22023', message:'The meeting is not on right now' } }) },'e','u')).toBe(null)
}, 20000)
