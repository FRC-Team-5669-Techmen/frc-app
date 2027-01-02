// node tools/e2e/build-weeks.mjs
import assert from 'node:assert/strict'
import { launchBrowser, startFixtureServer, waitForFixture } from './lib.mjs'
import { ROLES } from '../../src/build/roles.js'

const server = await startFixtureServer({ port: 5471 })
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 375, height: 812 }, timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })
await page.route(url => url.origin !== server.origin, r => r.abort())
page.setDefaultTimeout(7000)
const errors = []
page.on('pageerror', e => errors.push(e.message))
const dates = ['01-08', '01-15', '01-22', '01-29', '02-05', '02-12', '02-19', '03-16'].map(d => '2027-' + d)
const keys = ROLES.map(r => r.key)
const rows = keys.flatMap(area => dates.flatMap((due_on, week) => ['open', 'done'].map(state => ({
  title: [area, week, state].join('/'), area, week, due_on, state,
}))))
const open = path => page.evaluate(p => {
  history.pushState({}, '', p)
  dispatchEvent(new PopStateEvent('popstate'))
}, path)
const refresh = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
const waitText = (selector, text) => page.waitForFunction(([s, t]) => document.querySelector(s)?.textContent.includes(t), [selector, text])
const fixed = iso => page.clock.setFixedTime(new Date(iso))
const reset = async persona => {
  await page.goto(server.origin + '/_fixture?__fx=persona:' + persona + ',mig:all,latency:0,reset')
  await waitForFixture(page)
}
try {
  await fixed('2027-01-09T07:30Z')
  await reset('student')
  await page.evaluate(rows => {
    const m = window.__fx.db.idea_build_mirror[0]
    m.snapshot = structuredClone(m.snapshot)
    m.snapshot.roles = rows
    m.source_revision = '2027-01-07T07:30Z'
  }, rows)
  await open('/build')
  await waitText('.bs-headline', 'tomorrow')
  await waitText('[data-testid=build-age]', '2 days')
  const links = [...new Set(await page.locator('.bs-role a').evaluateAll(els => els.map(e => e.getAttribute('href'))))]
  assert.deepEqual(links.sort(), [...new Set(ROLES.flatMap(r => r.links.map(l => l.to)))].sort())
  const phases = [[0], [1, 2, 3, 4], [5, 6], [7]]
  for (const [week, date] of dates.entries()) {
    const group = phases.findIndex(ws => ws.includes(week))
    for (const after of [false, true]) {
      const ms = Date.parse(date + 'T23:30:00' + (week === 7 ? '-07:00' : '-08:00')) + Number(after) * 3600000
      await fixed(ms)
      await refresh()
      const current = phases.findIndex(ws => ws.includes(Math.min(7, week + Number(after))))
      await page.waitForFunction(i => document.querySelectorAll('.bs-phase')[i].textContent.includes('now'), current)
      await page.locator('.bs-phase').nth(group).click()
      await page.waitForFunction(n => document.querySelectorAll('.bs-task-late').length === n, (phases[group].indexOf(week) + Number(after)) * 15)
      const readings = await page.locator('.bs-role').evaluateAll(nodes => nodes.map(n => ({
        key: n.dataset.role, count: n.querySelector('.bs-plan-bar').getAttribute('aria-label'),
        work: Array.from(n.querySelectorAll('.bs-task'), t => [t.querySelector('.bs-task-title').textContent, t.classList.contains('bs-task-late')]),
      })))
      assert.equal(readings.length, 15)
      for (const r of readings) {
        const weeks = phases[group]
        assert.equal(r.count, weeks.length + ' of ' + weeks.length * 2 + ' done')
        assert.deepEqual(r.work, weeks.flatMap(i => [[r.key + '/' + i + '/open', i < week + Number(after)], [r.key + '/' + i + '/done', false]]))
      }
    }
  }
  console.log('15 areas x 8 weeks x 2 sides of LA midnight passed')
  await fixed('2027-03-19T18:00Z')
  const update = async (day, change) => {
    await page.evaluate(([day, change]) => {
      const m = window.__fx.db.idea_build_mirror[0]
      m.received_at = new Date().toISOString()
      m.source_revision = '2027-03-' + day + 'T12:00Z'
      m.snapshot = { ...m.snapshot, ...change }
    }, [day, change])
    await refresh()
  }
  const base = await page.evaluate(() => window.__fx.db.idea_build_mirror[0].snapshot)
  const a = { ...base.parts[1], description: 'Renamed bracket', qty_per_robot: 2, robots: [{ code: 'B', made: 2, installed: 1 }] }
  const b = { ...a, part_number: 'SPLIT', robots: [{ code: 'A', made: 1, installed: 0 }] }
  const split = { parts: [a, b], roles: [], leads: [{ area: 'electrical', name: 'Test Lead', email: 'fixture@example.invalid' }] }
  await update(15, split)
  await waitText('[data-testid=build-mine]', a.description)
  await waitText('.bs-lead', 'Test Lead')
  await waitText('[data-robot=A]', '0 of 4 installed · 1 made')
  await waitText('[data-robot=B]', '1 of 4 installed · 2 made')
  assert.equal(await page.locator('.bs-role .bs-steps').count(), 15)
  await update(15, split)
  await waitText('[data-testid=build-age]', '4 days')
  for (const [day, broken] of [[14, base], [16, { parts: [null] }], [17, { season: null }], [18, { season: { ...base.season, year: 2026 } }]]) {
    await update(day, broken)
    await waitText('[data-testid=build-stale]', 'previous')
    await waitText('[data-robot=B]', '1 of 4 installed')
    await update(15, { ...base, ...split })
    await page.locator('[data-testid=build-stale]').waitFor({ state: 'detached' })
  }
  await update(18, { parts: Array.from({ length: 5000 }, (_, i) => ({ ...b, part_number: 'PART-' + i })), making: [] })
  await waitText('[data-robot=A]', '0 of 10000 installed · 5000 made')
  await waitText('[data-testid=build-mine]', 'Nothing taken')
  await update(19, { parts: [] })
  await waitText('[data-robot=A]', 'No parts planned')
  await open('/jobs')
  await page.locator('.bs-role').first().waitFor({ state: 'detached' })
  await page.evaluate(() => { window.__fx.db.idea_build_mirror[0].snapshot.season.year = 2026 })
  await open('/build')
  await waitText('[data-testid=build-age]', 'Prior season')
  console.log('Mirror replacements and stale reads passed')
  await fixed('2027-01-25T18:00Z')
  await reset('mentor')
  for (const p of ['/build', '/readiness', ...links.filter(p => p.startsWith('/'))]) {
    await page.goto(server.origin + p)
    await page.locator('h1,h2').first().waitFor()
    await page.waitForFunction(() => !/Loading[.… ]/i.test(document.body.innerText))
    assert.equal(new URL(page.url()).pathname, p)
    console.log(p, (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(48, 178))
  }
  assert.deepEqual(errors, [])
  console.log('Build weeks passed')
} catch (e) {
  console.error(errors, (await page.locator('body').innerText()).slice(0, 450))
  throw e
} finally {
  await browser.close()
  await server.stop()
}
