// The calculators' URL state and units (ledger 0041).
import { describe, it, expect } from 'vitest'
import { TOOLS, decode, encode, defaults, toolById } from '../src/calc/state.js'
import { fmt, toShown, fromShown } from '../src/calc/units.js'
import { CAN_PLAN, WIRE, BOLTS } from '../src/calc/reference.js'

describe('URL state', () => {
  it('the robot as built is a short link: only the tool', () => {
    for (const t of TOOLS) expect(encode({ tool: t.id, values: defaults(t.id) })).toBe(`t=${t.id}`)
  })

  it('a changed value, units and data set round-trip', () => {
    const values = { ...defaults('drive'), g: 6.75, foc: true, m: 'neo' }
    const q = encode({ tool: 'drive', units: 'imperial', data: 'dyno', values })
    expect(q).toContain('g=6.75')
    const back = decode(new URLSearchParams(q))
    expect(back).toEqual({ tool: 'drive', units: 'imperial', data: 'dyno', values })
  })

  it('garbage falls back, numbers clamp, an unknown tool opens the first', () => {
    const d = decode(new URLSearchParams('t=drive&g=abc&kg=9999&m=warp&foc=1'))
    expect(d.values.g).toBe(7.03125)
    expect(d.values.kg).toBe(toolById('drive').fields.kg.max)
    expect(d.values.m).toBe('x60')
    expect(d.values.foc).toBe(true)
    expect(decode(new URLSearchParams('t=nope')).tool).toBe(TOOLS[0].id)
  })

  it('defaults are the 2026 robot: Kraken X60, 7.03125:1, 4 in wheels, 63.2 kg, shooter kV 0.15', () => {
    const d = defaults('drive')
    expect([d.m, d.g, d.kg]).toEqual(['x60', 7.03125, 63.2])
    expect(d.wd).toBeCloseTo(4 * 0.0254, 9)
    expect(defaults('flywheel').kv).toBe(0.15)
  })

  it('every tool has a title, a blurb and plain copy with no em dash', () => {
    for (const t of TOOLS) {
      expect(t.title && t.blurb).toBeTruthy()
      expect(`${t.title} ${t.blurb}`).not.toMatch(/[\u2013\u2014]/)
    }
  })
})

describe('units', () => {
  it('shows metric and imperial and converts back', () => {
    expect(fmt(4.39, 'speed', 'metric')).toBe('4.39 m/s')
    expect(fmt(4.39, 'speed', 'imperial')).toBe('14.4 ft/s')
    expect(fromShown(toShown(63.2, 'mass', 'imperial'), 'mass', 'imperial')).toBeCloseTo(63.2, 9)
    expect(fmt(null, 'speed', 'metric')).toBe('--')
  })
})

describe('reference tables', () => {
  it('the CAN plan is 23 devices with unique IDs, the Pigeon on 41', () => {
    expect(CAN_PLAN).toHaveLength(23)
    expect(new Set(CAN_PLAN.map((r) => r.id)).size).toBe(23)
    expect(CAN_PLAN.find((r) => r.id === 41).device).toMatch(/Pigeon/)
  })
  it('wire and bolt tables are filled', () => {
    expect(WIRE.find((w) => w.breaker.startsWith('40 A')).gauge).toMatch(/12 AWG/)
    expect(BOLTS.find((b) => b.size === '#10-32').tap).toMatch(/#21/)
  })
})
