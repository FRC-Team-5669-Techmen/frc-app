// node tools/e2e/comp-weekend.mjs   (optional FROM and TO for one segment)
import assert from 'node:assert/strict'
import { launchBrowser, startFixtureServer, waitForFixture } from './lib.mjs'
import { eventId, id, key, fixture, expected, availabilityAfterOne } from './weekend-event.mjs'

const server = await startFixtureServer({ port: 5472 })
const browser = await launchBrowser()
const routes = {
  calendar: '/schedule', scout: '/scouting/' + eventId, pit: '/pit/' + eventId, strategy: '/strategy/' + eventId,
  cells: '/batteries', board: '/scouting/' + eventId + '/board', schedule: '/my-schedule?event=' + eventId, trip: '/trips/' + id(100),
}
const pages = {}, issues = []
const eq = (where, actual, want) => {
  if (JSON.stringify(actual) !== JSON.stringify(want)) {
    const i = issues.push(where)
    if (i <= 18) console.error(where, JSON.stringify(actual)?.slice(0, 290), 'expected', JSON.stringify(want)?.slice(0, 290))
  }
}
const wait = (page, selector, part = '') => page.waitForFunction(([s, v]) => document.querySelector(s)?.textContent.includes(v), [selector, part])
async function device(name) {
  const page = await browser.newPage({ viewport: name === 'pit' || name === 'board' ? { width: 1440, height: 900 } : { width: 375, height: 812 }, hasTouch: true, timezoneId: 'America/Los_Angeles', serviceWorkers: 'block' })
  pages[name] = page
  page.setDefaultTimeout(12000)
  page.on('pageerror', e => eq(name + ' uncaught', e.message, null))
  await page.route(url => url.origin !== server.origin, r => r.abort())
  await page.clock.setFixedTime(new Date(fixture(0).now))
  await page.goto(server.origin + '/_fixture?__fx=persona:student,mig:all,latency:0,reset')
  await waitForFixture(page)
  await page.evaluate(key => {
    window.go = p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }
    const original = window.fetch
    window.fetch = async (url, ...args) => {
      if (typeof url !== 'string' || !/^\/api\/(tba|nexus)/.test(url)) return original(url, ...args)
      const { feed, queue, lag, down } = window.game
      if (lag) await new Promise(resolve => setTimeout(resolve, lag))
      if (down) throw new TypeError('Fixture signal lost')
      return Response.json(url.includes('/nexus') ? queue : url.includes('?team') ? { events: [{ key, title: 'Fixture Rally', start: '2027-03-20', end: '2027-03-21' }] } : feed)
    }
  }, key)
}

async function mount(name, f, path = routes[name], inject = '') {
  const page = pages[name]
  await page.evaluate(() => window.go('/robot'))
  await page.waitForFunction(() => !document.querySelector('.sch-wrap,.ms-wrap,.ba-wrap,.stg-wrap,.pd-wrap,.sc-wrap,.pk-wrap,[data-testid=trip-board]'))
  await page.clock.setFixedTime(new Date(f.now))
  await page.evaluate(({ f, path, inject, name }) => {
    const fx = window.__fx
    if (!window.game) {
      fx.db.profiles.push(...f.profiles)
      fx.db.member_roles.push(...f.profiles.map(p => ({ member_id: p.id, role: 'student' })))
    }
    window.game = f
    Object.assign(fx.db, f.db)
    if (name === 'strategy' || name === 'cells') {
      fx.db.event_roles = [{ member_id: fx.personas.student.id, event_id: f.db.events[0].id, role: name === 'strategy' ? 'drive_coach' : 'battery_captain' }]
    }
    fx.setLatency(f.latency || 0)
    if (inject) fx.failNext(inject)
    window.go(path)
  }, { f, path, inject, name })
}

