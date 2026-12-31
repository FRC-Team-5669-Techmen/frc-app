// Run with node tools/e2e/hours-true.mjs. No external services.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { startFixtureServer, launchBrowser, waitForFixture } from './lib.mjs'
import { IDS } from '../../src/dev/fixture/personas.js'

const server = await startFixtureServer()
const browser = await launchBrowser()
const page = await browser.newPage({ timezoneId: 'America/Los_Angeles' })
page.on('pageerror', e => console.log(e.message))
page.setDefaultTimeout(7000)
await page.clock.setFixedTime(new Date('2027-01-09T20:00:00Z'))
const failed = []
const check = (label, ok, value) => {
  console.log(ok ? 'PASS' : 'FAIL', label, value)
  if (!ok) failed.push(label)
}
const open = async (path, as = 'admin') => {
  await page.goto(server.origin+path+'?__fx=persona:'+as+',mig:all')
  await waitForFixture(page)
}
const text = selector => page.locator(selector).first().textContent()
async function pick() {
  await page.fill('.mha-search','Kickoff')
  await page.click('.mha-result')
}
try {
  await open('/_fixture','student')
  await page.evaluate(id => {
    const fx = window.__fx
    fx.reset()
    const db = fx.db
    Object.assign(db.profiles.find(p => p.id === id), { full_name:'Kickoff Tester', nickname:null })
    for (const table of ['attendance_events','session_reviews','signout_requests','hour_adjustments','logged_hours']) db[table] = []
    for (let i=0; i<4; i++) db.attendance_events.push({
      user_id:id, id:crypto.randomUUID(), type:i%2?'out':'in', category:'build',
      event_time:new Date(Date.parse('2027-01-09T16:00Z')+i*3600000).toISOString()
    })
    db.attendance_events[2].pauses = [{start:'2027-01-09T18:10Z',end:'2027-01-09T18:40Z'}]
    db.session_reviews.push({ id:crypto.randomUUID(), user_id:id, status:'pending',
      checkin_id:db.attendance_events[2].id, checkout_id:db.attendance_events[3].id })
    fx.save()
  },IDS.student)
  await open('/my-hours','student')
  const mine = await text('.mh-stat-value')
  check('My Hours', mine==='1h',mine)
  await open('/hours')
  const team = await page.locator('.board-row').filter({hasText:'Kickoff'}).locator('.board-total').textContent()
  check('Team Hours',team==='1h',team)
  await open('/display')
  await page.locator('.pb-name-btn').filter({hasText:'Kickoff'}).first().click()
  const board = await text('.ah-chip-grand .ah-chip-val')
  check('Presence history',board==='1h',board)
  await open('/verify-hours')
  await pick()
  const admin = await text('.mha-head-note')
  check('admin excludes the hour awaiting review',admin.includes('1h computed'),admin)
  const preview = await text('.vh-card:has(.vh-session-times) .vh-hours')
  check('review preview deducts paused time',preview==='30m',preview)
  await open('/reports')
  await page.locator('.rp-tab',{hasText:'Exports'}).click()
  await page.locator('.rp-filters select').first().selectOption(IDS.student)
  await page.uncheck('.rp-check input')
  const [file] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'CSV'}).click()])
  const lines = (await readFile(await file.path(),'utf8')).trim().split(/\r?\n/)
  check('Reports CSV excluding pending',lines.length===2 && Number(lines[1].split('","')[6])===1,lines[1])
  await open('/dashboard','parent')
  const parent = await page.locator('.ph-stat-val').first().textContent()
  check('linked parent excludes review',parent==='1h 0m',parent)
  await page.evaluate(id => {
    const fx=window.__fx
    for (const [i,type] of ['in','out'].entries()) fx.insert('attendance_events',{
      user_id:id,type,event_time:'2027-01-0'+(6+i)+'T'+(i?'10':'23')+':00:00-08:00',location:'shop',method:'nfc'
    })
  }, IDS.student)
  await page.reload()
  const season = await page.locator('.ph-stat-val').nth(1).textContent()
  check('linked parent excludes prior season',season==='1h 0m',season)
  await page.evaluate(() => { window.__fx.db.attendance_events.splice(4); window.__fx.save() })
  await open('/verify-hours')
  // Delay only the first member's query until after the next one loads.
  await page.waitForSelector('.mha-search')
  await page.evaluate(() => {
    const client=window.__fx.supabase, from=client.from
    let first=true
    client.from = table => {
      const q=from(table)
      if (first && table==='attendance_events') {
        first=false
        const range=q.range.bind(q)
        q.range=async (...args)=>{
          const res=await range(...args)
          await new Promise(done=>{ window.releaseRead=done })
          return res
        }
      }
      return q
    }
  })
  await pick()
  await page.waitForFunction(()=>!!window.releaseRead)
  await page.click('.mha-change')
  await page.fill('.mha-search','Riley')
  await page.click('.mha-result')
  await page.waitForSelector('.mha-head-note')
  await page.evaluate(()=>window.releaseRead())
  await page.waitForTimeout(300)
  const nextName = await text('.mha-head-note')
  check('late result cannot replace selected member',nextName.includes('0 sessions'),nextName)
  await page.click('.mha-change')
  await pick()
  await page.waitForSelector('.mha-head-note')
  await page.click('.vh-card:has(.vh-session-times) .vh-approve')
  await page.waitForSelector('.vh-session-times',{state:'detached'})
  await page.waitForFunction(() => document.querySelector('.mha-head-note')?.textContent.includes('1h 30m'),null,{timeout:2500}).catch(()=>{})
  const resolved = await text('.mha-head-note')
  check('admin refreshes after approval',resolved.includes('1h 30m'),resolved)
  await page.evaluate(() => {
    window.__fx.db.session_reviews[0].status='pending'
    window.__fx.save()
  })
  // Fail the review read, not the attendance read. A partial ledger would show 2h.
  await page.route('**/src/dev/fixture/client.js*', async route => {
    const response = await route.fetch()
    const body = await response.text()
    await route.fulfill({ response, body:body + `
      const from = supabase.from
      supabase.from = table => {
        if (table !== 'session_reviews') return from(table)
        const query = from(table)
        query.then = (ok, bad) => Promise.resolve({data:null,error:{message:'Lost reviews'}}).then(ok,bad)
        return query
      }` })
  })
  for (const [path, as, selector] of [
    ['/my-hours','student','.mh-loading[role=alert], .mh-stat-value'],
    ['/hours','admin','.board-loading[role=alert], .board-total-grand'],
    ['/verify-hours','admin','.mha [role=alert], .mha-head-note'],
    ['/display','admin','.ah-error, .ah-chip-grand'],
  ]) {
    await open(path,as)
    if (path==='/verify-hours') await pick()
    if (path==='/display') await page.locator('.pb-name-btn').filter({hasText:'Kickoff'}).first().click()
    const result = await text(selector)
    check(path+' with dropped reviews',/reload|lost reviews/i.test(result),result)
  }
  await page.unrouteAll()
  await open('/_fixture','student')
  await page.evaluate(id => {
    window.__fx.insert('attendance_events',{ user_id:id, type:'in', event_time:'2027-01-09T19:30:00Z', category:'build',location:'shop-main',method:'nfc' })
  },IDS.student)
  await open('/checkin','student')
  await page.fill('.so-note','Tested the drive train')
  await page.check('.so-check input')
  await page.evaluate(() => {
    const client = window.__fx.supabase, rpc = client.rpc
    client.rpc = async (...args) => {
      const result = await rpc(...args)
      if (args[0]==='request_signout' && !result.error) return {data:null,error:{message:'Failed to fetch'}}
      return result
    }
  })
  await page.click('.so-submit')
  const receipt = await text('.checkin-pending, .so-problem, .checkin-fault')
  const n = await page.evaluate(() => window.__fx.rows('signout_requests').length)
  check('lost reply after request committed',n===1 && /waiting|no signal/i.test(receipt),[n,receipt.slice(0,100)])
  await page.getByText('Try again',{exact:true}).click()
  await page.waitForSelector('.checkin-pending')
  check('recovery re-reads without resubmitting',await page.evaluate(() => window.__fx.calls.filter(c => c.name==='request_signout').length===1),n)
  // The fixture has no cron. Apply the exact OUT / review / withdrawal
  // shape exercised by the disposable auto-close test, then poll the tag.
  await page.clock.setFixedTime(new Date('2027-01-10T08:05:00Z'))
  await page.evaluate(id => {
    const fx=window.__fx, req=fx.rows('signout_requests')[0]
    const out=fx.insert('attendance_events',{ user_id:id,type:'out',event_time:req.requested_at,method:'auto_close',location:'auto' })
    fx.insert('session_reviews',{ user_id:id,checkin_id:req.in_event_id,checkout_id:out.id,status:'pending' })
    fx.patch('signout_requests',{id:req.id},{status:'withdrawn',decided_at:new Date().toISOString()})
  },IDS.student)
  await page.getByText('Check again',{exact:true}).click()
  const afterClose = await text('.checkin-checkout .checkin-status, .so-form, .checkin-idle .checkin-status')
  check('no sign-out prompt after auto-close',/checked out|confirm your check-in/i.test(afterClose),afterClose.slice(0,60))
  // At noon after spring forward, LA midnight is still PST, even on a UTC device.
  const utc = await browser.newPage({timezoneId:'UTC'})
  await utc.clock.setFixedTime(new Date('2027-03-14T19:00Z'))
  await utc.goto(server.origin+'/_fixture?__fx=persona:mentor,mig:all,reset')
  await waitForFixture(utc)
  await utc.evaluate(id => {
    window.__fx.db.signout_requests = ['07:45','08:15'].map(t => ({
      member_id:id, id:crypto.randomUUID(), status:'approved', decided_at:'2027-03-14T'+t+':00Z'
    }))
    window.__fx.save()
  }, IDS.student)
  await utc.goto(server.origin+'/signouts')
  await utc.waitForSelector('[data-decision]')
  const decisions = await utc.locator('[data-decision]').allTextContents()
  check('Decided today excludes LA Saturday 23:45',decisions.length===1 && decisions[0].includes('12:15'),decisions)
  await utc.close()
  assert.deepEqual(failed,[])
} catch (error) { console.error(page.url(), (await page.locator('body').innerText()).slice(0,360)); throw error
} finally {
  await browser.close()
  await server.stop()
}
