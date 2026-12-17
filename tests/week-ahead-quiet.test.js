import { describe, it, expect } from 'vitest'
import { comingWeekWindow, quietWeekReason } from '../api/_lib/weekAhead.js'

// Mr. Pina, 2026-12-16: no automatic Discord posts over winter break.
describe('week-ahead quiet weeks', () => {
  it('stays quiet on the two Sundays of winter break', () => {
    for (const sunday of ['2026-12-20T18:00:00-08:00', '2026-12-27T18:00:00-08:00']) {
      const { monday } = comingWeekWindow(new Date(sunday))
      expect(quietWeekReason(monday)).toBe('winter break')
    }
  })

  it('posts as usual the Sunday before school is back and the week before break', () => {
    for (const sunday of ['2027-01-03T18:00:00-08:00', '2026-12-13T18:00:00-08:00']) {
      const { monday } = comingWeekWindow(new Date(sunday))
      expect(quietWeekReason(monday)).toBeNull()
    }
  })
})