async function check(name, f, oracle, n) {
  const p = pages[name]
  const compare = (item, got, want) => eq(n + ' ' + name + ' ' + item, got, want)
  const text = sel => p.locator(sel).first().textContent()
  const driver = n >= 25 ? 'Driver Blue' : 'Driver Gold'
  const day = Number(n > 40)
  const pack = 'Pack' + (n % 3)
  const { next, wlt, results, lineup, rows } = oracle
  await mount(name, f)
  if (name === 'calendar') {
    await wait(p, 'body', 'Fixture Rally')
    compare('competition', await p.getByText('Fixture Rally', { exact: true }).count(), 2)
  } else if (name === 'scout') {
    await wait(p, '[data-event-link]', 'quals played')
    await p.waitForFunction(now => JSON.parse(localStorage.getItem('techmen:tba-feed:2027fixture:0') || '{}').fetched_at === now, f.feed.fetched_at)
    await p.waitForFunction(() => document.querySelector('[data-event-link]')?.textContent.includes(window.game.feed.matches.slice(0, 80).filter(m => m.alliances.red.score >= 0).length + ' of 80'))
    compare('matches', (await text('[data-event-link]')).includes(n + ' of 80 quals played'), true)
    if (n && n < 80) compare('coverage', (await text('[data-next-coverage]')).includes('6 of 6'), true)
  } else if (name === 'pit') {
    await wait(p, '[data-battery-pick]')
    await wait(p, '[data-age=feed]', 'just now')
    await wait(p, '[data-age=scout]', 'just now')
    await wait(p, '[data-age=feed]', 'Nexus')
    compare('pace', await text('[data-pace]'), n >= 11 && n < 40 ? '18 min behind schedule' : 'On schedule')
    compare('rank', (await text('[data-rank]')).split(' · last')[0], oracle.rankLine)
    if (results.length) {
      const last = Number(results.at(-1)[0].slice(2))
      compare('last file', await text('[data-robot] .pd-label'), 'Q' + last)
      compare('telemetry', (await text('[data-robot]')).includes((15 + last) + ' shots'), true)
    }
    if (next) {
      compare('win probability', await p.locator('[data-win-chance]').getAttribute('data-win-chance'), oracle.pitOdds)
      compare('prediction', await p.locator('.pd-pred').allTextContents(), oracle.pit.map(x => x === null ? '--' : x + ' pts'))
    }
    compare('record', await text('[data-wlt]'), wlt)
    compare('next', await text('[data-next-match]'), next ? 'Q' + next : 'Done')
    compare('ready', await text('[data-battery-pick]'), pack)
    const cards = await p.locator('.pd-card').evaluateAll(els => els.map(e => [+e.dataset.team, e.querySelector('[data-points]').dataset.points]).sort())
    compare('six cards', cards, lineup.map(t => {
      const r = rows.find(r => r.t === t)
      return [t, r.value == null ? '' : String(Math.round(r.value))]
    }).sort())
  } else if (name === 'strategy') {
    await p.waitForFunction(n => document.querySelectorAll('.stg-card').length === 12 && document.querySelectorAll('.stg-played').length === n, results.length)
    const played = await p.locator('.stg-played').evaluateAll(els => els.map(e => {
      const [r, a, b] = [...e.querySelectorAll('.stg-score b')].map(x => x.textContent)
      return [e.dataset.match, r, Number(a), Number(b)]
    }))
    if (next) {
      await wait(p, 'time[data-read=Scouts]', 'just now')
      await wait(p, 'time[data-read=Feed]', 'just now')
      compare('prediction', await p.locator('[data-next-up] .stg-score b').allTextContents(), oracle.drive.map(x => x === null ? '--' : String(Math.round(x))))
      compare('win probability', await text('[data-next-up] .stg-gauge b'), oracle.driveOdds)
    }
    compare('scores', played, results)
    compare('next', await p.locator('.stg-is-next').evaluateAll(els => els.map(e => e.dataset.match)), next ? ['qm' + next] : [])
  } else if (name === 'board') {
    await wait(p, '.pk-title', 'Fixture Rally')
    await p.waitForFunction(n => document.querySelectorAll('.pk-row').length === 40 && (!n || document.body.textContent.includes('TBA results: ' + n + ' matches')), n)
    const seen = await p.locator('.pk-row').evaluateAll(els => els.map(el => [Number(el.dataset.team), el.querySelector('.pk-val b').textContent, ...[...el.querySelectorAll('.pk-num')].map(e => e.textContent)]))
    const fmt = v => v == null ? '--' : String(v)
    const want = rows.map((r, i) => [r.t, fmt(r.value), fmt(r.climb), r.breaks, String(i + 1)])
    const diff = seen.findIndex((a, i) => JSON.stringify(a) !== JSON.stringify(want[i]))
    if (diff !== -1) compare('row ' + diff, seen[diff], want[diff])
    if ([0, 40, 80].includes(n)) for (const r of rows) {
      await p.locator('[data-team="' + r.t + '"] .pk-row-main').click()
      await wait(p, '[data-detail="' + r.t + '"]')
      const facts = await p.locator('.pk-facts dd').allTextContents()
      compare('detail ' + r.t, facts, [fmt(r.points), fmt(r.fuel), r.games ? r.climb + ' · ' + r.climbs + '/' + r.games : '--', '--', r.breaks.replace('/', ' of '), '--'])
    }
  } else if (name === 'cells') {
    await wait(p, '.ba-card-ready')
    compare('ready', await p.locator('.ba-card-ready').evaluateAll(els => els.map(e => e.dataset.battery)), [pack])
  } else if (name === 'schedule') {
    await wait(p, '.ms-item')
    compare('station', (await text('.ms-station')).includes('Stands ' + (20 + day)), true)
    compare('ride', await text('.ms-ride .ms-detail'), driver + ' · Van ' + day + ' · Gate ' + day)
  } else {
    await wait(p, '[data-testid=trip-board]')
    compare('driver', (await text('[data-testid=trip-board]')).includes(driver), true)
  }
}

