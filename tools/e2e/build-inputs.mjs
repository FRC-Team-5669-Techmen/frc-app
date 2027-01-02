// node tools/e2e/build-inputs.mjs
import assert from 'node:assert/strict'
import { launchBrowser, startFixtureServer, waitForFixture } from './lib.mjs'
const server = await startFixtureServer({ port: 5470 })
const browser = await launchBrowser()
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, serviceWorkers: 'block' })
  await page.route(url => url.origin !== server.origin, r => r.abort())
  await page.clock.setFixedTime(new Date('2027-01-11T18:00Z'))
  await page.goto(server.origin + '/_fixture?__fx=persona:student,mig:all,latency:0,reset')
  await waitForFixture(page)
  const errors = []
  const check = (label, ok) => { if (!ok) errors.push(label) }
  const input = k => page.locator('[data-field="' + k + '"] input[type=number]')
  await page.goto(server.origin + '/robot/calc?t=drive')
  await input('g').focus()
  await input('g').blur()
  check('untouched drive ratio', !new URL(page.url()).searchParams.has('g') && await input('g').inputValue() === '7.03125')
  for (const value of ['15', '1e30', '']) {
    await input('g').fill(value)
    await input('g').blur()
    await page.waitForFunction(() => document.querySelector('[data-field=g] input[type=number]').value === '15')
    check('clamped ratio ' + value, await input('g').inputValue() === '15')
  }
  await input('v').fill('6')
  await input('v').blur()
  await page.waitForFunction(() => document.querySelector('[data-field=v] input[type=number]').value === '8')
  check('drive voltage matches lower bound', await input('v').inputValue() === '8')
  await page.goto(server.origin + '/robot/calc?t=flywheel&g=4&rpm=7000&kv=0')
  await input('rpm').waitFor()
  check('unreachable target explained', await page.locator('[data-note="free"]').isVisible())
  assert.deepEqual(errors, [])
  console.log('Calculator inputs passed')
} finally {
  await browser.close()
  await server.stop()
}
