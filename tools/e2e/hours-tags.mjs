// Fixture-only browser drill. Run with node tools/e2e/hours-tags.mjs.
import assert from 'node:assert/strict'
import { startFixtureServer, launchBrowser, waitForFixture } from './lib.mjs'
import { IDS } from '../../src/dev/fixture/personas.js'

const server = await startFixtureServer()
const browser = await launchBrowser()
const context = await browser.newContext({timezoneId:'America/Los_Angeles'})
context.setDefaultTimeout(15000)
const clock = time => context.clock.setFixedTime(new Date('2027-01-09T'+time+':00-08:00'))
const tap = async (path, persona='student') => {
  const p = await context.newPage()
  await p.goto(server.origin+path+(path.includes('?')?'&':'?')+'__fx=persona:'+persona+',mig:all')
  await waitForFixture(p)
  return p
}
const confirm = p => p.getByText('Confirm check-in',{exact:true}).click()
const ledger = (p,id=IDS.student) => p.evaluate(id=>window.__fx.rows('attendance_events').filter(e=>e.user_id===id),id)
async function reset() {
  const p = await tap('/_fixture')
  await p.evaluate(() => {
    const fx = window.__fx
    fx.reset()
    for (const t of ['attendance_events','signout_requests','logged_hours','hour_adjustments','session_reviews','events','meeting_checkins','event_checkin_venues']) fx.db[t]=[]
    for (const key of Object.keys(localStorage)) if (!key.startsWith('__fx')) localStorage.removeItem(key)
    fx.save()
  })
  return p
}
try {
  await clock('08:05')
  let p = await reset()
  await p.evaluate(() => {
    for (const time of ['08','10']) window.__fx.insert('events',{
      title:'Meeting '+time,kind:'meeting',starts_at:'2027-01-09T'+time+':00:00-08:00',ends_at:'2027-01-09T'+time+':50:00-08:00'
    })
  })
  await p.close()
  p = await tap('/checkin')
  await p.waitForSelector('.checkin-idle')
  // The meeting lookup drops once. Its eventual write succeeds, but that
  // answer drops too. A read must recover the original server mark.
  await p.evaluate(()=>{
    const client=window.__fx.supabase, from=client.from, rpc=client.rpc
    window.meetingReads=0
    window.meetingWrites=0
    client.from=table=>{
      const q=from(table)
      if(table==='events' && ++window.meetingReads===1)
        q.then=(ok,bad)=>Promise.resolve({data:null,error:{message:'Failed to fetch'}}).then(ok,bad)
      return q
    }
    client.rpc=async (...args)=>{
      const result=await rpc(...args)
      if(args[0]!=='meeting_checkin') return result
      window.meetingWrites++
      return {data:null,error:{message:'Failed to fetch'}}
    }
  })
  await confirm(p)
  await p.locator('.checkin-meeting',{hasText:'PRESENT'}).waitFor({timeout:6500})
  assert.deepEqual(await p.evaluate(()=>[window.meetingReads,window.meetingWrites]),[2,1])
  assert.match(await p.textContent('.checkin-meeting'),/PRESENT/)
  await p.close()
  p = await tap('/checkin')
  await p.waitForSelector('.checkin-duplicate')
  assert.equal((await ledger(p)).length,1)
  await p.close()
  await clock('10:25')
  p = await tap('/checkin')
  await p.waitForSelector('.checkin-secondary')
  assert.match(await p.textContent('.checkin-status'),/LATE/)
  assert.deepEqual(await p.evaluate(()=>window.__fx.rows('meeting_checkins').map(r=>r.status)),['present','late'])
  assert.equal((await ledger(p)).length,1)
  console.log('PASS two meetings, one fresh duplicate tag, one continuous IN')
  await p.click('.checkin-secondary')
  await p.fill('.so-note','Wired the robot')
  await p.check('.so-check input')
  await p.click('.so-submit')
  await p.waitForSelector('.checkin-pending')
  await p.close()
  await clock('11:05')
  p = await tap('/signouts','mentor')
  await p.click('.sop-row .sop-name')
  await p.waitForSelector('[data-decision="approved"]')
  const rows = await ledger(p)
  assert.equal(rows.length,2)
  assert.equal(Date.parse(rows[1].event_time)-Date.parse(rows[0].event_time),3*3600000)
  await p.close()
  p = await tap('/my-hours')
  assert.equal(await p.locator('.mh-stat-value').first().textContent(),'3h')
  console.log('PASS late approval after 40 minutes, My Hours 3h')
  await p.close()
  p = await reset()
  const event = await p.evaluate(()=>{
    const id = window.__fx.insert('events',{title:'Fictional venue',kind:'competition',starts_at:'2027-01-09T16:00Z',ends_at:'2027-01-10T03:00Z'}).id
    window.__fx.insert('event_checkin_venues',{event_id:id,enabled:true,latitude:33,longitude:-117})
    return id
  })
  await p.close()
  p = await tap('/checkin?event='+event)
  await confirm(p)
  await p.waitForSelector('.checkin-status[role=alert]')
  assert.deepEqual((await ledger(p)).map(e=>[e.category,e.location]),[['competition','event:'+event]])
  console.log('PASS targeted competition venue')
  await p.close()
  await (await reset()).close()
  p = await tap('/checkin','pending')
  await p.waitForSelector('.gate-title')
  assert.equal((await ledger(p,IDS.pending)).length,0)
  await p.evaluate(id=>window.__fx.patch('profiles',{id},{approved:true}),IDS.pending)
  await clock('11:45')
  await p.reload()
  await confirm(p)
  await p.waitForSelector('.checkin-status[role=alert]')
  assert.equal((await ledger(p,IDS.pending)).length,1)
  console.log('PASS late membership approval, no backdated scan')
  await p.close()
  await (await reset()).close()
  p = await tap('/checkin-volunteer')
  await confirm(p)
  await p.waitForSelector('.checkin-status[role=alert]')
  await p.close()
  await clock('12:45')
  p = await tap('/checkin-volunteer')
  await p.fill('.so-note','Mentored FLL')
  await p.check('.so-check input')
  await p.evaluate(()=>{
    const client=window.__fx.supabase, from=client.from
    // Fixture mode uses the direct table fallback for attendance_record.
    client.from = table => {
      const q=from(table)
      if (table==='attendance_events') {
        const insert=q.insert.bind(q)
        q.insert=async row=>{
          const answer=await insert(row)
          if (answer.error) throw Error(answer.error.message)
          throw new TypeError('Load failed')
        }
      }
      return q
    }
  })
  await p.click('.so-submit')
  await p.waitForSelector('.checkin-fault')
  assert.match(await p.textContent('.checkin-fault'),/No signal/)
  await p.getByText('Try again',{exact:true}).click()
  await p.waitForSelector('.checkin-duplicate')
  assert.deepEqual((await ledger(p)).map(e=>e.type),['in','out'])
  console.log('PASS lost FLL OUT reply, no double write')
} catch(e) {
  const last=context.pages().at(-1)
  if (last) console.log(last.url(),(await last.locator('body').innerText()).slice(0,300))
  throw e
} finally {
  await browser.close()
  await server.stop()
}