async function picks() {
  const f = fixture(80)
  const { rows } = expected(f, 80)
  const p = pages.board
  const seeds = [9001, 5669, ...rows.map(r => r.t).filter(t => t !== 5669 && t !== 9001)]
  const selection = { seeds, alliances: 8, rounds: 3, log: [], version: 1 }
  f.db.scouting_pick_board[0].state.selection = selection
  await mount('board', f)
  await wait(p, '[data-clock]', 'pick 1 of 24')
  await wait(p, '.pk-title', 'Fixture Rally')
  await wait(p, '[data-data-line]', '80 matches')
  const odds = await p.locator('.pk-row').evaluateAll(els => els.map(e => [+e.dataset.team, e.querySelectorAll('.pk-num')[2].textContent]).sort((a, b) => a[0] - b[0]))
  eq('availability', odds, availabilityAfterOne(rows, 9001))
  selection.log = [{ type: 'decline', team: seeds[10] }, { type: 'pick', team: seeds[11] }]
  selection.version++
  await mount('board', f)
  await wait(p, '[data-clock]', 'pick 2 of 24')
  eq('our pick', await p.locator('.pk-us-now').count(), 1)
  eq('removed declined and picked', await p.locator('[data-team="' + seeds[10] + '"],[data-team="' + seeds[11] + '"]').count(), 0)
  console.log('38 availability percentages, decline and first pick checked')
}

