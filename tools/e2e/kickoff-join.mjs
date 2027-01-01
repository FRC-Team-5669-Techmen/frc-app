import assert from 'node:assert/strict'
import { IDS } from '../../src/dev/fixture/personas.js'
import { run } from './kickoff.mjs'

await run(async (open, origin) => {
  // A failed status read must not invite a second application.
  const returning = await open('pending', 1440)
  await returning.evaluate(() => {
    const fx = window.__fx
    const rpc = fx.supabase.rpc
    window.lost = true
    fx.supabase.rpc = (name, ...args) => {
      if (window.lost && name === 'my_access_request_status') fx.failNext(name)
      return rpc(name, ...args)
    }
    history.pushState({}, '', '/dashboard')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  await returning.waitForSelector('.gate-form,.gate-card [role=alert]')
  assert.equal(await returning.locator('.gate-form').count(), 0)
  await returning.evaluate(() => { window.lost = false })
  await returning.getByText('Request pending', { exact: true }).waitFor({ timeout: 20000 })
  await returning.context().close()

  const page = await open('signedout')
  const email = await page.evaluate(() => {
    const email = window.__fx.personas.pending.email
    window.__fx.db.access_requests = []
    window.__fx.save()
    return email
  })
  await page.goto(origin + '/dashboard')
  await page.locator('.login-guests input').fill(email)
  await page.locator('.login-guests button[type=submit]').click()
  await page.locator('.code-input').fill('000000')
  await page.locator('button[type=submit]').click()
  // Fixture OTP verification is a no-op. Deliver the auth event explicitly.
  await page.evaluate(() => window.__fx.setPersona('pending'))
  await page.locator('select.gate-input').selectOption('student')
  await page.locator('.gate-submit').click()
  await page.getByText('Request sent', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.__fx.db.access_requests.length), 1)
  await page.evaluate(id => {
    const fx = window.__fx
    fx.patch('profiles', { id }, { approved: true })
    fx.insert('member_roles', { member_id: id, role: 'student' })
    fx.patch('access_requests', { email: fx.personas.pending.email }, { status: 'approved' })
  }, IDS.pending)
  console.log('Approval delivered, tab stays visible')
  await page.waitForSelector('.ma-form', { timeout: 22000 })
  for (let step = 1; step <= 8; step++) {
    const title = await page.locator('.ma-progress-title').innerText()
    console.log(step, title)
    for (const input of await page.locator('.ma-form input:required, .ma-form textarea:required').all()) {
      const type = await input.getAttribute('type')
      if (type === 'checkbox') await input.check()
      else await input.fill(({ email: 'family@example.invalid', tel: '2025550101', text: 'Example Student' })[type] || 'I would like to practice building robots with the team.')
    }
    for (const s of await page.locator('.ma-form select:required').all()) {
      await s.selectOption(await s.locator('option[value=no]').count() ? 'no' : { index: 1 })
    }
    for (const chips of await page.locator('.ma-chips').all()) await chips.locator('button').first().click()
    await page.locator('.ma-submit').click()
    await page.waitForFunction(t => document.querySelector('.ma-progress-title')?.textContent !== t, title)
    if (await page.locator('.ma-submit[type=button]').count()) break
  }
  await page.locator('.ma-submit[type=button]').click()
  await page.waitForSelector('.mb-shop')
  assert.equal(await page.evaluate(id => window.__fx.db.member_applications.filter(r => r.member_id === id).length, IDS.pending), 1)
  console.log('One access request, one application, student Home')
})
