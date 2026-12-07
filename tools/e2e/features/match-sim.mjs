/**
 * The match simulator (/match-sim, migration 0055, ledger 0039), Chromium at
 * 375, 1152 and 1440 on fixture mode. The expected points are worked out here
 * from the 2026 REBUILT rules (FUEL 1 in an active HUB, 0 in an inactive one;
 * AUTO LEVEL 1 15; TOWER LEVEL 2 20; fouls 5 to the other alliance), not read
 * from src/matchSim.js.
 *
 *  - before 0055: a live match still saves its FUEL totals through 0028's
 *    function, and the page says the rest waits for 0055;
 *  - a student drives a whole match with red inactive first: 4 FUEL in AUTO
 *    and an AUTO climb, 2 human player FUEL in TRANSITION while the countdown
 *    says our HUB goes inactive, 2 FUEL in SHIFT 1 that do NOT score (against
 *    3 in SHIFT 2 that do), a pass, a feed and a MINOR FOUL, then LEVEL 2;
 *    the live score, the after-screen and the saved row agree (44 points), and
 *    the driver gets one practice_field drive session;
 *  - the TELEOP drill starts at TRANSITION, not AUTO;
 *  - a parent-only account gets no pad (0 Start buttons, against 1 for the
 *    student).
 * Write-side RLS is proven by 0055_match_sim_live_rls_test.sql, not here.
 */
import { P } from './_util.mjs'

const phase = (t) => t.text('[data-testid="sim-phase"]')
const waitPhase = (t, label) => t.page.waitForFunction((l) => document.querySelector('[data-testid="sim-phase"]')?.textContent === l, label, { timeout: 15_000 })
const tapN = async (t, name, n) => { for (let i = 0; i < n; i++) await t.press(t.page.getByRole('button', { name, exact: true })) }
async function setUp(t, { from = 'Full match' } = {}) {
  await t.page.locator('.ms-setup .ba-field', { has: t.page.locator('span', { hasText: /^Driver$/ }) }).locator('select').selectOption(P.student.id)
  await t.press(t.page.locator('.ms-setup .ba-seg-opts button', { hasText: /^Red$/ }).first())
  await t.press(t.page.locator('.ms-setup fieldset', { hasText: 'HUB inactive first' }).locator('button', { hasText: /^Red$/ }))
  await t.press(t.page.locator('.ms-setup fieldset', { hasText: 'Start from' }).locator('button', { hasText: from }))
}

