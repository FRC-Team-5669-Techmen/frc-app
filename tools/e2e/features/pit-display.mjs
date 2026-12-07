/**
 * The pit display (/pit and /pit/:eventId, ledger 0045) on fixture mode.
 *
 * Oracles come from the fixture's own Blue Alliance stand-in (read through the
 * page's /api/tba, the same answer the page gets) and from the store, never
 * from src/pit/model.js:
 *  - our next match is the first 2026cabl qualification with 5669 and no
 *    score; its alliance, the six team cards and our W-L-T all match a count
 *    done here; the countdown says "about" (no Nexus), N matches away where N
 *    is our match minus the first unscored one;
 *  - with the Nexus stand-in on, the countdown comes from Nexus's estimated
 *    queue time, the pace line says 6 min behind, and the event's
 *    announcements show (0 of them without Nexus, on the same page);
 *  - /pit opens the competition by itself; a parent-only account is refused
 *    (0 displays against 1 for a student);
 *  - TV mode hides the top bar (0 visible against 1 without it) and, at
 *    1920x1080 and 1280x720, the whole display fits one screen with no
 *    scroll; a stretched copy of the page on the same screen is caught
 *    (positive control); offline, the last copy stays up and says so;
 *  - the phone stacks with no horizontal scroll and 44 px buttons.
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'

const EVENT = '16000000-0000-4000-8000-000000000001'
const URL = `/pit/${EVENT}`
const SHOTS = '/mnt/project-files/techmen-pit-display/'

async function feedOracle(t) {
  const feed = await t.evaluate(() => fetch('/api/tba?event=2026cabl').then(r => r.json()))
  const quals = feed.matches.filter(m => /_qm\d+$/.test(m.key)).map(m => ({ n: Number(/_qm(\d+)$/.exec(m.key)[1]), red: m.alliances.red, blue: m.alliances.blue })).sort((a, b) => a.n - b.n)
  const firstUnscored = quals.find(m => m.red.score < 0)?.n ?? null
  const ours = quals.filter(m => [...m.red.teams, ...m.blue.teams].map(Number).includes(5669))
  const next = ours.find(m => m.red.score < 0)
  const side = next.red.teams.map(Number).includes(5669) ? 'red' : 'blue'
  let w = 0, l = 0, ti = 0
  for (const m of ours.filter(x => x.red.score >= 0)) {
    const mine = m.red.teams.map(Number).includes(5669) ? m.red : m.blue, theirs = mine === m.red ? m.blue : m.red
    if (mine.score > theirs.score) w++; else if (mine.score < theirs.score) l++; else ti++
  }
  return { next, side, firstUnscored, wlt: `${w}-${l}-${ti}`, six: [...next.red.teams, ...next.blue.teams].map(Number).sort((a, b) => a - b) }
}

async function fitsScreen(t, label) {
  const m = await t.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth,
    bottom: Math.max(...[...document.querySelectorAll('.pd-wrap *')].map(el => el.getBoundingClientRect().bottom)) }))
  t.check(`${label}: no scroll, everything on one screen`, m.sh <= m.ih && m.sw <= m.iw && m.bottom <= m.ih + 1, JSON.stringify(m))
}

async function keep(t, file, name) {
  try { if (!existsSync(SHOTS)) mkdirSync(SHOTS, { recursive: true }); copyFileSync(file, `${SHOTS}${name}`) } catch { /* the mount is optional */ }
}

