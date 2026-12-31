import { expect, test } from 'vitest'
import { buildBreakdown, sumBreakdown } from '../src/hoursUtils'
import { myHoursModel } from '../src/myHoursModel'
import { historyByDay, historyTotals, hoursByDay } from '../src/attendanceHistory'
import { buildRows, totalsByCategory, rowsToCsv } from '../src/reporting'
import { currentStatus } from '../src/attendanceState'
import { computePresenceDetail } from '../src/presence'
import { approveSignout } from '../src/signout'

const H = 3600000
const seasons = [
  { id: 'off', start_date: '2026-09-01', end_date: '2027-01-06' },
  { id: 'build', start_date: '2027-01-07', end_date: null },
]
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles' })
const iso = ms => new Date(ms).toISOString()
const event = (id, type, time) => ({ user_id: 'u', id, type, event_time: iso(time), category: 'build' })

test('250 synthetic histories vs elapsed time from known pairs, including LA midnight and spring forward', () => {
  let seed = 20270109
  const draw = n => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2**32) * n)
  for (let run = 0; run < 250; run++) {
    const events = [], reviews = [], excluded = new Set()
    const days = {}, season = { off: 0, build: 0 }
    let total = 0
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
        reviews.push({ checkout_id: exit.id, status: draw(2) ? 'voided' : 'pending' })
        continue
      }
      const key = day.format(start)
      const h = (Math.min(duration, 12*H) - pause)/H
      days[key] = (days[key] || 0) + h
      season[key < '2027-01-07' ? 'off' : 'build'] += h
      total += h
    }
    events.reverse()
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
    expect(csv.reduce((n, line) => n+Number(line.split('","')[6]), 0)).toBeCloseTo(total+1.25, 7)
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