async function signal() {
  await Promise.all(Object.values(pages).map(p => p.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('techmen:tba-feed:') || k.startsWith('techmen:pit:')) localStorage.removeItem(k)
  })))
  const f = fixture(15), { schedule, strategy, scout, cells, board, pit } = pages
  const q = expected(f, 15)
  await Promise.all(Object.keys(routes).map(name => check(name, f, q, 15)))
  for (const name of ['trip', 'cells', 'calendar', 'strategy', 'board', 'scout', 'schedule']) {
    eq(name + ' age', await pages[name].locator('time[data-read]').count() > 0, true)
  }
  // Lose a ride refresh on an open page, then a station read on a new page.
  await schedule.evaluate(() => { window.__fx.failNext('my_schedule_rides'); document.dispatchEvent(new Event('visibilitychange')) })
  await schedule.waitForFunction(() => window.__fx.calls.some(c => c.injected))
  await schedule.waitForTimeout(160)
  eq('ride preserved', await schedule.locator('.ms-ride').count(), 1)
  eq('ride warning', await schedule.locator('.ms-error').count(), 1)
  // One dropped poll must not take Now and Next away; a part never read must.
  eq('next kept after a dropped poll', await schedule.locator('[data-now-next]').count(), 1)
  await mount('schedule', f, routes.schedule, 'role_board')
  await schedule.waitForFunction(() => document.querySelector('.ms-ride,.ms-error'))
  eq('station failure acknowledged', await schedule.locator('.ms-error').count(), 1)
  eq('no next step without stations', await schedule.locator('[data-now-next]').count(), 0)
  for (const name of ['schedule', 'calendar']) {
    const page = pages[name]
    await page.evaluate(() => {
      const client = window.__fx.supabase
      const from = client.from
      client.from = table => {
        const q = from(table)
        if (table === 'events') {
          const fail = new Proxy({}, { get: (_, k) => k === 'then' ? (yes, no) => Promise.resolve({ data: null, error: { message: 'Fixture signal lost' } }).then(yes, no) : () => fail })
          return fail
        }
        return q
      }
    })
    await mount(name, f)
    if (name === 'calendar') await wait(page, '.sch-error', 'Could not refresh the schedule')
    else await wait(page, '.ms-error', 'Fixture signal lost')
    eq(name + ' retry', await page.getByRole('button', { name: 'Try again' }).count(), 1)
    eq(name + ' no false empty', /No competition|No upcoming events/.test(await page.locator('body').innerText()), false)
  }
  // A new request gets an older cached result. Then all external feeds stop.
  for (const copy of [{ ...fixture(8), now: f.now }, { ...f, down: true, now: f.now + 720000 }]) {
    await mount('pit', copy)
    await wait(pit, '[data-age=scout]', 'just now')
    await pit.waitForTimeout(200)
    eq('lagging feed record', await pit.locator('[data-wlt]').textContent(), q.wlt)
    if (copy.down) eq('feed age', (await pit.locator('[data-age=feed]').textContent()).includes('12 min'), true)
  }
  // Even with an empty device cache, a manager's more complete pull
  // must win over a feed serving only eight posted scores.
  const lag = fixture(8)
  lag.now = f.now
  lag.feed.fetched_at = new Date(f.now).toISOString()
  lag.db.scouting_pick_board[0].state.matches = {
    event_key: key, fetched_at: new Date(f.now - 120000).toISOString(),
    matches: f.feed.matches.map(m => ({ key: m.key, level: 'qm', ...Object.fromEntries(Object.entries(m.alliances)
      .map(([k, side]) => [k, { teams: side.teams, score: side.score < 0 ? null : side.score }])) })),
  }
  for (const [name, selector, want] of [['pit', '[data-wlt]', q.wlt], ['scout', '[data-event-link]', '15 of 80 quals played']]) {
    const p = pages[name]
    await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('techmen:tba-feed:')) localStorage.removeItem(k) })
    await mount(name, lag)
    await wait(p, selector)
    await p.waitForTimeout(250)
    eq(name + ' lag behind shared scores', (await p.locator(selector).textContent()).includes(want), true)
  }
  await mount('scout', f)
  await wait(scout, '[data-event-link]', '15 of 80')
  const skew = fixture(16)
  skew.now -= 7200000
  await mount('board', skew)
  await wait(board, '[data-data-line]', '16 matches')
  eq('phone clock behind', /clock|unknown/i.test(await board.locator('[data-data-line]').textContent()), true)

  // Real touches with a fixed business date and native stopwatch.
  const timed = async (task, taps, work) => {
    const t = performance.now()
    await work()
    console.log(task, taps, 'taps', ((performance.now() - t) / 1000).toFixed(2), 's')
  }
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  await timed('Drive list to lineup', 1, async () => {
    await strategy.locator('[data-next-up] a[href*="view=drive"]').tap()
    await strategy.waitForFunction(() => document.querySelectorAll('[data-drive-team]').length === 3)
    eq('drive age', await strategy.locator('time[data-read]').count() > 0, true)
  })
  await timed('Ready pack to history', 1, async () => {
    await cells.locator('.ba-card-ready .ba-card-open').tap()
    await wait(cells, 'dialog', 'Pack0')
  })
  await scout.context().setOffline(true)
  await scout.waitForFunction(() => !navigator.onLine)
  await timed('Scout offline auto count', 4, async () => {
    await button(scout, 'New observation').tap()
    await scout.locator('[data-match-picker] [data-robot]').first().tap()
    await button(scout, 'FUEL scored in auto plus 5').tap()
    await button(scout, 'Save observation').tap()
    await wait(scout, '[data-saved-confirmation]', 'Saved on this device')
  })
  // A dead phone loses its open page. A new tab in the same device profile
  // must recover the IndexedDB operation, send it only once and keep its count.
  await scout.goto('about:blank')
  await scout.context().setOffline(false)
  await scout.goto(server.origin + '/_fixture')
  await waitForFixture(scout)
  await scout.evaluate(({ db, key, feed, path }) => {
    Object.assign(window.__fx.db, db)
    const original = window.fetch
    window.fetch = (u, ...args) => typeof u === 'string' && u.startsWith('/api/')
      ? Promise.resolve(Response.json(u.includes('?team') ? { events: [{ key, start: '2027-03-20', end: '2027-03-21' }] } : feed))
      : original(u, ...args)
    history.pushState({}, '', path)
    dispatchEvent(new PopStateEvent('popstate'))
  }, { db: f.db, feed: f.feed, key, path: routes.scout })
  await scout.waitForFunction(() => window.__fx.db.scouting_records.some(r => r.payload?.match?.auto_fuel === 5))
  const saved = await scout.evaluate(() => window.__fx.db.scouting_records.filter(r => r.payload?.match?.auto_fuel === 5).map(r => r.match_key))
  eq('one recovered save', saved, ['qm16'])
}

try {
  await Promise.all(Object.keys(routes).map(device))
  for (let n = Number(process.env.FROM || 0); n <= Number(process.env.TO || 80); n++) {
    const f = fixture(n)
    if (n % 8 === 5) { f.latency = 40; f.lag = 280 }
    const oracle = expected(f, n)
    await Promise.all(Object.keys(routes).map(name => check(name, f, oracle, n).catch(async e => {
      console.error(name, n, (await pages[name].locator('body').innerText()).slice(0, 420))
      throw e
    })))
    if (n % 10 === 0) console.log('Through Q' + n, 'record', oracle.wlt, 'disagreements', issues.length)
  }
  if (!process.env.TO || process.env.PICKS) await picks()
  if (!process.env.TO || process.env.SIGNAL) await signal()
  assert.deepEqual(issues.slice(0, 20), [])
  console.log('Competition checks passed')
} finally {
  await browser.close()
  await server.stop()
}
