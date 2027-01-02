// node tools/e2e/season-phone.mjs [--routes /dashboard,/hours] [--roles student]
// JSONL is local evidence, including the exact state copy and computed AX names.
import { appendFileSync, writeFileSync } from 'node:fs'
import { ROUTES } from '../../src/dev/fixture/routes.js'
import { IDS } from '../../src/dev/fixture/personas.js'
import { newContext, viewportFor, flag, startFixtureServer, launchBrowser, waitForFixture, ensureDir } from './lib.mjs'
import { measure } from './phone-measure.mjs'

const args = process.argv.slice(2)
const option = (k, fallback) => flag(args, k, fallback)
const out = ensureDir(option('out', 'artifacts/season')) + '/phone.jsonl'
writeFileSync(out, '')
const routes = ROUTES.filter(r => r.group !== 'dev' && (!option('routes', '') || option('routes', '').split(',').includes(r.path)))
if (option('medical', false)) routes.push({ path: 'medical edit', url: '/emergency-info?member=' + IDS.student })
const roles = option('roles', 'student,lead,mentor,admin,parent').split(',')
const server = await startFixtureServer({ port: Number(option('port', 5459)) })
const browser = await launchBrowser()
const widths = option('widths', '375,1440').split(',').map(Number)
const results = []
const failures = new Set()
function record(row) {
  const check = (failed, reason) => { if (failed) failures.add(row.route + ' ' + reason) }
  check(row.error || row.errors?.length, row.error || row.errors?.[0])
  check(row.ax?.some(([, name]) => !name), 'missing accessible name')
  check(row.width === 375 && row.zoomInputs?.length, 'zoom risk')
  check(row.width === 1440 && row.route === '/dashboard' && row.overflow > 0, 'navigation overflows')
  check(row.covered?.length, 'field out of view')
  check(row.states?.loading.spinners, 'unannounced loading')
  check(row.small?.some(([el]) => /^(button\.(squad-link-btn|squad-holder-x|vh-btn|ap-row-resend|sa-mini|roster-member-head|rp-btn|theme-switch-opt)|input\.(vh-anom-select|fbp-check)|a\.(ic-verify|rd-queue-list-head))$/.test(el)), 'short action')
  check(row.dim?.some(([el]) => ['span.squad-count','span.stg-plan'].includes(el)), 'contrast under 4.5')
  if (row.states) for (const mode of ['offline', 'refused']) {
    const { queries, copy } = row.states[mode]
    check(row.route === 'medical edit' && queries.includes('member_medical') && !/could not load/i.test(copy), 'blank medical form after error')
    check(queries.includes('guardian_links') && /No student is linked/.test(copy), 'link read looks empty')
    check(queries.includes('scouting_pick_board_get') && /No schedule with|is not in .* on the schedule|No results yet/.test(copy), 'scouting read looks empty')
    check(['/standing','/profile'].includes(row.route) && /TypeError: Failed to fetch/.test(copy), 'raw network error')
    check(queries.length && /No competitions? (in the next|yet)|No jobs posted yet|All caught up/.test(copy), mode + ' looks empty')
  }
  appendFileSync(out, JSON.stringify(row) + '\n')
  results.push({ role: row.role, error: row.error, overflow: row.overflow, zoom: row.zoomInputs?.length,
    target: row.small?.length, contrast: row.dim?.length, unnamed: row.ax?.filter(x => !x[1]).length })
}

// Keep auth in the fixture shell. Inject only while the destination mounts.
function instrument() {
  const fx = window.__fx
  window.go = url => { history.pushState({}, '', url); dispatchEvent(new PopStateEvent('popstate')) }
  for (const method of ['from', 'rpc']) {
    const orig = fx.supabase[method]
    fx.supabase[method] = (key, ...args) => {
      const q = orig(key, ...args)
      const then = q.then.bind(q)
      q.then = (ok, no) => {
        const mode = window.mode
        if (!mode || (method === 'from' && q.op !== 'select')) return then(ok, no)
        window.injected.push(key)
        if (mode === 'loading') return new Promise(resolve => window.release.push(resolve)).then(() => then(ok, no))
        if (mode === 'empty') return then(result => {
          if (Array.isArray(result.data)) return ok({ ...result, data: [], count: 0 })
          return ok(result) // preserve settings, permission booleans and structured RPC contracts
        }, no)
        const error = mode === 'refused' ? { code: '42501', message: 'Permission denied' } : { code: '', message: 'TypeError: Failed to fetch' }
        return Promise.resolve({ error, data: null, count: null }).then(ok, no)
      }
      return q
    }
  }
  window.release = []
}

