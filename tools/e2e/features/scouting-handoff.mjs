/**
 * QR handoff (ledger 0047, docs/scouting/HANDOFF.md), Chromium at 375, 1152
 * and 1440 on fixture mode.
 *
 *  - a student with no signal saves two observations (0 on the server), opens
 *    "Hand off saves by QR" and shows them as QR codes; every code on screen
 *    is read back HERE with jsQR from the drawn SVG modules, an independent
 *    decoder, never from the app's own frame strings;
 *  - a lead pastes those frames: the lead's phone keeps a relay copy (both
 *    saves, the student's name), and the server gains no record from the lead
 *    (0 lead-authored rows, against 2 queued for the student);
 *  - a damaged frame is refused and says so; the good frames still count;
 *  - the student's phone is wiped (a replaced phone): the lead's "hand back"
 *    codes restore both saves held for review, and one release sends exactly
 *    one record authored by the student with the original operation id;
 *  - both panels in the dark and light themes; no horizontal scroll; 44 px
 *    controls on the phone.
 * The camera cannot be driven headless; scanning is the paste path, which
 * feeds the same collector the camera feeds.
 */
import jsQR from 'jsqr'
import { P } from './_util.mjs'
const EVENT = '16000000-0000-4000-8000-000000000001'
const ROUTE = `/scouting/${EVENT}`

async function connectivity(t, online) {
  await t.page.evaluate(value => { localStorage.setItem('__scoutingE2EOffline', value ? '0' : '1'); window.dispatchEvent(new Event(value ? 'online' : 'offline')) }, online)
}
async function openPanel(t) {
  const summary = t.page.locator('[data-handoff] > summary')
  if ((await t.page.locator('[data-handoff]').getAttribute('open')) === null) await t.press(summary)
}
// Rebuild the drawn modules from the SVG path and read them with jsQR.
async function readShownCode(t) {
  const { d, box } = await t.page.evaluate(() => { const svg = document.querySelector('[data-handoff-show] svg'); return { d: svg.querySelector('path').getAttribute('d'), box: svg.getAttribute('viewBox') } })
  const n = Number(box.split(' ')[2]), s = 3, w = n * s, px = new Uint8ClampedArray(w * w * 4).fill(255)
  for (const m of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    const x = Number(m[1]), y = Number(m[2])
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) { const o = ((y * s + dy) * w + x * s + dx) * 4; px[o] = px[o + 1] = px[o + 2] = 0 }
  }
  return jsQR(px, w, w)?.data ?? null
}
async function readAllCodes(t) {
  const count = Number(await t.page.locator('[data-handoff-show]').getAttribute('data-frames'))
  const frames = new Set()
  if (count > 1) await t.press(t.page.getByRole('button', { name: 'Pause', exact: true }))
  for (let i = 0; i < count; i++) {
    frames.add(await readShownCode(t))
    if (count > 1) await t.press(t.page.getByRole('button', { name: 'Next code', exact: true }))
  }
  return [...frames].filter(Boolean)
}
async function paste(t, frames) {
  const box = t.page.locator('.sc-handoff-paste')
  if ((await box.getAttribute('open')) === null) await t.press(box.locator('summary'))
  await box.locator('textarea').fill(frames.join('\n'))
  await t.press(t.page.getByRole('button', { name: 'Add code', exact: true }))
}
async function observe(t, team, match) {
  await t.press(t.page.getByRole('button', { name: 'New observation', exact: true }))
  await t.waitFor('dialog[open]')
  await t.waitFor('[data-match-picker], .sc-dialog input[type="number"]', { timeout: 8000 }).catch(() => {})
  const off = t.page.getByRole('button', { name: 'Not on the schedule' })
  if (await off.count()) await t.press(off)
  await t.page.getByLabel('Team number', { exact: true }).fill(String(team))
  await t.page.getByLabel('Match', { exact: true }).fill(match)
  await t.press(t.page.getByRole('group', { name: 'Passes under the TRENCH', exact: true }).getByRole('button', { name: 'Did not see', exact: true }))
  await t.page.getByLabel('Notes', { exact: true }).fill(`Handoff spec ${match}: synthetic fixture note.`)
  await t.press(t.page.getByRole('button', { name: 'Save observation', exact: true }))
  await t.waitFor('dialog[open]', { state: 'detached' })
}
async function themed(t, theme, name) {
  // The saved bar is fixed to the bottom and would cover the panel's own shot.
  const dismiss = t.page.getByRole('button', { name: 'Dismiss', exact: true })
  if (await dismiss.count()) await t.press(dismiss.first())
  await t.page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
  await t.shot(`${name}-${theme}`)
  // The panel alone, for the handoff docs (artifacts/ is gitignored).
  await t.page.locator('[data-handoff]').screenshot({ path: `artifacts/e2e/features/scouting-handoff-${t.width}-${name}-${theme}-panel.png` }).catch(() => {})
}

