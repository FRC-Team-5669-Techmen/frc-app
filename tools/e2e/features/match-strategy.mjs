/**
 * Match strategy (/strategy/:eventId, /strategy/:eventId/:matchKey, ledger
 * 0046, migration 0060). Chromium at 375 and 1440 on fixture mode. Oracles
 * come from the fixture's Blue Alliance stand-in (features/pickboard.js
 * fixtureResults, 40 of 60 played) and from the store, never from the page's
 * own arithmetic:
 *
 *  - the list shows every 5669 match in the stand-in (9), the played ones
 *    with their real W or L, the next unplayed one as Next up, and a flag on
 *    every unplayed qualification match;
 *  - a mentor draws a stroke on the field with the pointer, picks a play and
 *    types a note; the plan lands in match_strategy with that stroke;
 *  - a student sees the same plan and stroke, and 0 edit controls against the
 *    mentor's count; Riley, the drive coach, can edit and her change is
 *    version 2;
 *  - with no signal a change waits on the device and is sent when the signal
 *    comes back;
 *  - the drive team view shows our three robots with their plays, and the
 *    drawing;
 *  - a parent-only account is refused (0 matches against 9);
 *  - before 0060 the predictions still show and the page says plans are not
 *    set up yet;
 *  - no horizontal scroll, 44 px targets on the phone.
 */
import { fixtureResults } from '../../../src/dev/fixture/features/pickboard.js'
import { P } from './_util.mjs'

const EVENT = '16000000-0000-4000-8000-000000000001'
const LIST = `/strategy/${EVENT}`
const US = 5669
const ours = fixtureResults({ played: 40 }).matches.filter(m => m.teams.includes(US))
const keyOf = m => m.key.replace(/^2026cabl_/, '')
const nextUp = ours.find(m => m.alliances.red.score < 0)
const MATCH = keyOf(nextUp)
const ONE = `${LIST}/${MATCH}`
const EDIT = '[data-draw-toggle], select[data-role-for], input[data-auto-for], textarea[data-note]'

async function drag(t, from, to) {
  await t.page.locator('[data-field-pad]').scrollIntoViewIfNeeded()
  const box = await t.page.locator('[data-field-pad]').boundingBox()
  const at = p => [box.x + box.width * p[0], box.y + box.height * p[1]]
  await t.page.mouse.move(...at(from))
  await t.page.mouse.down()
  for (let i = 1; i <= 12; i++) await t.page.mouse.move(...at([from[0] + (to[0] - from[0]) * i / 12, from[1] + (to[1] - from[1]) * i / 12 + 0.08 * Math.sin(i / 2)]))
  await t.page.mouse.up()
}
const saved = async (t) => (await t.rows('match_strategy')).find(r => r.match_key === MATCH)

