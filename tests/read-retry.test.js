import { describe, it, expect, vi } from 'vitest'
import { isDropped, retryRead, DROPPED_FAULT, NO_SIGNAL } from '../src/readRetry.js'

const dropped = { code: '', message: 'TypeError: Failed to fetch' }
const refused = { code: '42501', message: 'permission denied' }

describe('a dropped connection is told apart from a refusal', () => {
  it('knows each browser by its own words', () => {
    for (const message of ['TypeError: Failed to fetch', 'TypeError: Load failed', 'NetworkError when attempting to fetch resource.', 'The network connection was lost.']) {
      expect(isDropped({ code: '', message }), message).toBe(true)
      expect(isDropped(new TypeError(message)), message).toBe(true)
    }
  })
  it('never calls a server answer a dropped connection', () => {
    expect(isDropped(refused)).toBe(false)
    expect(isDropped({ code: '57014', message: 'canceling statement due to statement timeout' })).toBe(false)
    expect(isDropped(new Error('Event check-in is not active'))).toBe(false)
    expect(isDropped(null)).toBe(false)
  })
  it('has words for the student', () => {
    expect(DROPPED_FAULT).toBeTruthy()
    expect(NO_SIGNAL.detail).toMatch(/Try again/)
  })
})

describe('retryRead', () => {
  it('reads again after a dropped answer and after a dropped throw', async () => {
    const answers = vi.fn().mockResolvedValueOnce({ data: null, error: dropped }).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ data: [1], error: null })
    expect(await retryRead(answers, [0, 0])).toEqual({ data: [1], error: null })
    expect(answers).toHaveBeenCalledTimes(3)
  })
  it('asks once when the server refuses', async () => {
    const read = vi.fn().mockResolvedValue({ data: null, error: refused })
    expect((await retryRead(read, [0, 0])).error).toBe(refused)
    expect(read).toHaveBeenCalledTimes(1)
  })
  it('gives up with the last answer, or the last throw', async () => {
    const read = vi.fn().mockResolvedValue({ data: null, error: dropped })
    expect((await retryRead(read, [0, 0])).error).toBe(dropped)
    expect(read).toHaveBeenCalledTimes(3)
    await expect(retryRead(() => Promise.reject(new TypeError('Failed to fetch')), [0])).rejects.toThrow('Failed to fetch')
  })
})
