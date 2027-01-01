import assert from 'node:assert/strict'
import { IDS } from '../../src/dev/fixture/personas.js'
import { run, event, hour } from './kickoff.mjs'

await run(async open => {
  // Dec 31, 10 PM LA. The repeat and the roster must cover the same days.
  const p = await open('admin', 1440, hour(-194))
  await event(p, 'Year end', -193, -191)
  await event(p, 'Kickoff', 9, 15)
  await p.evaluate(ids => {
    const fx = window.__fx
    for (const ev of fx.db.events) {
      for (const id of [ids.student, ids.admin]) {
        fx.insert('event_signups', { event_id: ev.id, member_id: id, response: 'going' })
      }
    }
    const from = fx.supabase.from
    fx.supabase.from = table => {
      const q = from(table)
      // Simulate a low REST max-rows setting, including for explicit ranges.
      if (['events', 'event_signups'].includes(table)) q.limit(1)
      if (table === 'event_roles' && window.dropRoles) q.then = resolve => resolve({ error: { message: 'offline' } })
      return q
    }
  }, IDS)
  const visit = path => p.evaluate(path => {
    history.pushState({}, '', path)
    dispatchEvent(new PopStateEvent('popstate'))
  }, path)
  await visit('/schedule')
  await p.waitForSelector('.sch-event-title')
  assert.equal(await p.locator('.sch-mchip[title="Year end"]').count(), 2)
  await p.getByLabel('Next month').click()
  await p.locator('.sch-cell:not(.out)').nth(8).click()
  assert.deepEqual(await p.locator('.sch-event-title').allTextContents(), ['Kickoff'])
  assert.match(await p.locator('.sch-rsvp-toggle').textContent(), /2 going.*you're going/i)
  await p.getByRole('tab', { name: 'Agenda' }).click()
  assert.deepEqual(await p.locator('.sch-event-title').allTextContents(), ['Year end', 'Year end', 'Kickoff'])
  const id = await p.evaluate(() => window.__fx.db.events[0].id)
  await visit('/rosters/' + id)
  await p.waitForSelector('[data-card=attendance]')
  assert.equal(await p.locator('[data-card=attendance] > .st-chips button').count(), 2)
  await visit('/rosters')
  await p.waitForSelector('.st-roster-index')
  await p.evaluate(() => { window.dropRoles = true })
  await visit('/rosters/' + id)
  await p.waitForSelector('.st-error,[data-card=attendance]')
  assert.equal(await p.locator('[data-card=attendance]').count(), 0)
  assert.match(await p.locator('.st-error').innerText(), /could not load/i)
  console.log('Year boundary, January month and agenda, capped answers, complete and incomplete event roster passed')
})
