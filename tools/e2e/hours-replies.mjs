// Lost replies must never read as a refusal or invite another OUT.
import assert from 'node:assert/strict'
import { startFixtureServer, launchBrowser, waitForFixture } from './lib.mjs'
import { IDS } from '../../src/dev/fixture/personas.js'

const server = await startFixtureServer()
const browser = await launchBrowser()
const page = await browser.newPage({ timezoneId:'America/Los_Angeles' })
page.setDefaultTimeout(10000)
await page.clock.setFixedTime(new Date('2027-01-09T19:00Z'))
async function open(path,as='student') {
  await page.goto(server.origin+path+'?__fx=persona:'+as+',mig:all')
  await waitForFixture(page)
}
const failed=[]
function check(label,ok,detail) {
  console.log(ok?'PASS':'FAIL', label, detail)
  if (!ok) failed.push(label)
}
async function loseReply(name) {
  await page.evaluate(name=>{
    const client=window.__fx.supabase, rpc=client.rpc
    client.rpc=async (...args)=>{
      const result=await rpc(...args)
      if (args[0]===name && !result.error) return {data:null,error:{message:'Failed to fetch'}}
      return result
    }
  },name)
}
async function dropTable(table) {
  await page.route('**/src/dev/fixture/client.js*',async route=>{
    const response=await route.fetch()
    await route.fulfill({response,body:await response.text()+`
      const original = supabase.from
      supabase.from = name => {
        const q = original(name)
        if(name === ${JSON.stringify(table)}) q.then = (ok,bad) => Promise.resolve({error:{message:'Failed to fetch'},data:null}).then(ok,bad)
        return q
      }`})
  })
}
try {
  await open('/_fixture')
  await page.evaluate(id=>{
    const fx=window.__fx
    fx.reset()
    fx.db.attendance_events=[]
    fx.db.signout_requests=[]
    fx.insert('attendance_events',{user_id:id,type:'in',category:'build',location:'shop',method:'nfc',event_time:'2027-01-09T16:00:00Z'})
  }, IDS.student)
  await dropTable('signout_requests')
  await open('/dashboard')
  await page.click('[data-tour=checkout]')
  await page.waitForSelector('.mb-you-error, .mb-status-out')
  const blocked=await page.textContent('.mb-you')
  check('failed request read cannot enable legacy OUT',/Could not check/.test(blocked),await page.textContent('.mb-status'))
  await page.unrouteAll()
  await page.route('**/*', route=>route.continue())
  await page.evaluate(()=>{
    const fx=window.__fx
    fx.db.attendance_events.splice(1)
    fx.save()
  })
  await open('/dashboard')
  await page.click('[data-tour=checkout]')
  await page.fill('.so-note','Wired motors')
  await page.check('.so-check input')
  await loseReply('request_signout')
  await page.click('.so-submit')
  await page.waitForSelector('.mb-so-wait')
  check('dashboard request saved without reply',!await page.locator('.mb-you-error').count(),await page.textContent('.mb-you-error, .mb-so-wait'))
  await dropTable('attendance_events')
  await open('/signouts','mentor')
  await page.waitForSelector('.sop-error, .sop-name')
  const queue=await page.textContent('.sop-wrap')
  check('dropped attendance cannot imply an empty shop',!queue.includes('Nobody is signed in.') && queue.includes('Could not load'),queue.slice(0,150))
  await page.unrouteAll()
  await page.route('**/*', route=>route.continue())
  await open('/signouts','mentor')
  await page.waitForSelector('.sop-name')
  await loseReply('approve_signout')
  await page.click('.sop-name')
  await page.waitForSelector('[data-decision=approved]')
  const msg=await page.textContent('.sop-msg')
  check('committed approval cannot say Not done',!msg.includes('Not done'),msg)
  await page.evaluate(()=>{
    const fx=window.__fx
    fx.db.attendance_events.splice(1)
    Object.assign(fx.db.signout_requests[0],{status:'pending',out_event_id:null,decided_at:null})
    fx.save()
  })
  await open('/checkin')
  await page.waitForSelector('.checkin-pending')
  // The approver wins the race immediately before the student withdraws.
  await page.evaluate(id=>{
    const fx=window.__fx
    const out=fx.insert('attendance_events',{user_id:id,type:'out',event_time:new Date().toISOString(),location:'shop',method:'nfc'})
    fx.patch('signout_requests',{id:fx.db.signout_requests[0].id},{status:'approved',out_event_id:out.id,decided_at:out.event_time})
  },IDS.student)
  await page.click('.checkin-secondary')
  await page.waitForSelector('.so-form, .checkin-checkout')
  const status=await page.textContent('.checkin-status')
  check('withdraw after approval shows OUT',status.includes('CHECKED OUT'),status.slice(0,90))
  assert.deepEqual(failed,[])
} finally {
  await browser.close()
  await server.stop()
}
