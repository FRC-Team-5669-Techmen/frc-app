/**
 * /standing/team on a phone (feedback 2026-12-03 from a 325x577 iPhone:
 * "Mobile formatting here is completely unacceptable"). Before the fix the
 * overview was a five-column table squeezed into 293px, so names, badges and
 * hours broke mid-word ("Dakot a Hale", "GOOD STAN DING"), and the tabs
 * scrolled sideways past five of nine.
 *
 * Claims under test, each against a presence on the same fixture:
 *  - phone (375, then the reporter's 325x577 and 320x568): every overview row
 *    is a card (tr display flex), every one of its words sits on one line
 *    (a Range over each word has one client rect), and every cell stays inside
 *    its card; the laptop widths keep the table (tr display table-row) with
 *    the same rows and the same words unbroken;
 *  - all tabs visible without sideways scrolling on the phone (9 of 9 for the
 *    admin), each 44px or taller;
 *  - content before chrome: the first member card starts above the fold and
 *    above the Family links card;
 *  - every tab: no horizontal page scroll, controls 44px on the phone, and no
 *    visible text field under 16px (iOS zooms the page into one).
 */

async function overviewShape(t) {
  return t.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-card="overview"] tbody tr')];
    let broken = [];
    let outside = 0;
    for (const tr of rows) {
      const box = tr.getBoundingClientRect();
      for (const td of tr.children) {
        const r = td.getBoundingClientRect();
        if (r.left < box.left - 1 || r.right > box.right + 1 || td.scrollWidth > td.clientWidth + 1) outside += 1;
      }
      const walker = document.createTreeWalker(tr, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const re = /\S+/g;
        let m;
        while ((m = re.exec(n.data))) {
          const range = document.createRange();
          range.setStart(n, m.index);
          range.setEnd(n, m.index + m[0].length);
          const rects = [...range.getClientRects()].filter((q) => q.width > 0);
          if (rects.length > 1) broken.push(m[0]);
        }
      }
    }
    const fam = document.querySelector('[data-card="family-links"]');
    return {
      rows: rows.length,
      display: rows[0] ? getComputedStyle(rows[0]).display : null,
      broken: broken.slice(0, 6),
      brokenCount: broken.length,
      outside,
      firstTop: rows[0] ? Math.round(rows[0].getBoundingClientRect().top + scrollY) : null,
      familyTop: fam ? Math.round(fam.getBoundingClientRect().top + scrollY) : null,
      vh: innerHeight,
    };
  });
}

async function checkOverview(t, label) {
  const m = await overviewShape(t);
  const expectDisplay = t.isPhone ? 'flex' : 'table-row';
  t.eq(`${label}: overview rows are ${t.isPhone ? 'cards' : 'a table'}`, [m.rows > 10, m.display], [true, expectDisplay]);
  t.check(`${label}: no word broken across lines (of ${m.rows} rows)`, m.rows > 10 && m.brokenCount === 0, m.brokenCount ? `broken: ${m.broken.join(', ')}` : `${m.rows} rows, 0 broken`);
  t.check(`${label}: every cell inside its row`, m.rows > 10 && m.outside === 0, `${m.outside} cells outside`);
  t.check(`${label}: first member above the fold and above Family links`, m.firstTop !== null && m.familyTop !== null && m.firstTop < m.vh && m.firstTop < m.familyTop, `first ${m.firstTop}, family ${m.familyTop}, viewport ${m.vh}`);
  await t.noHScroll(`${label}: no horizontal page scroll`);
}

async function smallFields(t) {
  return t.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]), select, textarea')]
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
    .map((el) => ({ fs: parseFloat(getComputedStyle(el).fontSize), name: el.getAttribute('aria-label') || el.type || el.tagName })));
}

export default {
  async run(t) {
    t.as('overview');
    await t.open('/standing/team', { persona: 'admin', mig: 'all', reset: true, ready: '[data-card="overview"] tbody tr' });
    await t.settle();
    await checkOverview(t, `${t.width}`);
    const tabs = await t.evaluate(() => [...document.querySelectorAll('.st-tab')].map((b) => {
      const r = b.getBoundingClientRect();
      return r.left >= 0 && r.right <= document.documentElement.clientWidth + 0.5 && r.height > 0;
    }));
    t.eq('every tab visible without scrolling sideways', [tabs.length, tabs.filter(Boolean).length], [9, 9]);
    await t.tapTargets('.st-tab, [data-card="overview"] tbody a', 'tabs and member links at least 44px on the phone');
    await t.shot('overview');

    if (t.isPhone) {
      for (const [w, h] of [[325, 577], [320, 568]]) {
        await t.page.setViewportSize({ width: w, height: h });
        await t.page.waitForTimeout(150);
        await checkOverview(t, `${w}x${h}`);
        await t.shot(`overview-${w}`);
      }
      await t.page.setViewportSize(t.vp.viewport);
    }

    for (const tab of ['Absences', 'Confirm', 'Log', 'Incidents', 'Weeks', 'Grades', 'FLL', 'Settings']) {
      t.as(tab);
      await t.press(`.st-tab:has-text("${tab}")`);
      await t.settle();
      t.eq(`${tab} is the selected tab`, await t.text('.st-tab.on'), tab);
      await t.noHScroll(`${tab}: no horizontal page scroll`);
      if (t.isPhone) {
        const f = await smallFields(t);
        const small = f.filter((x) => x.fs < 16);
        t.check(`${tab}: no visible text field under 16px`, small.length === 0, `${f.length} fields, under 16px: ${small.map((x) => `${x.name} ${x.fs}px`).join(', ') || 'none'}`);
        if (await t.visibleCount('.st-wrap .st-btn, .st-wrap .st-pick, .st-wrap .st-input')) {
          await t.tapTargets('.st-wrap .st-btn, .st-wrap .st-pick, .st-wrap .st-input', `${tab}: controls at least 44px on the phone`);
        }
      }
      await t.shot(tab.toLowerCase());
    }
  },
};
