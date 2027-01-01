import { IDS } from '../../src/dev/fixture/personas.js'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { event, hour, resume, run } from './kickoff.mjs'

const log = [], errors = []
const windows = [['Kickoff', 9, 15], ['Late build', 19, 25], ['Sunday build', 35, 38]]
await run(async (open, origin) => {
  for (const width of [375, 1440]) {
    for (const role of ['pending', 'student', 'lead', 'mentor', 'admin', 'parent', 'dual']) {
      const p = await open(role, width, hour(-6))
      for (const args of windows) await event(p, ...args)
      await p.goto(origin + '/dashboard')
      await p.waitForSelector(role === 'pending' ? '.gate-title' : role === 'parent' ? '.ph-name' : '.mb-next-title')
      for (let h = -6; h <= 47; h++) {
        await p.clock.setFixedTime(hour(h))
        await resume(p)
        // Both fixture reads and the React commit must settle before sampling.
        await p.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
        const view = await p.evaluate(() => {
          const text = s => document.querySelector(s)?.textContent
          return {
            gate: text('.gate-title'), children: document.querySelectorAll('.ph-name').length,
            staff: !!text('[data-testid="mb-admin-tile"]'), jobs: !!text('.mb-role-student'),
            shop: text('.mb-shop .mb-tile-headline,.glance-shop-head'),
            detail: text('.mb-shop .mb-tile-detail,.glance-shop-detail'),
            next: text('.mb-next-title,.glance-next-title'), when: text('.mb-next-body .mb-tile-detail,.glance-next-when'),
            overflow: document.documentElement.scrollWidth > innerWidth,
          }
        })
        const sample = { role, width, h, ...view }
        log.push(sample)
        const [title, start] = windows.find(([, , end]) => h < end) ?? []
        const active = start <= h
        if (view.overflow || (role === 'pending' ? view.gate !== 'Request pending'
          : view.children !== (role === 'parent' ? 2 : 0) || view.staff !== !['student', 'parent'].includes(role)
          || view.jobs !== (role === 'student') || view.next !== title
          || view.shop !== (active ? 'Shop open' : 'Shop closed')
          || (title && view.when.startsWith('TODAY') !== (Math.floor(h / 24) === Math.floor(start / 24)))
          || (!active && view.detail.startsWith('opens') !== (Math.floor(h / 24) === Math.floor(start / 24))))) errors.push(sample)
      }
      console.log(width, role, '54 observations, cumulative failures', errors.length, errors.at(-1)?.h)
      await p.context().close()
    }
  }
  mkdirSync('artifacts/e2e', { recursive: true })
  writeFileSync('artifacts/e2e/kickoff.json', JSON.stringify(log, null, 2))
  console.log('First mismatch', errors[0])
  const p = await open('student', 375, hour(-1))
  await p.goto(origin + '/build')
  await p.waitForSelector('.bs-clock')
  for (const h of [-1, 0, 1]) {
    await p.clock.setFixedTime(hour(h))
    // At midnight the page remains in front. No focus or auth event.
    if (h === 0) await p.getByText('Build day 1 of 28').waitFor({ timeout: 18000 })
    else await resume(p)
    const clock = await p.locator('.bs-clock').innerText()
    const phase = await p.locator('.bs-phase.active').innerText()
    const tasks = await p.locator('.bs-task-title').allTextContents()
    const season = await p.evaluate(async () => (await import('/src/seasons.js')).resolveCurrentSeason(window.__fx.db.seasons))
    console.log(h, clock, phase, tasks)
    assert.equal(season.name, 'Biocore 2027')
    assert.match(phase, h < 0 ? /Before kickoff/ : /Build/)
    assert.equal(tasks.includes('Wire the practice control board'), h < 0)
  }
  for (const h of [-1, 1, 47, 48]) {
    await p.clock.setFixedTime(hour(h))
    const week = await p.evaluate(async id => (await window.__fx.supabase.rpc('member_standing', { p_member: id })).data.week, IDS.student)
    assert.equal(week.required, h < 48 ? 2 : 10)
    assert.equal(week.start, h < 48 ? '2027-01-04' : '2027-01-11')
  }
  assert.equal(errors.length, 0)
})
