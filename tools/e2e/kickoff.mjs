// node tools/e2e/kickoff-{weekend,events,crowd,join,pages}.mjs (one at a time).
import { launchBrowser, startFixtureServer, VIEWPORTS, waitForFixture } from './lib.mjs'
import { IDS } from '../../src/dev/fixture/personas.js'

export const hour = h => new Date(Date.UTC(2027, 0, 9, 8 + h))
export const resume = page => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

export async function run(test) {
  const server = await startFixtureServer()
  const browser = await launchBrowser()
  async function open(role, width = 375, at = hour(7)) {
    const { name, ...options } = VIEWPORTS[width]
    const context = await browser.newContext({ ...options, timezoneId: 'UTC', serviceWorkers: 'block' })
    await context.route(url => url.origin !== server.origin, route => route.abort())
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    await page.clock.setFixedTime(at)
    const persona = { lead: 'student', dual: 'parent' }[role] || role
    await page.goto(server.origin + '/_fixture?__fx=persona:' + persona + ',mig:all,latency:0,reset')
    await waitForFixture(page)
    await page.evaluate(({ role, ids }) => {
      const fx = window.__fx
      if (role === 'lead') fx.insert('member_roles', { member_id: ids.student, role: 'lead' })
      if (role === 'dual') fx.insert('member_roles', { member_id: ids.parent, role: 'mentor' })
      if (role === 'parent') fx.insert('guardian_links', { parent_id: ids.parent, student_id: ids.student2, created_by: ids.admin })
      fx.db.events = []
      fx.db.event_signups = []
      fx.save()
    }, { role, ids: IDS })
    return page
  }
  try { await test(open, server.origin) }
  finally { await browser.close(); await server.stop() }
}

export async function event(page, title, start, end, rsvp = true) {
  await page.evaluate(row => {
    window.__fx.insert('events', row)
    if (!window.__fx.db.events.some(e => e.title === row.title)) throw Error('Invalid event')
  }, { title, kind: 'build', starts_at: hour(start).toISOString(), ends_at: hour(end).toISOString(),
    mandatory: true, rsvp_enabled: rsvp, created_by: IDS.admin })
}