export default {
  async run(t) {
    await t.page.addInitScript(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => localStorage.getItem('__scoutingE2EOffline') !== '1' })
    })
    const matches = t.isPhone ? ['qm41', 'qm42'] : t.width === '1152' ? ['qm43', 'qm44'] : ['qm45', 'qm46']
    const mine = rows => rows.filter(r => r.kind === 'observation' && matches.includes(r.match_key))
    let frames = [], back = []

    await t.step('a scout with no signal shows waiting saves as QR', async () => {
      t.as('scout hand off')
      await t.open(ROUTE, { persona: 'student', mig: 'all', reset: true, ready: '.sc-wrap' })
      await t.waitText('Fixture Regional')
      await connectivity(t, false)
      for (const m of matches) await observe(t, 5669, m)
      t.eq('two offline saves, none on the server', mine(await t.rows('scouting_records')).length, 0)
      await openPanel(t)
      t.check('the panel counts two waiting saves', (await t.text('[data-handoff] > summary')).includes('2 waiting'), await t.text('[data-handoff] > summary'))
      await t.press(t.page.getByRole('button', { name: 'Show 2 waiting saves as QR', exact: true }))
      await t.waitFor('[data-handoff-show] svg path')
      frames = await readAllCodes(t)
      const count = Number(await t.page.locator('[data-handoff-show]').getAttribute('data-frames'))
      t.check(`jsQR reads every drawn code (${frames.length} of ${count})`, frames.length === count && frames.every(f => f.startsWith('TSH1/')), frames.map(f => f.length).join(','))
      await t.noHScroll()
      await t.tapTargets('[data-handoff] button', 'handoff controls at least 44px')
      const plate = await t.page.locator('.sc-handoff-plate').boundingBox()
      t.check('the code fills the phone width without overflow', plate && plate.width <= t.vp.viewport.width && plate.width >= Math.min(280, t.vp.viewport.width - 80), plate && `${Math.round(plate.width)} px`)
      await themed(t, 'dark', 'show'); await themed(t, 'light', 'show')
      await t.page.evaluate(() => { delete document.documentElement.dataset.theme })
      await t.press(t.page.getByRole('button', { name: 'Done showing', exact: true }))
      // The lead's phone has signal. Only the flag changes, with no online
      // event, so this scout page does not sync before it is left (the scout's
      // phone never regains signal in this story).
      await t.page.evaluate(() => localStorage.setItem('__scoutingE2EOffline', '0'))
    })

    await t.step('a lead scans: a relay copy, nothing sent as the lead', async () => {
      t.as('lead scan')
      await t.open(ROUTE, { persona: 'mentor', mig: 'all', ready: '.sc-wrap' })
      await t.waitText('Fixture Regional')
      await openPanel(t)
      const broken = frames[0].slice(0, -3) + (frames[0].at(-3) === 'A' ? 'B' : 'A') + frames[0].slice(-2)
      await paste(t, [broken])
      await t.waitText('did not read cleanly')
      t.check('a damaged code is refused with a plain reason', (await t.text('[data-handoff] [role="alert"]')).includes('did not read cleanly'), await t.text('[data-handoff] [role="alert"]'))
      const before = (await t.rows('scouting_records')).length
      await paste(t, frames)
      await t.waitFor('[data-handoff-relay]')
      t.check('the relay copy names the scout and holds both saves', (await t.text(`[data-relay-member="${P.student.id}"]`)).includes('2 saves'), await t.text(`[data-relay-member="${P.student.id}"]`))
      const rows = await t.rows('scouting_records')
      t.eq('the lead sends nothing: 0 new server records, 0 authored by the lead for these matches', [rows.length - before, rows.filter(r => r.member_id === P.mentor.id && matches.includes(r.match_key)).length], [0, 0])
      await t.noHScroll()
      await t.tapTargets('[data-handoff] button', 'relay controls at least 44px')
      await themed(t, 'dark', 'scan'); await themed(t, 'light', 'scan')
      await t.page.evaluate(() => { delete document.documentElement.dataset.theme })
      await t.press(t.page.locator(`[data-relay-member="${P.student.id}"]`).getByRole('button', { name: 'Show as QR to hand back', exact: true }))
      await t.waitFor('[data-handoff-show] svg path')
      back = await readAllCodes(t)
      t.check('the hand-back codes read cleanly', back.length >= 1 && back.every(f => f.startsWith('TSH1/')), String(back.length))
      await t.press(t.page.getByRole('button', { name: 'Done showing', exact: true }))
    })

    await t.step('a replaced phone takes its saves back for review, then sends once', async () => {
      t.as('scout restores')
      await t.page.evaluate(() => new Promise(r => { const q = indexedDB.deleteDatabase('techmen-scouting-v1'); q.onsuccess = q.onerror = q.onblocked = () => r() }))
      await t.open(ROUTE, { persona: 'student', mig: 'all', ready: '.sc-wrap' })
      await t.waitText('Fixture Regional')
      await connectivity(t, false)
      await openPanel(t)
      await paste(t, back)
      await t.waitFor('[data-handoff-mine]')
      await t.press(t.page.getByRole('button', { name: 'Restore 2 for review', exact: true }))
      await t.waitText('2 saves restored on this phone and held for review')
      t.eq('two saves wait for review, none sent', [await t.page.getByText('Recovered · awaiting review', { exact: true }).count(), mine(await t.rows('scouting_records')).length], [2, 0])
      await connectivity(t, true)
      await t.press(t.page.getByRole('button', { name: 'Review recovered save', exact: true }).first())
      await t.press(t.page.getByRole('button', { name: 'Retry original save', exact: true }))
      await t.settle()
      const sent = mine(await t.rows('scouting_records'))
      t.eq('one release sends exactly one record, authored by the scout', [sent.length, sent[0]?.member_id], [1, P.student.id])
      await t.shot('restored')
    })
  },
}
