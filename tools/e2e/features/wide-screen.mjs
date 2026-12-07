/**
 * Every page uses the wide screen (ledger 0038, docs/history/desktop-everywhere-0038.md).
 *
 * tools/e2e/wide.mjs rasterises every painted box and text line onto a 16px
 * grid and reports widthShare: the median width of a content row over the
 * viewport. The 1280px frame minus its padding reads 0.867 at 1440. Before
 * 0038 these routes read 0.29 to 0.43 (a narrow column, cards in a short
 * row, a refusal stranded in a side column); each floor below is the after
 * value less a margin, so a regression back to a narrow column fails.
 *
 * At 375 and 1152 every route keeps 0px horizontal overflow. The positive
 * control squeezes /meet back into a 40rem column on the same live page and
 * requires the oracle to see it (share under 0.6), then restores it.
 */
import { measureWide } from '../wide.mjs'
import { waitForLayout } from '../layout.mjs'

export const WIDE_PAGES = Object.freeze([
  { persona: 'admin', url: '/meet', ready: '.mt-event', floor: 0.8, before: 0.289 },
  { persona: 'admin', url: '/log-hours', ready: '.lh-history .lh-section-heading', floor: 0.8, before: 0.378 },
  { persona: 'admin', url: '/certifications', ready: '.ic-cert', floor: 0.6, before: 0.433 },
  { persona: 'admin', url: '/updates', ready: '.upd-day', floor: 0.8, before: 0.433 },
  { persona: 'student', url: '/surveys', ready: '.sa-muted', floor: 0.8, before: 0.378 },
  { persona: 'signedout', url: '/family/41000000-0000-4000-8000-000000000001', ready: '.st-card', floor: 0.8, before: 0.433 },
])

export async function run(t) {
  for (const p of WIDE_PAGES) {
    t.as(`${p.persona} · ${p.url}`)
    await t.step('wide-screen share', async () => {
      await t.open(p.url, { persona: p.persona, mig: 'all', reset: true, ready: p.ready })
      await waitForLayout(t.page).catch(() => {})
      const m = await measureWide(t.page)
      t.eq('0px horizontal overflow', m.overflow, 0)
      t.check('content was measured', m.contentRows > 0, `${m.contentRows} rows`)
      if (t.vp.viewport.width >= 1440) {
        t.check(`content fills the frame (>= ${p.floor}, was ${p.before})`, m.widthShare >= p.floor,
          `widthShare ${m.widthShare}, span ${m.left}..${m.right}, fold ${m.foldFill}`)
      }
    })
  }
  if (t.vp.viewport.width < 1440) return
  t.as('wide oracle positive control')
  await t.step('a narrow column is detected', async () => {
    await t.open('/meet', { persona: 'admin', mig: 'all', reset: true, ready: '.mt-event' })
    await waitForLayout(t.page).catch(() => {})
    const before = await measureWide(t.page)
    const style = await t.page.addStyleTag({ content: '.mt-wrap { max-width: 40rem !important; }' })
    const narrow = await measureWide(t.page)
    t.check('squeezed page reads narrow', narrow.widthShare < 0.6, `widthShare ${narrow.widthShare} against ${before.widthShare}`)
    await style.evaluate(el => el.remove())
    const restored = await measureWide(t.page)
    t.check('restored page reads wide again', restored.widthShare === before.widthShare && restored.widthShare >= 0.8, `widthShare ${restored.widthShare}`)
  })
}
