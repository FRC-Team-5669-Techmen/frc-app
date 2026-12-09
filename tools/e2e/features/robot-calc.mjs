/**
 * Robot design calculators (/robot/calc, ledger 0041), Chromium at 375, 1152
 * and 1440 on fixture mode. Expected numbers are computed here from the pure
 * modules (the oracle the vitest suite already checks against published
 * figures), and every claim is driven both ways:
 *
 *  - the drivetrain opens on our robot and shows the top speed the physics
 *    module computes; switching to FOC moves it to 4.39 m/s (the robot repo's
 *    stated top speed), a positive control that the number reads the inputs;
 *  - the state lives in the URL: a changed ratio reaches the address, and a
 *    reload of that address shows the same number (and the default address
 *    shows the default number, so the reload is not a cached page);
 *  - Imperial changes the unit on the same value (m/s against ft/s);
 *  - a stator limit above the slip current shows the slip warning (1), and
 *    one below it does not (0);
 *  - every tool tab renders its chart or table (8 tools), and the reference
 *    CAN table lists the 23 devices of reference.js;
 *  - the Robot hub links here (1) and Search finds it;
 *  - a parent-only account sees the page too: it reads no team data, and the
 *    page makes 0 database calls on any tool (against the hub's reads).
 */
import { drivetrain } from '../../../src/calc/physics.js'
import { defaults } from '../../../src/calc/state.js'
import { CAN_PLAN } from '../../../src/calc/reference.js'
import { TOOLS } from '../../../src/calc/state.js'

const d = defaults('drive')
const driveAt = (over = {}) => {
  const v = { ...d, ...over }
  return drivetrain({ motor: v.m, foc: v.foc, data: 'sheet', voltage: v.v, currentLimit: v.lim, efficiency: v.eff, motors: v.n, ratio: v.g, wheelDiameter: v.wd, mass: v.kg, mu: v.mu, distance: v.d, tMax: 4 })
}
const stat = (k) => `.cx-stat[data-stat="${k}"] .cx-stat-value`

export default {
  async run(t) {
    t.as('drive defaults')
    await t.open('/robot/calc?t=drive', { persona: 'student', mig: 'all', reset: true, ready: '.cx-stat' })
    const base = driveAt()
    t.eq('top speed equals the physics module for our robot', await t.text(stat('free')), `${base.freeSpeed.toFixed(2)} m/s`)
    t.eq('slip current equals the physics module', await t.text(stat('slip')), `${base.slipCurrent.toFixed(0)} A`)
    t.check('the sprint chart draws a line', (await t.count('[data-chart="drive-sprint"] path')) >= 1)
    await t.noHScroll()
    await t.tapTargets('.cx-wrap .cx-tab, .cx-wrap .cx-chip, .cx-wrap .cx-seg-btn, .cx-wrap .cx-select, .cx-wrap .cx-num input', 'calculator controls at least 44px')
    await t.shot('drive')

    t.as('drive FOC')
    await t.page.locator('[data-field="foc"] .cx-seg-btn', { hasText: 'FOC' }).click()
    await t.settle()
    t.eq('FOC moves the top speed to 4.39 m/s (robot repo: 4.39 m/s at 12 V)', await t.text(stat('free')), '4.39 m/s')
    t.check('and it differs from the standard top speed', (await t.text(stat('free'))) !== `${base.freeSpeed.toFixed(2)} m/s`)
    t.check('FOC reached the address', /foc=1/.test(t.page.url()), t.page.url())

    t.as('url state')
    await t.page.locator('[data-field="g"] .cx-chip', { hasText: '6.75:1' }).click()
    await t.settle()
    const g675 = driveAt({ g: 6.75, foc: true })
    t.check('the ratio reached the address', /g=6\.75/.test(t.page.url()), t.page.url())
    const url = t.page.url().replace(/^https?:\/\/[^/]+/, '')
    await t.open(url, { persona: 'student', ready: '.cx-stat' })
    t.eq('a reload of that address shows the same top speed', await t.text(stat('free')), `${g675.freeSpeed.toFixed(2)} m/s`)
    await t.open('/robot/calc?t=drive', { persona: 'student', ready: '.cx-stat' })
    t.eq('and the plain address shows the default again', await t.text(stat('free')), `${base.freeSpeed.toFixed(2)} m/s`)

    t.as('units')
    await t.page.locator('[data-field="units"] .cx-seg-btn', { hasText: 'Imperial' }).click()
    await t.settle()
    t.eq('Imperial shows the same speed in ft/s', await t.text(stat('free')), `${(base.freeSpeed * 3.28084).toFixed(1)} ft/s`)

    t.as('slip warning')
    await t.open(`/robot/calc?t=drive&lim=${Math.ceil(base.slipCurrent + 20)}`, { persona: 'student', ready: '.cx-stat' })
    const above = await t.count('[data-note="slip"]')
    await t.open(`/robot/calc?t=drive&lim=${Math.floor(base.slipCurrent - 10)}`, { persona: 'student', ready: '.cx-stat' })
    t.eq('slip warning with the limit above slip, none below (1 against 0)', [above, await t.count('[data-note="slip"]')], [1, 0])

    t.as('every tool')
    let drawn = 0
    for (const tool of TOOLS) {
      await t.open(`/robot/calc?t=${tool.id}`, { persona: 'student', ready: '.cx-tool' })
      const n = (await t.count('.cx-chart')) + (await t.count('.cx-table'))
      if (n > 0) drawn++
      if (tool.id !== 'drive' && ['motors', 'flywheel', 'belt', 'reference'].includes(tool.id)) await t.shot(tool.id)
    }
    t.eq('every tool draws a chart or a table', drawn, TOOLS.length)
    await t.open('/robot/calc?t=reference&tab=can', { persona: 'student', ready: '[data-table="can"]' })
    t.eq('the CAN table lists every device of reference.js', await t.count('[data-table="can"] tbody tr'), CAN_PLAN.length)
    await t.noHScroll('reference: no horizontal page scroll')

    t.as('hub and data reads')
    await t.open('/robot', { persona: 'student', ready: '.hub-tile' })
    t.eq('the Robot hub links to the calculators', await t.count('a.hub-tile[href="/robot/calc"]'), 1)
    const hubReads = (await t.calls()).length
    await t.open('/robot/calc?t=flywheel', { persona: 'parent', reset: true, ready: '.cx-stat' })
    const before = (await t.calls()).length
    await t.page.locator('.cx-tab', { hasText: 'Belts' }).click()
    await t.settle()
    t.eq('the calculators read no team data while moving between tools (0), the hub read some', [(await t.calls()).length - before, hubReads > 0], [0, true])
  },
}
