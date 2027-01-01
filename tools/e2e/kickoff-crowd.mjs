import assert from 'node:assert/strict'
import { run, hour, event } from './kickoff.mjs'

const count = Number(process.argv[2] || 60)
const failures = []
await run(async (open) => {
  async function walk(i) {
    const page = await open(['student', 'parent', 'lead', 'mentor', 'admin', 'dual'][i % 6], 375, new Date(+hour(8) + i * 4800))
    try {
      await event(page, 'Kickoff', 9, 15)
      await page.evaluate(i => {
        const fx = window.__fx
        fx.setLatency(120 + i % 4 * 70)
        fx.patch('profiles', { id: fx.personas[fx.persona].id }, { full_name: 'Fixture Person ' + i })
        // Interrupt reads after the fixture has built the query, before delivery.
        const from = fx.supabase.from
        fx.supabase.from = table => {
          const q = from(table)
          if (table === window.drop) q.then = (resolve, reject) => new Promise(done =>
            setTimeout(() => done({ data: null, error: { message: 'Failed to fetch' } }), fx.latency)).then(resolve, reject)
          return q
        }
      }, i)
      async function visit(path, drop, selector, bad) {
        await page.evaluate(({ path, drop }) => {
          window.drop = drop
          if (drop === 'admin_get_members') {
            window.__fx.failNext(drop)
            window.__fx.failNext(drop) // also fail StrictMode's second mount
          }
          history.pushState({}, '', path)
          dispatchEvent(new PopStateEvent('popstate'))
        }, { path, drop })
        await page.waitForSelector(selector, { timeout: 30000 })
        const text = await page.locator('body').innerText()
        const healthy = path === '/roster' ? /[1-9]\d* members/i.test(text) : text.includes('Kickoff')
        const warned = /failed|could not|unavailable|try again/i.test(text) && !bad.test(text)
        if (drop ? !warned : !healthy) {
          failures.push([i, path, drop, text.slice(0, 70)])
        }
      }
      const drop = i % 5
      await visit('/dashboard', drop === 0 && 'events', '.mb-next-title,.mb-next-none,.glance-next-title,.glance-next-none,.mb-next [role=alert],.glance [role=alert]', /No upcoming events|Shop closed/i)
      await visit('/schedule', [null, 'events', 'event_signups', 'tasks'][drop], '.sch-event-title,.sch-error,.sch-empty', /No upcoming events/i)
      await visit('/rosters', drop === 2 ? 'events' : drop === 3 ? 'event_rosters' : null, '.st-roster-index,.st-title', /No competitions|Not posted/i)
      if (i % 6 === 4) await visit('/roster', i % 12 === 4 && 'admin_get_members', '.roster-page-error,.roster-count', /No members match|\b0 members/i)
      const writes = await page.evaluate(() => window.__fx.calls.filter(c =>
        (c.kind === 'rpc' && /^(schedule_|event_rsvp|event_set_response|event_clear_response)/.test(c.name)) ||
        (['events', 'event_signups', 'event_rosters'].includes(c.table) && c.kind !== 'select')))
      assert.deepEqual(writes, [])
    } finally { await page.context().close() }
  }
  for (let n = 0; n < count; n += 6) {
    await Promise.all(Array.from({ length: Math.min(count - n, 6) }, (_, i) => walk(n + i)))
    console.log(n + 6, 'people, mismatches', failures.length)
  }
  console.log(failures.slice(0, 7))
  assert.equal(failures.length, 0)
})
