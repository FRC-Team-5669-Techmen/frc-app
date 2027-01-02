// node tools/e2e/season-full.mjs. Real pages against the capped April ledger.
import assert from 'node:assert/strict'
import { launchBrowser, startFixtureServer, newContext, viewportFor, waitForFixture } from './lib.mjs'
import { season, install } from './season-data.mjs'

const server = await startFixtureServer({ port: 5460 })
const browser = await launchBrowser()
const { db, members, expected, days, end } = season()
const failures = []
const equal = (name, actual, want) => {
  console.log(name, JSON.stringify(actual).slice(0, 100))
  if (JSON.stringify(actual) !== JSON.stringify(want)) failures.push([name, actual, want])
}
async function open(persona) {
  const { context } = await newContext(browser, viewportFor(375))
  await context.clock.setFixedTime(new Date(end + 'T20:00Z'))
  const p = await context.newPage()
  p.setDefaultTimeout(30000)
  p.on('pageerror', e => failures.push([persona, e.message]))
  await p.goto(server.origin + '/_fixture?__fx=persona:' + persona + ',mig:all,latency:0,reset')
  await waitForFixture(p)
  await p.evaluate(install, { db, days, end })
  return p
}
async function visit(p, url, selector) {
  await p.evaluate(path => window.go(path), url)
  try { await p.waitForSelector(selector, { state: 'attached' }) } catch (e) {
    console.error(url, (await p.locator('body').innerText()).slice(0, 275))
    throw e
  }
}
try {
  const p = await open('admin')
  await visit(p, '/hours', '.board-total-grand')
  equal('team hours', await p.locator('.board-total-grand .board-total-val').textContent(), '15833h')
  const totals = await p.locator('.board-total').allTextContents()
  equal('all 60 members', totals.filter(x => x.endsWith('h')).sort().join(), expected.map(x => x.total + 'h').sort().join())
  await visit(p, '/leaderboard', '[data-rank]')
  const scores = await p.locator('[data-rank]').evaluateAll(els => Object.fromEntries(els.map(el => [el.dataset.member, el.lastElementChild.textContent])))
  equal('signed hours excluding reviews', members.filter((m, i) => scores[m] === expected[i].signed + 'h · FLL ' + expected[i].fll + 'h').length, 60)
  console.log('first signed', scores[members[0]])
  await visit(p, '/roster', '.roster-member-head')
  await p.locator('.roster-member-name').filter({ hasText: /^Fixture student 1$/ }).first().click()
  await p.waitForFunction(() => [...document.querySelectorAll('.roster-detail-value')].some(e => /\dh/.test(e.textContent)))
  equal('roster hours', await p.locator('.roster-detail-value').filter({ hasText: /^\d+h$/ }).first().textContent(), '216h')
  await visit(p, '/verify-hours', '.vh-badge')
  equal('pending entries', await p.locator('.vh-desc').filter({ hasText: /^Service / }).count(), 1080)
  equal('missed durations', await p.locator('.vh-hours').filter({ hasText: /^[23]h$/ }).count(), db.session_reviews.filter(r => r.status === 'pending').length)
  await visit(p, '/jobs', '.jobs-group-header')
  equal('jobs', await p.locator('.jobs-row-title').count(), 1200)
  await visit(p, '/batteries', '.ba-card')
  await visit(p, '/drivers', '.dr-board-wrap')
  await p.waitForTimeout(500)
  equal('truncated reads', await p.evaluate(() => window.capped), [])
  const s = await open('student')
  await visit(s, '/my-hours', '.mh-stat-value')
  equal('my hours', (await s.locator('.mh-stat-value').allTextContents()).slice(0,2), ['216h', '7h'])
  await visit(s, '/standing', '[data-card=letter]')
  equal('letter progress', (await s.locator('[data-card=letter]').innerText()).includes('28 hours'), true)
  const family = await open('parent')
  await visit(family, '/dashboard', '.ph-stat-val')
  equal('two students, signed and logged', await family.locator('.ph-stat-val').allTextContents(), ['0m','192h 0m','24h','0m', (expected[1].total - 24) + 'h 0m','24h'])
  assert.deepEqual(failures, [])
  console.log('April full-season checks passed')
} finally { await browser.close(); await server.stop() }
