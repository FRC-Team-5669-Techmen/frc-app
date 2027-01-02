// Item 1, codex-frc-direction, and the FLL paths of 0069. Real routes, fictional people, both themes.
// SQL guards are proved independently in 0046 and its permissive mutants.
import { P } from './_util.mjs'
import { measureLayout, layoutChecks } from '../layout.mjs'
const events = async t => (await t.rows('attendance_events')).filter(e => e.user_id === P.student.id)
const requests = async t => (await t.rows('signout_requests')).filter(r => r.member_id === P.student.id)
async function geometry(t, label) {
  await t.settle()
  const m = await measureLayout(t.page)
  t.check(`${label}: real content and bounded geometry`, Object.values(layoutChecks(m)).every(Boolean), JSON.stringify(m))
  await t.shot(label)
}
async function note(t, value) {
  await t.page.fill('.so-note', value)
  if (await t.count('.so-check input')) await t.page.check('.so-check input')
  await t.press('.so-submit')
}
const FLL = '/checkin-volunteer?loc=fll-room'
const SHOP = '/checkin?loc=shop-main'
const as = { persona: 'student', mig: 'all' }
// The write lands and its answer is lost, once: what weak Wi-Fi does.
const dropAnswer = (t, name) => t.evaluate((fn) => {
  const sb = window.__fx.supabase, rpc = sb.rpc
  sb.rpc = (n, args) => {
    if (n !== fn) return rpc.call(sb, n, args)
    sb.rpc = rpc
    return Promise.resolve(rpc.call(sb, n, args)).then(() => ({ data: null, error: { message: 'TypeError: Failed to fetch', code: '' } }))
  }
}, name)
// The same for the direct insert the fixture makes (it has no attendance_record).
const dropInsert = (t) => t.evaluate(() => {
  const sb = window.__fx.supabase, from = sb.from
  sb.from = (table) => {
    const q = from.call(sb, table)
    if (table !== 'attendance_events') return q
    const insert = q.insert
    q.insert = function (...a) {
      sb.from = from
      return Promise.resolve(insert.apply(this, a)).then(() => ({ data: null, error: { message: 'TypeError: Failed to fetch', code: '' } }))
    }
    return q
  }
})
const tail = (rows, n) => rows.slice(-n).map(e => `${e.type}:${e.category ?? 'build'}`)