function paint({ theme, scale }) {
  document.documentElement.dataset.theme = theme
  for (const el of document.querySelectorAll('[data-orig-size]')) {
    el.style.setProperty('font-size', el.dataset.origSize, el.dataset.origPriority)
    delete el.dataset.origPriority
    delete el.dataset.origSize
  }
  if (scale === 2) {
    const sizes = [...document.querySelectorAll('#root, #root *')].filter(e => e.style).map(e => [e, parseFloat(getComputedStyle(e).fontSize)])
    for (const [e, size] of sizes) {
      e.dataset.origSize = e.style.fontSize
      e.dataset.origPriority = e.style.getPropertyPriority('font-size')
      e.style.setProperty('font-size', size * 2 + 'px', 'important')
    }
  }
  scrollTo(0, 0)
}
function targets() {
  const small = [], mouse = [], fields = [], samples = []
  const desc = e => e.localName + '.' + (e.getAttribute('class') || '').split(' ')[0]
  for (const el of document.querySelectorAll('button,a[href],input,textarea,select,summary,[role=button],[role=tab],[tabindex]')) {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || el.disabled) continue
    const box = el.getBoundingClientRect()
    const label = el.labels?.[0]?.getBoundingClientRect()
    if (!box.width || !box.height) continue
    if (Math.min(box.width, box.height) < 43.99 && !(label?.width >= 44 && label.height >= 44)) small.push([desc(el), Math.round(box.width), Math.round(box.height)])
    if (el.tabIndex < 0 && el.getAttribute('role') === 'button') mouse.push(desc(el))
    if (el.matches('textarea,input:not([type]),input:is([type=text],[type=number],[type=email],[type=search],[type=tel])')) fields.push(el)
  }
  window.fields = fields
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let t; (t = walker.nextNode());) {
    const e = t.parentElement
    if (!t.textContent.trim() || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
    const r = document.createRange()
    r.selectNodeContents(t)
    const rect = r.getClientRects()[0]
    if (!rect || rect.width < 2 || rect.height < 2) continue
    const x = Math.floor(rect.x + rect.width / 2), y = Math.floor(rect.y + rect.height / 2)
    if (document.elementFromPoint(x, y) !== e) continue
    const ink = getComputedStyle(e)
    const color = ((e instanceof SVGElement ? ink.fill : ink.color).match(/[.\d]+/g) || []).map(Number)
    if (color.length < 3) continue
    let opacity = color[3] ?? 1
    for (let p = e; p; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity)
    samples.push({ x, y, color, opacity, el: desc(e), text: t.textContent.trim().slice(0, 40) })
  }
  // Suppress glyphs only. Keep the actual backgrounds, gradients, alpha and layers.
  const style = document.createElement('style')
  style.id = 'hide-ink'
  style.textContent = '*{-webkit-text-fill-color:transparent!important;text-shadow:none!important}svg text,svg tspan{fill:transparent!important}'
  document.head.append(style)
  window.samples = samples
  return { small, mouse, samples: samples.length, editable: fields.length }
}
async function contrast(png) {
  document.getElementById('hide-ink').remove()
  const img = new Image()
  img.src = 'data:image/png;base64,' + png
  await img.decode()
  const c = document.createElement('canvas')
  c.width = img.width
  c.height = img.height
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(img, 0, 0)
  const lum = rgb => rgb.reduce((s, v, i) => {
    const a = v / 255
    return s + [0.2126, 0.7152, 0.0722][i] * (a <= .04045 ? a / 12.92 : ((a + .055) / 1.055) ** 2.4)
  }, 0)
  const dim = []
  for (const { x, y, color, opacity, el, text } of window.samples) {
    const bg = [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3)
    const a = lum(bg), b = lum(bg.map((v, i) => v + (color[i] - v) * opacity))
    const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    if (ratio < 4.5) dim.push([el, +ratio.toFixed(2), text, bg])
  }
  return dim
}
async function visit(page, url, mode) {
  await page.evaluate(async ({ url, mode }) => {
    window.mode = ''
    window.go('/_fixture')
    await new Promise(r => setTimeout(r, 28))
    window.mode = mode
    window.injected = []
    window.go(url)
  }, { url, mode })
  await page.waitForTimeout(mode === 'loading' ? 110 : 120)
}
const snapshot = () => {
  const el = document.querySelector('[data-tour=feature-page],main') || document.body
  return { spinners: el.querySelectorAll(':is(.home-spinner,.ph-spinner,.jobs-spinner,.mh-spinner,.board-spinner,.vh-spinner,.lh-spinner,.sch-spinner,.roster-spinner,.profile-spinner,.rp-spinner,.rd-spinner,.squad-spinner,.mp-spinner,.pb-spinner,.ar-spinner):not([role=status])').length,
    copy: el.innerText.slice(0, 2400), queries: [...new Set(window.injected)],
    alerts: [...el.querySelectorAll('[role=alert],[role=status]')].map(n => n.innerText || n.getAttribute('aria-label')) }
}

