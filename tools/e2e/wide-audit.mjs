#!/usr/bin/env node
// Wide-screen evidence for every route (ledger 0038). Measures each page with
// tools/e2e/wide.mjs and prints one row per page, worst first.
//
//   node tools/e2e/wide-audit.mjs --personas admin,student,parent --widths 1440 \
//     [--routes /hours,/jobs] [--shots] [--out artifacts/wide/before] [--port 5412]
//
// --shots writes a full-page PNG per page beside wide.json. Personas default
// to the route's own audience (signed out for public, student for check-in,
// admin otherwise) when --personas is omitted. /checkin and
// /checkin-volunteer are measured but never changed by 0038.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { flag, REPO, viewportFor, startFixtureServer, launchBrowser, newContext, ensureDir, waitForFixture } from './lib.mjs'
import { CLOCK_START } from './features/_util.mjs'
import { ROUTES } from '../../src/dev/fixture/routes.js'
import { waitForLayout } from './layout.mjs'
import { measureWide } from './wide.mjs'

const args = process.argv.slice(2)
const out = ensureDir(path.resolve(REPO, String(flag(args, 'out', 'artifacts/wide'))))
const widths = String(flag(args, 'widths', '1440')).split(',')
const personasArg = flag(args, 'personas', null)
const routesArg = flag(args, 'routes', null)
const shots = !!flag(args, 'shots', false)
const routes = ROUTES.filter(r => r.group !== 'dev' && (!routesArg || String(routesArg).split(',').includes(r.url) || String(routesArg).split(',').includes(r.path)))
const own = r => r.group === 'public' ? 'signedout' : r.group === 'checkin' ? 'student' : 'admin'
const server = await startFixtureServer({ port: Number(flag(args, 'port', process.env.FIXTURE_PORT || 5401)) })
const browser = await launchBrowser()
const rows = []
try {
  for (const width of widths) {
    const vp = viewportFor(width)
    const { context } = await newContext(browser, vp, { geolocation: { latitude: 34.041550, longitude: -118.086826, accuracy: 10 }, permissions: ['geolocation'] })
    await context.clock.setFixedTime(CLOCK_START)
    for (const r of routes) {
      const personas = personasArg ? String(personasArg).split(',') : [own(r)]
      for (const persona of personas) {
        const page = await context.newPage()
        try {
          const sep = r.url.includes('?') ? '&' : '?'
          await page.goto(`${server.origin}${r.url}${sep}__fx=persona:${persona},mig:all,reset`)
          await waitForFixture(page)
          await waitForLayout(page).catch(() => {})
          const m = await measureWide(page)
          const slug = `${persona}-${r.url === '/' ? 'root' : r.url.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '_').slice(0, 60)}-${vp.name}`
          if (shots) await page.screenshot({ path: path.join(out, `${slug}.png`), fullPage: true })
          rows.push({ route: r.path, url: r.url, persona, width: vp.name, ...m, png: shots ? `${slug}.png` : null })
        } catch (e) {
          rows.push({ route: r.path, url: r.url, persona, width: vp.name, error: String(e.message || e) })
        } finally { await page.close() }
      }
    }
    await context.close()
  }
} finally { await browser.close(); await server.stop() }
writeFileSync(path.join(out, 'wide.json'), JSON.stringify(rows, null, 2))
for (const r of [...rows].sort((a, b) => (a.widthShare ?? 0) - (b.widthShare ?? 0))) {
  console.log(r.error ? `ERR  ${r.width} ${r.persona} ${r.route}: ${r.error}`
    : `${String(r.widthShare).padEnd(6)} fold ${String(r.foldFill).padEnd(6)} cov ${String(r.coverage).padEnd(6)} ${r.width} ${r.persona.padEnd(9)} ${r.route} -> ${r.path} [${r.left}..${r.right}] h${r.pageHeight}${r.overflow ? ` OVERFLOW ${r.overflow}` : ''}`)
}
console.log(`wide audit: ${rows.length} page views -> ${path.relative(REPO, out)}/wide.json`)
