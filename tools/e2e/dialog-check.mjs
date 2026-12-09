#!/usr/bin/env node
/**
 * The pop-up panels behave as dialogs (src/Dialog.jsx), in a real Chromium on
 * fixture mode: opened from the keyboard, the panel is role="dialog" named by
 * its title, focus is inside it, Tab stays inside, Escape closes it and focus
 * returns to the row that opened it.
 *
 *   node tools/e2e/dialog-check.mjs [--port 5403]
 */
import { flag, viewportFor, startFixtureServer, launchBrowser, newContext, waitForFixture } from './lib.mjs'
import { waitForApp } from '../browser-verify/browser.mjs'

const server = await startFixtureServer({ port: Number(flag(process.argv.slice(2), 'port', 5403)) })
const browser = await launchBrowser()
let fails = 0
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) fails++ }
try {
  const { context } = await newContext(browser, viewportFor('1440'))
  const page = await context.newPage()
  await page.goto(`${server.origin}/_fixture?__fx=persona:admin,mig:all,reset`)
  await waitForFixture(page)
  await page.goto(`${server.origin}/jobs`)
  await waitForApp(page, { timeoutMs: 30_000 })
  const row = page.locator('.jobs-row').first()
  await row.waitFor({ timeout: 15_000 })
  check((await page.locator('[role="dialog"]').count()) === 0, 'no dialog before opening (positive control below)')
  await row.focus()
  await page.keyboard.press('Enter')
  const dlg = page.locator('[role="dialog"]')
  await dlg.waitFor({ timeout: 5000 })
  const info = await dlg.evaluate(el => ({
    modal: el.getAttribute('aria-modal'),
    name: document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent?.trim() ?? '',
    focusInside: el.contains(document.activeElement),
  }))
  check(info.modal === 'true', 'aria-modal is true')
  check(info.name.length > 0, `named by its title ("${info.name}")`)
  check(info.focusInside, 'focus moved into the dialog')
  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab')
  check(await dlg.evaluate(el => el.contains(document.activeElement)), 'focus still inside after 40 Tabs')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  check((await page.locator('[role="dialog"]').count()) === 0, 'Escape closed it')
  check(await row.evaluate(el => el === document.activeElement), 'focus returned to the row that opened it')
  await context.close()
} finally { await browser.close(); await server.stop() }
console.log(fails ? `dialog check: ${fails} failed` : 'dialog check: all passed')
process.exit(fails ? 1 : 0)