export default {
  async run(t) {
    let mentorControls = 0
    await t.step('the match list', async () => {
      t.as('list')
      await t.open(LIST, { persona: 'mentor', mig: 'all', reset: true, ready: '[data-match]' })
      await t.waitFor(() => document.querySelectorAll('[data-match]').length >= 9)
      await t.settle()
      const keys = await t.evaluate(() => [...document.querySelectorAll('[data-match]')].map(e => e.dataset.match))
      t.eq('every 5669 match from The Blue Alliance is listed, in order', keys, ours.map(keyOf))
      const played = ours.filter(m => m.alliances.red.score >= 0)
      const expect = played.map(m => { const c = m.alliances.red.teams.includes(US) ? 'red' : 'blue', o = c === 'red' ? 'blue' : 'red'; const a = m.alliances[c].score, b = m.alliances[o].score; return a > b ? 'W' : a < b ? 'L' : 'T' })
      const shown = await t.evaluate(keys => keys.map(k => document.querySelector(`[data-match="${k}"] .stg-res`)?.textContent ?? null), played.map(keyOf))
      t.eq('played matches show the real result', shown, expect)
      const flags = await t.evaluate(() => [...document.querySelectorAll('[data-match]')].map(e => e.dataset.flag))
      t.check('every unplayed qualification match carries a flag', flags.slice(played.length).every(f => ['must', 'swing', 'favored', 'underdog'].includes(f)) && flags.slice(0, played.length).every(f => f === ''), flags.join(','))
      t.check(`Next up is ${MATCH}`, ((await t.text('[data-next-up] h2')) ?? '').startsWith(`Q${MATCH.slice(2)}`), await t.text('[data-next-up] h2'))
      t.check('a projected rank is shown', /Projected \d+(st|nd|rd|th) of 42/.test(await t.text('[data-projected-rank]')), await t.text('[data-projected-rank]'))
      t.eq('the shared plans start empty', (await t.rows('match_strategy')).length, 0)
      await t.noHScroll()
      await t.tapTargets('.stg-btn, .stg-card-link', 'list targets are 44 px on the phone')
      await t.shot('list')
    })

    await t.step('a mentor draws and saves', async () => {
      t.as('mentor')
      await t.open(ONE, { persona: 'mentor', ready: '[data-field-pad]' })
      t.eq('the mentor may edit', await t.evaluate(() => document.querySelector('[data-strategy-match]')?.dataset.editable), 'yes')
      t.eq('six team cards', await t.count('[data-team]'), 6)
      await t.press('[data-draw-toggle]')
      await t.waitFor('[data-draw-tools]')
      t.eq('no strokes yet', await t.evaluate(() => document.querySelector('[data-field-pad]').dataset.strokes), '0')
      await drag(t, [0.12, 0.3], [0.5, 0.6])
      await t.waitFor(() => document.querySelector('[data-field-pad]')?.dataset.strokes === '1')
      const first = await t.evaluate(() => document.querySelector('select[data-role-for]').dataset.roleFor)
      await t.page.locator(`select[data-role-for="${first}"]`).selectOption('scorer')
      await t.page.locator(`input[data-auto-for="${first}"]`).fill('Two piece left')
      await t.page.locator('textarea[data-note]').fill('Fixture plan note')
      await t.waitFor(() => document.querySelector('[data-save-status]')?.dataset.saveStatus === 'saved', { timeout: 10_000 })
      await t.settle()
      const row = await saved(t)
      t.check('the plan is in match_strategy with one stroke, the play, the auto and the note',
        row && row.plan.strokes?.length === 1 && row.plan.roles?.[first] === 'scorer' && row.plan.autos?.[first] === 'Two piece left' && row.plan.note === 'Fixture plan note',
        JSON.stringify(row?.plan ?? null).slice(0, 160))
      t.check('the stroke is compact: 4 characters a point', row && /^[0-9a-z]+$/.test(row.plan.strokes[0].p) && row.plan.strokes[0].p.length % 4 === 0 && row.plan.strokes[0].r === Number(first), row?.plan?.strokes?.[0]?.p)
      mentorControls = await t.visibleCount(EDIT)
      t.check('the mentor has edit controls', mentorControls >= 7, `${mentorControls}`)
      await t.press('[data-draw-toggle]')
      await t.noHScroll()
      await t.tapTargets('.stg-wrap button, .stg-btn, .stg-wrap select, .stg-wrap input', 'plan targets are 44 px on the phone')
      await t.shot('match')
    })

    await t.step('a student reads it', async () => {
      t.as('student')
      await t.open(ONE, { persona: 'student', ready: '[data-field-pad]' })
      await t.waitFor(() => document.querySelector('[data-field-pad]')?.dataset.strokes === '1')
      t.eq('a student may not edit', await t.evaluate(() => document.querySelector('[data-strategy-match]')?.dataset.editable), 'no')
      t.eq(`0 edit controls for a student, against the mentor's ${mentorControls}`, await t.visibleCount(EDIT), 0)
      t.check('the student sees the play and the note', /Scorer/.test(await t.bodyText()) && /Fixture plan note/.test(await t.bodyText()), '')
      t.eq('and is told who can change it', await t.count('[data-readonly]'), 1)
    })

    await t.step('the drive coach edits, then edits with no signal', async () => {
      t.as('coach')
      // Riley becomes the event's drive coach here, not in the shared seed, so other specs' role counts stay put.
      await t.page.evaluate(({ e, m, by }) => window.__fx.insert('event_roles', { event_id: e, member_id: m, role: 'drive_coach', reason: 'Drive coach for the fixture event', assigned_by: by }), { e: EVENT, m: P.student2.id, by: P.mentor.id })
      await t.open(ONE, { persona: 'student2', ready: '[data-field-pad]' })
      await t.waitFor(() => document.querySelector('[data-field-pad]')?.dataset.strokes === '1')
      t.eq('Riley, the drive coach, may edit', await t.evaluate(() => document.querySelector('[data-strategy-match]')?.dataset.editable), 'yes')
      await t.press('[data-draw-toggle]')
      await t.waitFor('[data-draw-tools]')
      await t.press(t.page.getByRole('button', { name: 'Arrow' }))
      await drag(t, [0.6, 0.2], [0.85, 0.5])
      await t.waitFor(() => document.querySelector('[data-save-status]')?.dataset.saveStatus === 'saved', { timeout: 10_000 })
      await t.settle()
      let row = await saved(t)
      t.check('her arrow is saved as version 2', row?.version === 2 && row.plan.strokes.length === 2 && row.plan.strokes[1].k === 'arrow', `v${row?.version} ${row?.plan?.strokes?.length} strokes`)
      await t.context.setOffline(true)
      await t.page.locator('textarea[data-note]').fill('Changed with no signal')
      await t.waitText('Saved on this device')
      await t.page.waitForTimeout(1800)
      row = await saved(t)
      t.check('with no signal nothing is sent', row?.version === 2 && row.plan.note === 'Fixture plan note', `v${row?.version} ${row?.plan?.note}`)
      await t.context.setOffline(false)
      await t.waitFor(() => document.querySelector('[data-save-status]')?.dataset.saveStatus === 'saved', { timeout: 10_000 })
      await t.settle()
      row = await saved(t)
      t.check('back online, the waiting change is sent', row?.version === 3 && row.plan.note === 'Changed with no signal', `v${row?.version} ${row?.plan?.note}`)
    })

    await t.step('the drive team view', async () => {
      t.as('drive')
      await t.open(`${ONE}?view=drive`, { persona: 'student', ready: '[data-drive-view]' })
      await t.waitFor(() => document.querySelector('[data-field-pad]')?.dataset.strokes === '2')
      t.eq('our three robots', await t.count('[data-drive-team]'), 3)
      t.check('with the plays and the note', /Scorer/.test(await t.text('[data-drive-view]')) && /Changed with no signal/.test(await t.text('[data-drive-view]')), '')
      await t.noHScroll()
      await t.shot('drive')
    })

    await t.step('a parent is refused', async () => {
      t.as('parent')
      await t.open(LIST, { persona: 'parent', ready: '[data-strategy-refused]' })
      t.eq('0 matches for a parent-only account, against 9 for the mentor', [await t.count('[data-match]'), await t.count('[data-strategy-refused]')], [0, 1])
    })

    await t.step('before 0060', async () => {
      t.as('before-0060')
      const all = await t.evaluate(() => window.__fx.migrationNumbers)
      const without = all.filter(m => m !== '0060')
      await t.open(LIST, { persona: 'mentor', mig: without.join(','), ready: '[data-match]' })
      await t.waitFor('[data-strategy-missing]')
      t.eq('predictions still show, and the page says plans are not set up', [await t.count('[data-match]'), await t.count('[data-strategy-missing]')], [ours.length, 1])
      await t.open(LIST, { persona: 'mentor', mig: 'all', ready: '[data-match]' })
      t.eq('positive control: with 0060 the note is gone', await t.count('[data-strategy-missing]'), 0)
    })
  },
}
