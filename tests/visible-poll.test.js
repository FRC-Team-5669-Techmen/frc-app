import { describe, expect, it, vi } from 'vitest'
import { visiblePoll } from '../src/visiblePoll.js'

function fakeDoc(state) {
  const handlers = new Set()
  return {
    visibilityState: state,
    addEventListener: (k, h) => handlers.add(h),
    removeEventListener: (k, h) => handlers.delete(h),
    show() { this.visibilityState = 'visible'; for (const h of handlers) h() },
    hide() { this.visibilityState = 'hidden'; for (const h of handlers) h() },
    handlers,
  }
}

describe('visiblePoll', () => {
  it('polls while shown, not while hidden, and reads once on being shown again', () => {
    vi.useFakeTimers()
    try {
      const doc = fakeDoc('visible')
      const fn = vi.fn()
      const stop = visiblePoll(fn, 1000, doc)
      vi.advanceTimersByTime(3000)
      expect(fn).toHaveBeenCalledTimes(3) // positive control: a shown page polls
      doc.hide()
      vi.advanceTimersByTime(10_000)
      expect(fn).toHaveBeenCalledTimes(3) // hidden: nothing
      doc.show()
      expect(fn).toHaveBeenCalledTimes(4) // shown again: one read at once
      stop()
      vi.advanceTimersByTime(5000)
      expect(fn).toHaveBeenCalledTimes(4)
      expect(doc.handlers.size).toBe(0)
    } finally { vi.useRealTimers() }
  })
})
