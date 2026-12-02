import { describe, expect, it } from 'vitest'
import { safeHref } from '../src/safeHref.js'

describe('safeHref', () => {
  it('keeps web, mail and phone links', () => {
    for (const u of ['https://maps.google.com/x', 'http://example.com', 'mailto:a@b.c', 'tel:5551234', '  https://x.y  ']) expect(safeHref(u), u).toBe(u.trim())
  })
  it('drops script and data links and non-strings', () => {
    for (const u of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,<b>', 'vbscript:x', '/relative', '', null, undefined, 7]) expect(safeHref(u), String(u)).toBeUndefined()
  })
})
