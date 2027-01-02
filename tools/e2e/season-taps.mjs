// Ten common student goals, not usage analytics. Count field focus and submit,
// not opening the app, scrolling or characters typed. Each starts on Home.
import { launchBrowser, newContext, startFixtureServer, viewportFor, waitForFixture } from './lib.mjs'

const server = await startFixtureServer({ port: 5461 })
const browser = await launchBrowser()
const tasks = [
  ['Read check-in status', [], '.mb-status'],
  ['Pause hours', ['[data-session-paused] button'], '[data-session-paused=true]'],
  ['Request sign-out', ['[data-tour=checkout]', ['#so-note', 'Checked the fixture assembly'], '.so-check input', '.so-submit'], '.mb-so-wait'],
  ['RSVP Going', ['.mb-rsvp-btn:first-child'], '.mb-rsvp-btn.on:first-child'],
  ['Open team schedule', ['[data-tour=nav-schedule]'], '.sch-body'],
  ['Open my schedule', ['.nav-avatar-btn', '.nav-menu-group summary', 'a[href="/my-schedule"]'], '.ms-wrap h1'],
  ['Open my hours', ['[data-tour=nav-hours]', 'a[href="/my-hours"]'], '.mh-stat-value'],
  ['Submit logged time', ['[data-tour=nav-hours]', 'a[href="/log-hours"]', ['#lh-hours', '2'], ['#lh-desc', 'Fixture cleanup record'], '.lh-submit'], '.lh-history :text("Fixture cleanup record")'],
  ['Find my jobs', ['a[href="/jobs"].mb-tile'], '.jobs-row-title'],
  ['Check certificates', ['a[href="/certifications"].mb-tile'], '.ic-title'],
]
try {
  for (const [goal, steps, endpoint] of tasks.filter(([goal]) => !process.argv[2] || goal.includes(process.argv[2]))) {
    const { context } = await newContext(browser, viewportFor(375))
    await context.clock.setFixedTime(new Date('2027-04-15T23:30:00Z'))
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    try {
      await page.goto(server.origin + '/dashboard?__fx=persona:student,mig:all,latency:0,reset')
      await waitForFixture(page)
      await page.locator('.mb-status').waitFor()
      for (const step of steps) {
        const [selector, text] = Array.isArray(step) ? step : [step]
        const el = page.locator(selector).first()
        await el.tap()
        if (text) await el.fill(text)
      }
      await page.locator(endpoint).first().waitFor()
      console.log(goal, steps.length)
    } catch (err) {
      console.error(goal, err.message.slice(0, 750))
      process.exitCode = 1
    } finally { await context.close() }
  }
} finally { await browser.close(); await server.stop() }
