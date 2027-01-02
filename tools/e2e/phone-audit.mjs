#!/usr/bin/env node
/**
 * Phone and accessibility audit of every route, on fixture mode, re-runnable.
 *
 *   node tools/e2e/phone-audit.mjs [--personas student,admin] [--widths 375]
 *     [--routes /dashboard,/hours] [--out artifacts/phone-audit] [--port 5402]
 *     [--latency 400]
 *
 * Per route and persona it measures, in a real Chromium with touch emulation:
 *   overflow   px the page scrolls sideways (documentElement scroll - client)
 *   zoomInputs text fields whose computed font-size is under 16px: iOS Safari
 *              zooms the whole page in when one of those takes focus
 *   unnamed    buttons, links and form fields with no accessible name
 *   noAlt      <img> elements with no alt attribute at all
 *   dialogs    open .*-backdrop overlays whose panel has no role="dialog"
 *   console    console errors
 *   axe        with AXE_CORE_PATH set (axe-core 4.11.1, installed outside the
 *              app as tools/e2e/scouting-accessibility.mjs describes), the
 *              WCAG 2.1 A/AA rule ids that fail, with their node counts
 *
 * Every number is counted over VISIBLE elements only, and each check has its
 * positive control on the same page (the totals it counted from are printed),
 * so an empty page cannot pass by having nothing to count. Writes
 * <out>/phone-audit.json and prints one line per route plus a total.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { REPO, flag, viewportFor, startFixtureServer, launchBrowser, newContext, watchConsole, ensureDir, waitForFixture } from './lib.mjs'
import { waitForApp } from '../browser-verify/browser.mjs'
import { ROUTES } from '../../src/dev/fixture/routes.js'

const args = process.argv.slice(2)
const personas = String(flag(args, 'personas', 'student,admin')).split(',')
const widths = String(flag(args, 'widths', '375')).split(',')
const only = flag(args, 'routes', null)
// --latency <ms>: every fixture answer waits that long, like a phone on weak
// Wi-Fi at the far end of the pit (season-readiness drill, 2026-12-07).
const latency = flag(args, 'latency', null)
const out = ensureDir(path.resolve(REPO, String(flag(args, 'out', 'artifacts/phone-audit'))))
const axeSource = process.env.AXE_CORE_PATH ? readFileSync(process.env.AXE_CORE_PATH, 'utf8') : null
const routes = ROUTES.filter(r => r.group !== 'dev' && (!only || String(only).split(',').includes(r.url)))

import { measure } from './phone-measure.mjs'

const server = await startFixtureServer({ port: Number(flag(args, 'port', 5402)) })
const browser = await launchBrowser()
const results = []
try {
  for (const width of widths) for (const persona of personas) {
    const vp = viewportFor(width)
    const { context } = await newContext(browser, vp)
    const page = await context.newPage()
    const errors = watchConsole(page)
    await page.goto(`${server.origin}/_fixture?__fx=persona:${persona},mig:all,reset${latency != null ? `,latency:${latency}` : ''}`)
    await waitForFixture(page)
    for (const r of routes) {
      errors.length = 0
      try {
        await page.goto(server.origin + r.url)
        await waitForApp(page, { timeoutMs: 30_000 })
        await page.waitForTimeout(400)
        const m = await page.evaluate(measure)
        if (axeSource) {
          await page.addScriptTag({ content: axeSource })
          m.axe = await page.evaluate(async () => {
            const r = await window.axe.run(document.getElementById('root') ?? document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
            return r.violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, targets: v.nodes.slice(0, 4).map(x => x.target.join(' ')) }))
          })
        }
        const row = { persona, width: vp.name, route: r.url, ...m, console: [...errors] }
        results.push(row)
        const bad = row.overflow + m.zoomInputs.length + m.unnamed.length + m.noAlt.length + m.dialogs.length
        console.log(`${bad ? 'FIND' : 'ok  '} ${persona} ${vp.name} ${r.url} -> ${m.path}: overflow ${m.overflow}px, zoom ${m.zoomInputs.length}/${m.counted.fields}, unnamed ${m.unnamed.length}/${m.counted.controls}, noAlt ${m.noAlt.length}/${m.counted.imgs}, dialogs ${m.dialogs.length}, console ${errors.length}${m.axe ? `, axe ${m.axe.map(v => `${v.id}x${v.n}`).join(' ') || 0}` : ''}`)
      } catch (e) {
        results.push({ persona, width: vp.name, route: r.url, error: String(e) })
        console.log(`ERR  ${persona} ${r.url}: ${e.message}`)
      }
    }
    await context.close()
  }
} finally { await browser.close(); await server.stop() }
writeFileSync(path.join(out, 'phone-audit.json'), JSON.stringify(results, null, 2))
const sum = k => results.reduce((n, r) => n + (Array.isArray(r[k]) ? r[k].length : (r[k] ?? 0)), 0)
console.log(`phone audit: ${results.length} page views; overflow ${sum('overflow')}px, zoom inputs ${sum('zoomInputs')}, unnamed ${sum('unnamed')}, no alt ${sum('noAlt')}, dialogs ${sum('dialogs')}, errors ${results.filter(r => r.error).length}`)