export default {
  async run(t) {
    await t.step('before 0055', async () => {
      t.as('mig without 0055')
      await t.open('/match-sim', { persona: 'student', mig: 'all', reset: true, ready: '.ms-setup' })
      const nums = await t.evaluate(() => window.__fx.migrationNumbers)
      await t.open('/match-sim', { persona: 'student', mig: nums.filter((n) => n !== '0055').join(','), reset: true, ready: '.ms-setup' })
      await setUp(t)
      await t.press(t.page.locator('.ms-start'))
      await t.waitFor('[data-testid="sim-points"]')
      await tapN(t, 'FUEL in our HUB', 3)
      await t.press(t.page.getByRole('button', { name: 'End now' }))
      await t.waitFor('[data-testid="sim-final-points"]')
      await t.press(t.page.locator('.ba-save'))
      await t.waitText('wait for migration 0055')
      await t.settle()
      const rows = await t.rows('sim_matches')
      t.check('the FUEL totals saved through 0028 (3 in AUTO, none of the 0055 columns)', rows.length === 1 && rows[0].auto_fuel === 3 && rows[0].hp_scored === undefined, JSON.stringify(rows[0] ?? null).slice(0, 120))
      t.eq('the old function was called, the new one only once and refused', (await t.calls()).filter((c) => c.kind === 'rpc' && /^sim_save_match/.test(c.name ?? '')).map((c) => c.name), ['sim_save_match_live', 'sim_save_match'])
    })

    await t.step('a whole live match', async () => {
      t.as('student live match')
      await t.open('/match-sim', { persona: 'student', mig: 'all', reset: true, ready: '.ms-setup' })
      t.eq('the student has one Start button', await t.count('.ms-start'), 1)
      await t.noHScroll()
      await t.tapTargets('.ms-setup button, .ms-setup select', 'setup controls at least 44px')
      await t.shot('setup')
      const drivesBefore = (await t.rows('drive_sessions')).filter((d) => d.member_id === P.student.id).length
      await setUp(t)
      await t.press(t.page.locator('.ms-start'))
      await t.waitFor('[data-testid="sim-points"]')
      t.eq('the clock starts in AUTO at 0:20', [await phase(t), await t.text('[data-testid="sim-clock"]')], ['AUTO', '0:20'])
      await t.tapTargets('.ms-tap, .ms-controls button', 'pad keys at least 44px')
      await tapN(t, 'FUEL in our HUB', 4)
      await t.press(t.page.getByRole('button', { name: /AUTO climb/ }))
      t.eq('4 AUTO FUEL and the AUTO climb: 4 + 15 = 19 points live', await t.text('[data-testid="sim-points"]'), '19')
      await t.shot('live-auto', { full: false })

      await t.advanceTime(25_000)
      await waitPhase(t, 'TRANSITION SHIFT')
      const cd = await t.text('[data-testid="sim-countdown"]')
      t.check('in TRANSITION our HUB is active and the countdown says it goes inactive (SHIFT 1, red first)', /goes inactive in \d+ s/.test(cd), cd)
      await tapN(t, 'Human player scored', 2)

      await t.advanceTime(15_000)
      await waitPhase(t, 'SHIFT 1')
      t.eq('SHIFT 1: our HUB reads INACTIVE', await t.text('[data-testid="sim-our-hub"] b'), 'INACTIVE')
      t.eq('the FUEL key says it scores nothing now', await t.text('.ms-tap-fuel small'), 'HUB INACTIVE · 0 pts')
      await tapN(t, 'FUEL in our HUB', 2)
      await t.press(t.page.getByRole('button', { name: 'Minor foul' }))
      t.eq('2 FUEL into the inactive HUB add nothing: still 19 + 2 = 21', await t.text('[data-testid="sim-points"]'), '21')
      await t.shot('live-inactive', { full: false })

      await t.advanceTime(25_000)
      await waitPhase(t, 'SHIFT 2')
      t.eq('SHIFT 2: our HUB reads ACTIVE (positive control for SHIFT 1)', await t.text('[data-testid="sim-our-hub"] b'), 'ACTIVE')
      await tapN(t, 'FUEL in our HUB', 3)
      await t.press(t.page.getByRole('button', { name: 'Robot passed FUEL' }))
      await t.press(t.page.getByRole('button', { name: 'Human player fed the robot' }))
      t.eq('3 FUEL in the active HUB score: 24', await t.text('[data-testid="sim-points"]'), '24')

      await t.advanceTime(77_000)
      await waitPhase(t, 'END GAME')
      await t.press(t.page.locator('.ms-tower button', { hasText: 'Level 2' }))
      t.eq('LEVEL 2 adds 20: 44', await t.text('[data-testid="sim-points"]'), '44')
      await t.press(t.page.getByRole('button', { name: 'End now' }))
      await t.waitFor('[data-testid="sim-final-points"]')
      t.eq('the after-screen agrees: 44', await t.text('[data-testid="sim-final-points"]'), '44')
      const table = await t.texts('[data-testid="sim-phase-table"] tbody tr')
      t.eq('the breakdown has 7 phases', table.length, 7)
      t.check('SHIFT 1 shows 0 scored and 2 wasted, SHIFT 2 3 scored, 1 fed and 1 pass', /^SHIFT1Inactive020001$/.test(table[2].replace(/\s+/g, '')) && /^SHIFT2Active300110$/.test(table[3].replace(/\s+/g, '')), `${table[2]} | ${table[3]}`)
      await t.noHScroll()
      await t.shot('after')
      await t.press(t.page.locator('.ba-save'))
      await t.waitText('Match saved, 44 points')
      await t.settle()
      const m = (await t.rows('sim_matches'))[0]
      t.check('the row: 4 + 3 FUEL, 2 wasted, HP 2 in and 1 fed, 1 minor, AUTO L1, LEVEL 2, 7 phases', m && m.auto_fuel === 4 && m.teleop_fuel === 3 && m.fuel_wasted === 2 && m.hp_scored === 2 && m.hp_fed === 1
        && m.fouls_minor === 1 && m.fouls_major === 0 && m.auto_tower === 'level1' && m.tower === 'level2' && m.phases?.length === 7 && m.driver_id === P.student.id, JSON.stringify(m ?? null).slice(0, 200))
      const drives = (await t.rows('drive_sessions')).filter((d) => d.member_id === P.student.id)
      t.check('one new practice_field drive session for Sam, linked to the match', drives.length === drivesBefore + 1 && drives.some((d) => d.id === m?.drive_session_id && d.kind === 'practice_field'), `${drivesBefore} -> ${drives.length}`)
      const rm = (await t.rows('robot_matches')).find((r) => r.sim_match_id === m?.id)
      t.check('the robot match row carries the foul and the drive session', rm?.fouls === '1 minor' && rm?.drive_session_id === m?.drive_session_id, JSON.stringify({ f: rm?.fouls, d: rm?.drive_session_id }))
      await t.waitFor('[data-testid="sim-trends"]')
      t.eq('the trends draw from the saved match: 4 charts', await t.count('[data-testid="sim-trends"] figure'), 4)
      await t.noHScroll()
      await t.shot('history')
    })

    await t.step('TELEOP drill', async () => {
      t.as('start from TELEOP')
      await t.open('/match-sim', { persona: 'student', mig: 'all', reset: true, ready: '.ms-setup' })
      await setUp(t, { from: 'TELEOP' })
      await t.press(t.page.locator('.ms-start'))
      await t.waitFor('[data-testid="sim-points"]')
      t.eq('the drill starts at TRANSITION on the TELEOP clock (2:20)', [await phase(t), await t.text('[data-testid="sim-clock"]')], ['TRANSITION SHIFT', '2:20'])
      await t.press(t.page.getByRole('button', { name: 'Abandon' }))
      await t.waitFor('.ms-setup')
    })

    await t.step('parent-only', async () => {
      t.as('parent')
      await t.open('/match-sim', { persona: 'parent', mig: 'all', reset: true, ready: '.ba-wrap' })
      t.eq('a parent-only account gets no Start button (0, against 1 for the student)', await t.count('.ms-start'), 0)
      await t.waitText('for students and staff')
    })
  },
}
