/**
 * The quiet school network check on /signouts (migration 0070:
 * src/CheckinNetwork.jsx, the fixture port in src/dev/fixture/features/checkinnetwork.js).
 *
 *  - a mentor names the school network in one tap; before it, no names;
 *  - after it, each day names who was off the network and out of how many, and
 *    a day when most phones were off it says so;
 *  - a student who approves sign-outs opens the same page and sees none of it;
 *  - before 0070 the page is unchanged; a failed load says so.
 * Who may read, and what a scan stores, is the SQL's: 0070_checkin_network_rls_test.sql.
 */
const panel = '[data-checkin-network]'

export async function run(t) {
  t.as('0070 · a mentor')
  await t.open('/signouts', { persona: 'mentor', mig: 'all', reset: true, ready: panel })
  await t.settle()
  t.eq('no network yet: one button, 0 days', [await t.count(`${panel} [data-school-network]`), await t.count(`${panel} [data-day]`)], [1, 0])
  await t.tapTargets(`${panel} [data-school-network]`, 'the network button is at least 44px')
  await t.page.locator(panel).scrollIntoViewIfNeeded()
  await t.shot('setup')
  await t.press('[data-school-network]')
  await t.waitFor(`${panel} [data-day]`)
  await t.settle()
  const text = await t.text(panel)
  t.eq('one tap: 2 days, 1 network, no setup button left', [await t.count(`${panel} [data-day]`), (await t.rows('school_networks')).length, await t.count(`${panel} .sop-btn-primary`)], [2, 1, 0])
  t.check('a day names who and out of how many', /1 of 9/.test(text) && /2 of 3/.test(text), text)
  t.eq('only the day most phones were off it carries the caution', [(text.match(/Most phones were off it/g) ?? []).length], [1])
  t.check('it says cellular data looks the same', text.includes('Cellular data shows up here too'), text)
  await t.noHScroll()
  await t.page.locator(panel).scrollIntoViewIfNeeded()
  await t.shot('flags')

  t.as('0070 · a student who approves sign-outs')
  await t.open('/signouts', { persona: 'student2', mig: 'all', ready: '.sop-title' })
  await t.settle()
  t.eq('the page is theirs, the network panel is not (1 for the mentor)', [await t.count('.sop-card') > 0, await t.count(panel)], [true, 0])

  t.as('before 0070')
  await t.open('/signouts', { persona: 'mentor', mig: Array.from({ length: 69 }, (_, i) => String(i + 1).padStart(4, '0')).join(','), reset: true, ready: '.sop-card' })
  await t.settle()
  t.eq('no panel, and the rest of the page stands', [await t.count(panel), await t.count('.sop-card') > 0], [0, true])
}