export async function run(t) {
  t.expectedConsole.push(/Failed to fetch/i)
  for (const theme of ['dark', 'light']) {
    await t.context.addInitScript(value => localStorage.setItem('techmen:theme', value), theme)
    await t.advanceTime(2 * 60000)
    t.as(`${theme}: FRC to FLL in one step`)
    await t.open(FLL, { ...as, reset: true, ready: '.checkin-wrap h1' })
    await t.settle()
    const before = (await events(t)).length
    t.eq('FRC hours open at the FLL tag: a note and one switch button, never a refusal',
      [await t.count('.checkin-switch'), await t.count('.so-submit'), await t.text('.so-submit')], [1, 1, 'Switch to FLL'])
    t.eq('looking writes nothing', [(await events(t)).length, (await requests(t)).length], [before, 0])
    t.eq('theme paints correctly', await t.evaluate(() => document.documentElement.dataset.theme), theme)
    await t.tapTargets('.so-submit', 'the switch button is at least 44px')
    await geometry(t, `${theme}-switch`)
    await t.press('.so-submit')
    t.eq('an empty note is refused without a write', [(await events(t)).length, await t.count('.so-problem')], [before, 1])
    await note(t, 'Assembled the intake and tested wiring')
    await t.waitFor('.checkin-success')
    let rows = await events(t)
    t.eq('one step ends FRC with the note and starts FLL', [rows.length - before, tail(rows, 2), rows.at(-2).note], [2, ['out:build', 'in:volunteer'], 'Assembled the intake and tested wiring'])
    await geometry(t, `${theme}-switched`)

    t.as(`${theme}: FLL back to FRC at the shop tag`)
    await t.advanceTime(2 * 60000)
    await t.open(SHOP, { ...as, ready: '.so-form' })
    t.eq('the shop tag names the FLL session and signs out of it directly', [await t.text('.so-submit'), (await t.text('.checkin-status')).startsWith('FLL since')], ['Sign out of FLL', true])
    await geometry(t, `${theme}-shop-fll`)
    await note(t, 'Coached an FLL attachment test')
    await t.waitFor('.checkin-checkout')
    rows = await events(t)
    t.eq('FLL ends with its note and asks nobody', [rows.length - before, rows.at(-1).type, rows.at(-1).note, (await requests(t)).filter(r => r.status === 'pending').length], [3, 'out', 'Coached an FLL attachment test', 0])
    await geometry(t, `${theme}-fll-out`)
    await t.press('[data-start-frc]')
    await t.waitFor(() => /Tap to confirm your check-in/.test(document.body.innerText))
    await t.advanceTime(1000) // the test clock is frozen; two taps never share a millisecond
    await t.press('.checkin-wrap button')
    await t.waitFor('.checkin-success')
    t.eq('Start FRC hours opens a build session', tail(await events(t), 1), ['in:build'])

    t.as(`${theme}: leaving FRC still needs approval; the FLL tag works while it waits`)
    await t.advanceTime(2 * 60000)
    await t.open(SHOP, { ...as, ready: '.so-form' })
    await note(t, 'Swept the shop and labeled bins')
    await t.waitFor('.checkin-pending')
    let n = (await events(t)).length
    t.eq('a build sign-out waits for a mentor and closes nothing', (await requests(t)).filter(r => r.status === 'pending').length, 1)
    await geometry(t, `${theme}-pending`)
    await t.advanceTime(2 * 60000)
    await t.open(FLL, { ...as, ready: '.checkin-switch .so-form' })
    t.eq('the waiting note carries over', await t.evaluate(() => document.querySelector('.so-note').value), 'Swept the shop and labeled bins')
    await dropAnswer(t, 'switch_to_fll')
    await t.press('.so-submit')
    await t.waitFor('.checkin-success')
    rows = await events(t)
    t.eq('a switch whose answer is lost shows the truth, written once', [rows.length - n, tail(rows, 2), (await requests(t)).filter(r => r.status === 'pending').length], [2, ['out:build', 'in:volunteer'], 0])

    t.as(`${theme}: FLL sign-out whose answer is lost`)
    await t.advanceTime(2 * 60000)
    await t.open(FLL, { ...as, ready: '.so-form' })
    n = (await events(t)).length
    await dropInsert(t)
    await note(t, 'Helped a team with their run')
    await t.waitFor('.checkin-checkout')
    rows = await events(t)
    t.eq('the receipt shows, and there is one sign-out', [rows.length - n, rows.at(-1).type, rows.at(-1).note], [1, 'out', 'Helped a team with their run'])

    t.as(`${theme}: the other door, seconds later`)
    await t.open(SHOP, { ...as, ready: '.checkin-wrap h1' })
    await t.waitFor(() => /Tap to confirm your check-in/.test(document.body.innerText))
    await t.open(FLL, { ...as, ready: '.checkin-duplicate' })
    t.eq('the same door twice is still one tap (control)', await t.count('.checkin-duplicate'), 1)

    t.as(`${theme}: a mentor approves a build sign-out in one tap`)
    await t.advanceTime(2 * 60000)
    await t.open(SHOP, { ...as, ready: '.checkin-wrap button' })
    await t.press('.checkin-wrap button')
    await t.waitFor('.checkin-success')
    await t.advanceTime(2 * 60000)
    await t.open(SHOP, { ...as, ready: '.so-form' })
    await note(t, 'Tested the gearbox')
    await t.waitFor('.checkin-pending')
    n = (await events(t)).length
    await t.open('/signouts', { persona: 'mentor', mig: 'all', ready: '.sop-row' })
    t.eq('the waiting name is a one-tap approval button', await t.count('button.sop-name'), 1)
    await t.tapTargets('button.sop-name', 'the name is at least 44px')
    await geometry(t, `${theme}-queue`)
    await t.press('button.sop-name')
    await t.waitFor(() => !document.querySelector('.sop-row'))
    rows = await events(t)
    t.eq('one name tap writes exactly one OUT with the work note', [rows.length - n, rows.at(-1)?.type, rows.at(-1)?.note], [1, 'out', 'Tested the gearbox'])
  }
}
