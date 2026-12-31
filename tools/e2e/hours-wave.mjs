// Real fixture engines over one fictional database. No auth or network services.
import assert from 'node:assert/strict'
import { startFixtureServer, launchBrowser, waitForFixture } from './lib.mjs'
import { IDS } from '../../src/dev/fixture/personas.js'

const server = await startFixtureServer()
const browser = await launchBrowser()
const page = await browser.newPage({timezoneId:'America/Los_Angeles'})
page.setDefaultTimeout(15000)
await page.clock.setFixedTime(new Date('2027-01-09T19:00:00Z'))
try {
  await page.goto(server.origin+'/_fixture?__fx=persona:mentor,mig:all,reset')
  await waitForFixture(page)
  const result = await page.evaluate(async () => {
    const {createEngine} = await import('/src/dev/fixture/engine.js')
    const {SCHEMA} = await import('/src/dev/fixture/schema.js')
    const {PLUGINS} = await import('/src/dev/fixture/plugins.js')
    const {recordAttendance} = await import('/src/attendanceRecord.js')
    const {requestSignout,approveSignout} = await import('/src/signout.js')
    const {currentStatus,nextNfcAction} = await import('/src/attendanceState.js')
    const {retryRead} = await import('/src/readRetry.js')
    const {computePresenceDetail} = await import('/src/presence.js')
    const {buildBreakdown} = await import('/src/hoursUtils.js')
    const {db} = window.__fx
    db.attendance_events = []
    db.signout_requests = []
    const store = {db}
    const base = Date.parse('2027-01-09T16:00Z')
    const group = Array.from({length:60},(_,i) => {
      const id = crypto.randomUUID(), role = i<10?'parent':'student'
      const user = {id, email:'member'+i+'@example.invalid'}
      const persona = {...user,roles:[role],isParent:i<10,isStaff:false}
      db.profiles.push({id,full_name:'Wave '+i,approved:true,status:'active'})
      db.member_roles.push({member_id:id,role})
      const start = base+i*9000
      const engine = createEngine({schema:SCHEMA,plugins:PLUGINS,store,
        context:()=>({user,persona,migrations:'all'}),now:()=>new Date(start),latency:()=>150+i%5*100})
      return {id,engine,start}
    })
    let drops=0,lost=0
    await Promise.all(group.map(async ({id,engine,start},i) => {
      const read = () => engine.from('attendance_events').select('*').eq('user_id',id)
      let cut = i%6===0
      const before = await retryRead(() => {
        if (cut) { cut=false; drops++; throw new TypeError('Failed to fetch') }
        return read()
      })
      if (nextNfcAction(before.data,start).action!=='check_in') throw Error('Expected check-in')
      const answer = await recordAttendance(engine,{user_id:id,type:'in',method:'nfc',category:'build',location:'shop'})
      if (i%4===0) lost++ // discard this reply, recover from the next read
      else if (answer.error) throw Error(answer.error.message)
      const after = (await read()).data
      if (after.length!==1 || nextNfcAction(after,start+1000).action!=='duplicate' || !currentStatus(after,start+1000).checkedIn) throw Error('Bad tap '+i)
    }))
    const present = computePresenceDetail(db.attendance_events,base+600000).size
    const mentor = window.__fx.supabase
    await Promise.all(group.map(async ({engine,id}) => {
      const {row} = await requestSignout(engine,{uid:id,note:'Built wheels',cleanup:true,location:'shop'})
      await approveSignout(mentor,row.id)
    }))
    const correct = group.filter(({id,start}) => {
      const rows = db.attendance_events.filter(e=>e.user_id===id)
      const h = buildBreakdown([],rows,[]).other?.total
      return rows.length===2 && !currentStatus(rows).checkedIn && Math.abs(h-(Date.now()-start)/3600000)<1e-8
    }).length
    window.__fx.save()
    return {present,correct,drops,lost,left:computePresenceDetail(db.attendance_events).size}
  })
  console.log('Fixture arrivals over 531 seconds',result)
  assert.deepEqual(result,{present:60,correct:60,drops:10,lost:15,left:0})
  // Another phone scans while a staff member has the button armed.
  await page.goto(server.origin+'/display')
  await page.locator('.pb-name-btn').filter({hasText:'Sam'}).first().click()
  await page.click('.qp-btn')
  await page.evaluate(id=>window.__fx.insert('attendance_events',{
    user_id:id,type:'in',category:'build',method:'nfc',location:'shop',event_time:'2027-01-09T18:50:00Z'
  }), IDS.student)
  await page.click('.qp-btn')
  await page.waitForSelector('.qp-btn:not([disabled]):not(.qp-armed)')
  const count = await page.evaluate(id=>window.__fx.rows('attendance_events').filter(e=>e.user_id===id).length,IDS.student)
  assert.equal(count,1,'A stale pulse must not replace the original IN')
  console.log('PASS stale pulse')
} finally {
  await browser.close()
  await server.stop()
}
