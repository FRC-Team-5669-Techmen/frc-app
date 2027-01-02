export function measure() {
  const visible = el => {
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) return false
    const s = getComputedStyle(el)
    return s.visibility !== 'hidden' && s.display !== 'none'
  }
  const label = el => {
    if (el.getAttribute('aria-label')?.trim() || el.getAttribute('title')?.trim()) return true
    const by = el.getAttribute('aria-labelledby')
    if (by && by.split(/\s+/).some(id => document.getElementById(id)?.textContent.trim())) return true
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
      if (el.type === 'hidden' || el.type === 'submit' || el.type === 'button') return true
      if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return true
      if (el.closest('label')) return true
      if (el.getAttribute('placeholder')?.trim()) return 'placeholder'
      return false
    }
    if (el.textContent.trim()) return true
    if ([...el.querySelectorAll('img[alt]')].some(i => i.alt.trim())) return true
    return false
  }
  const describe = el => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}${el.name ? `[name=${el.name}]` : ''}`
  const fields = [...document.querySelectorAll('input, select, textarea')]
    .filter(el => !['checkbox', 'radio', 'range', 'hidden', 'file', 'color', 'submit', 'button'].includes(el.type) && visible(el))
  const zoomInputs = fields.filter(el => parseFloat(getComputedStyle(el).fontSize) < 16)
    .map(el => `${describe(el)} ${getComputedStyle(el).fontSize}`)
  const controls = [...document.querySelectorAll('button, a[href], [role="button"], input, select, textarea')].filter(visible)
  const unnamed = controls.map(el => [el, label(el)]).filter(([, ok]) => ok !== true)
    .map(([el, ok]) => `${describe(el)}${ok === 'placeholder' ? ' (placeholder only)' : ''}`)
  const imgs = [...document.querySelectorAll('img')].filter(visible)
  const noAlt = imgs.filter(i => !i.hasAttribute('alt')).map(i => i.src.split('/').pop())
  const backdrops = [...document.querySelectorAll('[class*="backdrop"]')].filter(visible)
  const dialogs = backdrops.filter(b => !b.querySelector('[role="dialog"], [role="alertdialog"], dialog')).map(describe)
  return {
    path: location.pathname,
    overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    counted: { fields: fields.length, controls: controls.length, imgs: imgs.length },
    zoomInputs, unnamed, noAlt, dialogs,
    chars: (document.getElementById('root')?.textContent ?? '').trim().length,
  }
}
