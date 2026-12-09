// The wide-screen oracle (ledger 0038, docs/history/desktop-everywhere-0038.md).
//
// Mr. Pina's rule: on a computer every page fills and uses the screen, and the
// page scrolls only for content. tools/e2e/layout.mjs already proves a page
// stays INSIDE its 1280px frame; this proves the content actually USES it.
//
// What it measures, in the page, with no knowledge of any route's classes:
// every painted box under #root (a card's background, border or shadow, an
// image, a control, and every line box of text through a Range) is rasterised
// onto a 16px grid in document coordinates. The navigation bar, the feedback
// launcher, fixed layers and the paint of page-level surfaces (anything at
// least 95% of the viewport wide: the app shell's own background) are left
// out, so an empty frame counts as empty; text inside such a box still counts.
//
//   widthShare  median, over every grid row that holds content, of that row's
//               extent (leftmost painted cell to rightmost) / viewport width.
//               A page whose body sits in a 640px column reads ~0.44 at 1440
//               even when its title bar spans the frame.
//   foldFill    share of the first screen below the nav bar that is painted.
//               A short page that stops halfway reads low: that is dead space.
//   coverage    painted share of the content's own bounding box: holes in a
//               ragged grid, a side column that stops early.
//   span        the union's left and right edge, for the report.
//
// Used by tools/e2e/wide-audit.mjs (every route, every persona, any widths:
// the before/after evidence) and tools/e2e/features/wide-screen.mjs (the
// standing gate on the routes 0038 widened, with a positive control).

export const CELL = 16

export async function measureWide(page) {
  return page.evaluate((CELL) => {
    const vw = document.documentElement.clientWidth
    const vh = innerHeight
    const docH = Math.max(document.documentElement.scrollHeight, vh)
    const nav = document.querySelector('.navbar')
    const navBottom = nav ? Math.max(0, nav.getBoundingClientRect().bottom + scrollY) : 0
    const cols = Math.ceil(vw / CELL)
    const rows = Math.ceil(docH / CELL)
    const grid = new Uint8Array(cols * rows)
    const skip = new Set()
    for (const el of document.querySelectorAll('nav, .navbar, .fb-launch, .fb-panel, .driver-popover, .driver-overlay, script, style, [aria-hidden="true"]')) skip.add(el)
    const hidden = (el) => {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (skip.has(n)) return true
        const s = getComputedStyle(n)
        if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0 || s.position === 'fixed') return true
      }
      return false
    }
    const mark = (r) => {
      if (!r.width || !r.height) return
      const left = r.left + scrollX, top = r.top + scrollY
      const x0 = Math.max(0, Math.floor(left / CELL)), x1 = Math.min(cols - 1, Math.floor((left + r.width - 0.5) / CELL))
      const y0 = Math.max(0, Math.floor(top / CELL)), y1 = Math.min(rows - 1, Math.floor((top + r.height - 0.5) / CELL))
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) grid[y * cols + x] = 1
    }
    const alpha = (c) => {
      const m = c.match(/rgba?\(([^)]+)\)/)
      if (!m) return c === 'transparent' ? 0 : 1
      const p = m[1].split(/[ ,/]+/).filter(Boolean)
      return p.length > 3 ? +p[3] : 1
    }
    const bodyBg = getComputedStyle(document.body).backgroundColor
    const REPLACED = new Set(['IMG', 'SVG', 'CANVAS', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'VIDEO', 'IFRAME', 'PROGRESS', 'METER'])
    const root = document.getElementById('root') || document.body
    const cache = new Map()
    const isHidden = (el) => { if (!cache.has(el)) cache.set(el, hidden(el)); return cache.get(el) }
    for (const el of root.querySelectorAll('*')) {
      if (isHidden(el)) continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height) continue
      // A box nearly as wide as the viewport is a page surface: its paint is
      // left out, but the text inside it still counts.
      const surface = r.width >= vw * 0.95
      const s = getComputedStyle(el)
      const painted = !surface && (REPLACED.has(el.tagName.toUpperCase())
        || (alpha(s.backgroundColor) > 0.05 && s.backgroundColor !== bodyBg)
        || s.backgroundImage !== 'none'
        || (['Top', 'Right', 'Bottom', 'Left'].some((k) => parseFloat(s[`border${k}Width`]) > 0 && alpha(s[`border${k}Color`]) > 0.05))
        || s.boxShadow !== 'none')
      if (painted) mark(r)
      for (const n of el.childNodes) {
        if (n.nodeType !== 3 || !n.textContent.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(n)
        for (const tr of range.getClientRects()) mark(tr)
      }
    }
    const navRow = Math.ceil(navBottom / CELL)
    const extents = []
    let minX = cols, maxX = -1
    for (let y = navRow; y < rows; y++) {
      let a = -1, b = -1
      for (let x = 0; x < cols; x++) if (grid[y * cols + x]) { if (a < 0) a = x; b = x }
      if (a >= 0) { extents.push((b - a + 1) * CELL / vw); minX = Math.min(minX, a); maxX = Math.max(maxX, b) }
    }
    extents.sort((p, q) => p - q)
    const median = extents.length ? extents[Math.floor(extents.length / 2)] : 0
    const foldRows = Math.max(1, Math.floor((vh - navBottom) / CELL))
    let used = 0
    for (let y = navRow; y < navRow + foldRows && y < rows; y++) for (let x = 0; x < cols; x++) used += grid[y * cols + x]
    // coverage: painted share of the content's own box (left edge to right
    // edge, nav bar to the last painted row). Holes in a ragged grid and a
    // side column that stops early both read here.
    let lastRow = navRow
    for (let y = rows - 1; y >= navRow; y--) { let any = 0; for (let x = 0; x < cols; x++) any |= grid[y * cols + x]; if (any) { lastRow = y; break } }
    let inBox = 0
    if (maxX >= 0) for (let y = navRow; y <= lastRow; y++) for (let x = minX; x <= maxX; x++) inBox += grid[y * cols + x]
    const boxCells = maxX < 0 ? 1 : (lastRow - navRow + 1) * (maxX - minX + 1)
    const round = (n) => Math.round(n * 1000) / 1000
    return {
      path: location.pathname,
      viewport: vw,
      widthShare: round(Math.min(1, median)),
      foldFill: round(used / (foldRows * cols)),
      coverage: round(inBox / boxCells),
      left: maxX < 0 ? 0 : minX * CELL,
      right: maxX < 0 ? 0 : (maxX + 1) * CELL,
      contentRows: extents.length,
      pageHeight: docH,
      overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    }
  }, CELL)
}