export default {
  async run(t) {
    let o = null
    await t.step('the display from the feed', async () => {
      t.as('student, no Nexus')
      await t.open(URL, { persona: 'student', mig: 'all', reset: true, ready: '[data-pit-display]' })
      await t.waitFor(() => /^Q\d+$/.test(document.querySelector('[data-next-match]')?.textContent ?? ''))
      await t.settle()
      o = await feedOracle(t)
      t.eq('our next match is the first unscored qualification with 5669', await t.text('[data-next-match]'), `Q${o.next.n}`)
      t.eq('its alliance', await t.evaluate(() => document.querySelector('[data-alliance]')?.dataset.alliance), o.side)
      t.check('the alliance is a word too, not only a color', (await t.text('[data-alliance]')).startsWith(o.side.toUpperCase()), await t.text('[data-alliance]'))
      const teams = (await t.evaluate(() => [...document.querySelectorAll('[data-matchup] [data-team]')].map(e => Number(e.dataset.team)))).sort((a, b) => a - b)
      t.eq('six team cards: exactly the six robots in that match', teams, o.six)
      t.eq('one card is marked US', await t.count('.pd-card-us'), 1)
      t.eq('the countdown is an estimate without Nexus', await t.evaluate(() => document.querySelector('[data-countdown]')?.dataset.countdown), 'estimate')
      t.check(`it says ${o.next.n - o.firstUnscored} matches away`, (await t.text('[data-away]')).startsWith(`${o.next.n - o.firstUnscored} match`), await t.text('[data-away]'))
      t.eq('record W-L-T from the played matches', await t.text('[data-wlt]'), o.wlt)
      t.eq('top 8 rankings', await t.count('[data-rankings] li'), 8)
      const chance = await t.evaluate(() => document.querySelector('[data-win-chance]')?.dataset.winChance)
      const pred = /^Predicted (\d+) to (\d+)$/.exec(await t.text('[data-predicted]') ?? '')
      t.check('a predicted score for both alliances', !!pred, await t.text('[data-predicted]'))
      t.check('the win chance is a percent on the side the prediction favors', chance !== '' && Number(chance) >= 0 && Number(chance) <= 100 && (Number(pred?.[1]) === Number(pred?.[2]) || (Number(pred?.[1]) > Number(pred?.[2])) === (Number(chance) > 50)), `${chance}% for ${pred?.[0]}`)
      t.check('every panel says how old its data is', (await t.count('[data-age]')) >= 3, `${await t.count('[data-age]')} age lines`)
      const charged = (await t.rows('batteries')).filter(b => b.status !== 'retired' && b.charge_state === 'charged')
      const pick = await t.text('[data-battery] .pd-big')
      t.check('the battery tile names a battery when one is charged, None when none is', charged.length ? charged.some(b => b.label === pick) : pick === 'None', `${charged.length} charged (${charged.map(b => b.label).join(', ')}); shows ${pick}`)
      t.eq('no event news without Nexus', await t.count('[data-news]'), 0)
      await t.noHScroll()
      if (!t.isPhone) await fitsScreen(t, `${t.width} with the top bar`)
      if (t.isPhone) {
        const cols = await t.evaluate(() => getComputedStyle(document.querySelector('[data-hero]')).gridTemplateColumns.split(' ').length)
        t.eq('the phone stacks the hero', cols, 1)
        const boxes = await t.evaluate(() => ['.pd-top', '[data-hero]', '[data-matchup]', '.pd-side', '.pd-lists'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)] }))
        t.check('the phone panels stack in order without overlapping', boxes.every((b, i) => i === 0 || b[0] >= boxes[i - 1][1] - 1), JSON.stringify(boxes))
        await t.tapTargets('.pd-btn', 'buttons at least 44 px')
      }
      const f = await t.shot('dark')
      if (t.isPhone) await keep(t, f, 'pit-375-phone-dark.png')
    })

    await t.step('Nexus queue times', async () => {
      t.as('student, Nexus on')
      await t.evaluate(n => localStorage.setItem('fx:nexus', String(n)), o.next.n - 4)
      await t.open(URL, { persona: 'student', ready: '[data-pit-display]' })
      await t.waitFor(() => document.querySelector('[data-countdown]')?.dataset.countdown === 'queue_in')
      t.check('the countdown is Nexus\'s queue time (14:00 for 2 cycles of 7)', (await t.text('[data-countdown]')) === '14:00', await t.text('[data-countdown]'))
      t.eq('the pace line', await t.text('[data-pace]'), '6 min behind schedule')
      t.eq('the event news shows with Nexus', await t.count('[data-news]'), 1)
      t.check('the parts request names its team', (await t.text('[data-news]')).includes('1538 needs'), await t.text('[data-news]'))
      await t.evaluate(() => localStorage.removeItem('fx:nexus'))
    })

    await t.step('who may open it, and /pit', async () => {
      t.as('access')
      await t.open('/pit', { persona: 'mentor', mig: 'all', ready: '[data-pit-display]' })
      // Oracle from the store: the competition running now, else the soonest one ahead.
      const now = await t.evaluate(() => Date.now())
      const comps = (await t.rows('events')).filter(e => e.kind === 'competition')
      const day = 864e5
      const running = comps.filter(e => now >= Date.parse(e.starts_at) - day && now <= Date.parse(e.ends_at ?? e.starts_at) + day).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
      const ahead = comps.filter(e => Date.parse(e.starts_at) > now).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
      const want = (running[0] ?? ahead[0])?.id
      t.eq('/pit opens the competition running now or the next one', new globalThis.URL(t.page.url()).pathname, `/pit/${want}`)
      t.check('and that is a real competition', !!want, `${comps.length} competitions`)
      await t.open(URL, { persona: 'parent', mig: 'all', ready: '.pd-refused' })
      t.eq('a parent-only account sees no display', await t.count('[data-pit-display]'), 0)
      await t.open(URL, { persona: 'student', mig: 'all', ready: '[data-pit-display]' })
      t.eq('against 1 for a student', await t.count('[data-pit-display]'), 1)
    })

    await t.step('TV mode', async () => {
      t.as('tv')
      t.eq('the top bar shows outside TV mode', await t.visibleCount('.navbar'), 1)
      await t.open(`${URL}?tv=1`, { persona: 'student', ready: '[data-tv="1"]' })
      await t.waitFor(() => /^Q\d+$/.test(document.querySelector('[data-next-match]')?.textContent ?? ''))
      t.eq('TV mode hides the top bar', await t.visibleCount('.navbar'), 0)
      t.eq('and the feedback button', await t.visibleCount('.fb-launch'), 0)
      t.check('it reports the screen wake state', !!(await t.evaluate(() => document.querySelector('[data-wake]')?.dataset.wake)), await t.evaluate(() => document.querySelector('[data-wake]')?.dataset.wake))
      if (t.width === '1440') {
        for (const [w, h, theme] of [[1920, 1080, 'dark'], [1280, 720, 'dark'], [1920, 1080, 'light']]) {
          await t.page.setViewportSize({ width: w, height: h })
          await t.evaluate(th => { document.documentElement.dataset.theme = th }, theme)
          await t.page.waitForTimeout(300)
          await fitsScreen(t, `TV ${w}x${h} ${theme}`)
          const file = await t.shot(`tv-${w}x${h}-${theme}`, { full: false })
          await keep(t, file, `pit-tv-${w}x${h}-${theme}.png`)
        }
        await t.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
        await t.page.setViewportSize({ width: 1920, height: 1080 })
        const style = await t.page.addStyleTag({ content: '.pd-wrap { height: 3000px !important; overflow: visible !important; }' })
        const m = await t.evaluate(() => document.documentElement.scrollHeight > innerHeight)
        t.check('positive control: a stretched display is caught as scrolling', m, '')
        await style.evaluate(el => el.remove())
        await fitsScreen(t, 'restored TV 1920x1080')
        await t.page.setViewportSize({ width: 1440, height: 900 })
      }
      await t.press('.pd-btn')
      await t.waitFor('[data-tv="0"]')
      t.eq('Exit TV brings the top bar back', await t.visibleCount('.navbar'), 1)
    })

    await t.step('offline keeps the last copy', async () => {
      t.as('offline')
      await t.open(URL, { persona: 'student', ready: '[data-pit-display]' })
      await t.waitFor(() => /^Q\d+$/.test(document.querySelector('[data-next-match]')?.textContent ?? ''))
      t.eq('no offline banner while online', await t.count('[data-offline-banner]'), 0)
      await t.context.setOffline(true)
      await t.waitFor('[data-offline-banner]')
      t.eq('offline: the banner says so', await t.count('[data-offline-banner]'), 1)
      t.eq('and the next match is still up', await t.text('[data-next-match]'), `Q${o.next.n}`)
      await t.context.setOffline(false)
    })
  },
}
