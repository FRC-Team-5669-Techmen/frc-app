/**
 * The build season page (/build, migration 0057, ledger 0043) on fixture mode.
 *
 *  - before 0057: the not-set-up line, and the role guide still shows all 15 roles;
 *  - a student sees the season clock, both robots, their own part (the
 *    bumper bracket on robot B) and their lead area first, with no address on
 *    the page; another student sees none of it (0 against 1);
 *  - every role's live weeks from the task board (0062, ledger 0048) show on
 *    its card with their state, and a role with none keeps its guide steps;
 *  - the phase tabs swap every role's steps; every link is 44px on a phone.
 * The read rule (addresses stripped, mine by email) is proven by
 * 0057_build_mirror_rls_test.sql, not here.
 */
const BEFORE = '0001,0002,0003,0004,0005,0006,0007,0008,0009,0010,0011,0012,0013,0014,0015,0016,0017,0018,0019,0020,0021,0022,0023,0024,0025,0026,0027,0028,0029,0030,0031,0032,0033,0034,0035,0036,0037,0038,0040,0041,0042,0043,0044,0045,0046,0047,0048,0049,0050,0051,0052'

export default {
  async run(t) {
    await t.step('before 0057', async () => {
      t.as('mig without 0057')
      await t.open('/build', { persona: 'student', mig: BEFORE, reset: true, ready: '[data-testid="build-roles"]' })
      await t.waitText('not set up yet')
      t.eq('the not-set-up line, no season', await t.count('[data-testid="build-season"]'), 0)
      t.eq('all 15 roles still show', await t.count('.bs-role'), 15)
    })

    t.as('student with work')
    await t.open('/build', { persona: 'student', mig: 'all', reset: true, ready: '[data-testid="build-season"]' })
    t.check('the clock counts down to kickoff', (await t.text('[data-testid="build-clock"]')).startsWith('Kickoff in'))
    t.eq('both robots', await t.count('.bs-robot'), 2)
    const mine = await t.text('[data-testid="build-mine"]')
    t.check('their own part is listed', mine.includes('5669-27-DT-0102') && mine.includes('robot B'), mine)
    t.check('their lead area is named', mine.includes('You lead Electrical'), mine)
    t.eq('their role comes first', await t.page.locator('.bs-role').first().getAttribute('data-role'), 'electrical')
    t.check('no address anywhere on the page', !(await t.text('main')).includes('@'))
    const plan = t.page.locator('.bs-role[data-role="electrical"] [data-testid="build-role-plan"]')
    t.eq('their role shows its live weeks from the task board', await plan.locator('.bs-task').count(), 2)
    t.eq('one done, one doing', JSON.stringify(await plan.locator('.bs-task').evaluateAll((els) => els.map((e) => e.dataset.state).sort())), '["doing","done"]')
    t.check('the task number shows', (await plan.textContent()).includes('#7'))
    t.eq('a role with no live items keeps its guide steps', await t.count('.bs-role[data-role="strategy"] [data-testid="build-role-plan"]'), 0)
    t.eq('positive: the captain\'s unposted item shows', await t.count('.bs-role[data-role="captain"] .bs-task[data-state="unposted"]'), 1)
    await t.shot('student')

    const before = await t.text('.bs-role[data-role="captain"] .bs-steps')
    await t.press(t.page.locator('.bs-phase', { hasText: 'Competition' }))
    const after = await t.text('.bs-role[data-role="captain"] .bs-steps')
    t.check('a phase tab swaps the steps', before !== after && after.includes('role board'), after)

    if (String(t.width).startsWith('375')) {
      const small = await t.page.$$eval('.bs-link, .bs-phase', (els) => els.filter((e) => e.getBoundingClientRect().height < 44).length)
      t.eq('every link and phase tab is at least 44px on a phone', small, 0)
    }

    t.as('another student')
    await t.open('/build', { persona: 'student2', mig: 'all', reset: true, ready: '[data-testid="build-season"]' })
    t.eq('no parts of someone else listed', await t.count('[data-testid="build-mine"] .bs-list li'), 0)
    t.eq('no lead tag', await t.count('.bs-role-mine'), 0)
  },
}