async function walk(role, width) {
  const { context } = await newContext(browser, { ...viewportFor(width), deviceScaleFactor: 1 })
  await context.clock.setFixedTime(new Date('2027-04-15T23:30:00Z'))
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(server.origin + '/_fixture?__fx=persona:' + (role === 'lead' ? 'student' : role) + ',mig:all,latency:0,reset')
  await waitForFixture(page)
  if (role === 'lead') {
    await page.evaluate(id => window.__fx.insert('member_roles', { member_id: id, role: 'lead' }), IDS.student)
    await page.reload()
    await waitForFixture(page)
  }
  await page.evaluate(instrument)
  await page.addStyleTag({ content: '*{animation-duration:0s!important;transition:none!important;scroll-behavior:auto!important}' })
  for (const r of routes) {
    const base = { role, width, route: r.path }
    try {
      errors.length = 0
      await visit(page, r.url, '')
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(420)
      const states = {}
      for (const scale of [1, 2]) for (const theme of ['dark', 'light']) {
        await page.evaluate(paint, { theme, scale })
        await page.keyboard.press('Tab')
        const focus = await page.evaluate(() => document.activeElement.localName)
        await page.keyboard.press('Shift+Tab')
        await page.keyboard.press('Tab')
        const { nodes } = await cdp.send('Accessibility.getFullAXTree')
        const ax = nodes.filter(n => !n.ignored && /^(button|link|textbox|switch|tab|combobox|checkbox|radio|spinbutton|searchbox|slider)$/.test(n.role.value)).map(n => [n.role.value, n.name?.value])
        const m = await page.evaluate(measure)
        const t = await page.evaluate(targets)
        const dim = await page.evaluate(contrast, (await page.screenshot({ scale: 'css', timeout: 6000 })).toString('base64'))
        const covered = [], settling = []
        if (width === 375 && t.editable && theme === 'dark') {
          await page.setViewportSize({ width, height: 440 })
          const result = await page.evaluate(async () => {
            const missed = [], moving = []
            for (const e of window.fields) {
              if (e.disabled || !e.offsetWidth) continue
              e.focus()
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
              const obstruction = () => {
                const b = e.getBoundingClientRect(), v = visualViewport
                const middle = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
                if (b.bottom > v.offsetTop + v.height + 1 || b.top < v.offsetTop - 1 || middle !== e) {
                  return [e.className || e.type, Math.round(b.top), Math.round(b.bottom), Math.round(v.height)]
                }
              }
              const first = obstruction()
              if (!first) continue
              // The visual viewport resize callback can arrive after the first
              // paint. Keep both measurements without scrolling on the app's behalf.
              await new Promise(r => setTimeout(r, 250))
              const last = obstruction()
              if (last) missed.push(last)
              else moving.push(first)
            }
            return { missed, moving }
          })
          covered.push(...result.missed)
          settling.push(...result.moving)
          await page.setViewportSize({ width, height: 812 })
        }
        record({ ...base, scale, theme, ...m, ...t, ax, focus, covered, settling, dim, errors })
      }
      await page.evaluate(paint, { scale: 1, theme: 'dark' })
      if (width === 375 && !option('visual', false)) {
        for (const mode of ['loading', 'empty', 'refused', 'offline']) {
          await visit(page, r.url, mode)
          if (mode === 'offline' && /checkin/.test(r.path)) await page.waitForTimeout(1900)
          states[mode] = await page.evaluate(snapshot)
          await page.evaluate(() => { window.mode = ''; window.release.splice(0).forEach(r => r()) })
        }
        record({ ...base, states, errors })
      }
    } catch (e) {
      record({ ...base, error: String(e).slice(0, 250) })
      console.error('ERROR', role, width, r.path, String(e).slice(0, 100))
      await page.evaluate(() => document.getElementById('hide-ink')?.remove()).catch(() => {})
    }
  }
  console.log(role, width, routes.length, 'routes')
  await context.close()
}

try {
  const jobs = roles.flatMap(role => widths.map(width => [role, width]))
  await Promise.all(Array.from({ length: 3 }, async () => { while (jobs.length) await walk(...jobs.shift()) }))
} finally { await browser.close(); await server.stop() }
const sum = k => results.reduce((n, r) => n + (r[k] || 0), 0)
console.log(out, results.length, 'rows', results.filter(r => r.error).length, 'errors', sum('zoom'), 'zoom', sum('unnamed'), 'unnamed AX', sum('target'), 'small targets', sum('contrast'), 'low contrast')
if (failures.size) {
  console.error([...failures].join('\n'))
  process.exitCode = 1
}
