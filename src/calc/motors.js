// The motor database for the robot calculators (ledger 0041). ONE file: every
// calculator reads its motors from here, and every number carries the source
// it was read from (`SOURCES` below, cited by key on each value set).
//
// Two sets per motor where both exist:
//  - `sheet`: the vendor's published spec sheet (WCP for the Krakens, REV for
//    the NEOs). What the box says.
//  - `dyno`:  the CTRE Motor Testing Lab dyno fits that ReCalc ships
//    (reca.lc/motors, read 2026-12-07; source app/lib/models/Motor.ts in tervay/recalc). What elite
//    teams calculate with, because REV's sheet for the NEO in particular is
//    far below what the motor measures on a dyno.
// A motor with only one published set uses it for both and says so in `note`.
// Values are at 12 V. Torque N*m, current A, speed RPM.
//
// NEVER type a motor number into a calculator or a test from memory: add it
// here with its source, and tests/calc-motors.test.js checks every value set
// names a source that exists.

export const SOURCES = Object.freeze({
  wcpX60: { label: 'WCP Kraken X60 motor performance', url: 'https://docs.wcproducts.com/welcome/electronics/kraken-x60/kraken-x60-motor/overview-and-features/motor-performance', read: '2026-12-07' },
  wcpX44: { label: 'WCP Kraken X44 motor performance', url: 'https://docs.wcproducts.com/welcome/electronics/kraken-x44/kraken-x44-motor/overview-and-features/motor-performance', read: '2026-12-07' },
  revNeo: { label: 'REV brushless motor comparison (NEO V1.1, NEO Vortex)', url: 'https://docs.revrobotics.com/brushless/neo/compare', read: '2026-12-07' },
  revVortex: { label: 'REV brushless motor comparison (NEO V1.1, NEO Vortex)', url: 'https://docs.revrobotics.com/brushless/neo/compare', read: '2026-12-07' },
  falcon: { label: 'Falcon 500 published spec (Team 3255 motor table, CTRE CAD; Polar Robotics)', url: 'https://frcteam3255.github.io/Wiki/Mechanical/Motor%20Specs', read: '2026-12-07' },
  cim: { label: 'CIM published spec (Team 3255 motor table, AndyMark page)', url: 'https://frcteam3255.github.io/Wiki/Mechanical/Motor%20Specs', read: '2026-12-07' },
  recalc: { label: 'ReCalc motor table (CTRE dyno data; reca.lc/motors, source app/lib/models/Motor.ts in tervay/recalc)', url: 'https://www.reca.lc/motors', read: '2026-12-07' },
})

const set = (freeRpm, stallTorque, stallCurrent, freeCurrent, src) => Object.freeze({ freeRpm, stallTorque, stallCurrent, freeCurrent, src })

// `modes`: trap = trapezoidal (any Talon FX), foc = Field Oriented Control,
// which needs a Phoenix Pro license on that Talon. On the 2026 robot only
// Talon FX 16, 17 (shooter) and 22 (intake roller) have Pro.
export const MOTORS = Object.freeze([
  { id: 'x60', name: 'Kraken X60', massKg: 0.544, note: 'Drive, shooter, intake pivot and climber on the 2026 robot.',
    sheet: { trap: set(6000, 7.09, 366, 2, 'wcpX60'), foc: set(5800, 9.37, 483, 2, 'wcpX60') },
    dyno: { trap: set(6065, 7.157, 374.383, 2.83, 'recalc'), foc: set(5784, 9.362, 476.098, 3.496, 'recalc') } },
  { id: 'x44', name: 'Kraken X44', massKg: 0.340, note: 'The hood on the 2026 robot (Talon FX 18).',
    sheet: { trap: set(7758, 4.11, 279, 3, 'wcpX44'), foc: set(7368, 5.01, 329, 3, 'wcpX44') },
    dyno: { trap: set(7757, 4.113, 279.099, 3.156, 'recalc'), foc: set(7367, 5.011, 329.188, 3.231, 'recalc') } },
  { id: 'falcon', name: 'Falcon 500', massKg: 0.567, note: 'The FOC set is CTRE’s Phoenix Pro figure as ReCalc carries it.',
    sheet: { trap: set(6380, 4.69, 257, 1.5, 'falcon'), foc: set(6080, 5.84, 304, 1.5, 'recalc') },
    dyno: { trap: set(6380, 4.69, 257, 1.5, 'recalc'), foc: set(6080, 5.84, 304, 1.5, 'recalc') } },
  { id: 'neo', name: 'NEO', massKg: 0.425, note: 'REV’s sheet is conservative; the CTRE dyno fit ReCalc uses is about 40 percent more torque.',
    sheet: { trap: set(5820, 3, 160, 2.065, 'revNeo') },
    dyno: { trap: set(5906, 4.201, 216.269, 1.782, 'recalc') } },
  { id: 'vortex', name: 'NEO Vortex', massKg: 0.445, note: 'Spark Flex. No FOC mode.',
    sheet: { trap: set(6784, 3.6, 211, 3.62, 'revVortex') },
    dyno: { trap: set(6825, 5.957, 391.091, 5.434, 'recalc') } },
  { id: 'neo550', name: 'NEO 550', massKg: 0.142, note: 'Only the ReCalc table was read for this motor, so both sets are the same.',
    sheet: { trap: set(11710, 1.08, 111, 1.1, 'recalc') },
    dyno: { trap: set(11710, 1.08, 111, 1.1, 'recalc') } },
  { id: 'minion', name: 'Minion', massKg: 0.295, note: 'Talon FXS. Only the ReCalc (CTRE dyno) set was read, so both sets are the same.',
    sheet: { trap: set(7703, 3.173, 211.607, 2.206, 'recalc') },
    dyno: { trap: set(7703, 3.173, 211.607, 2.206, 'recalc') } },
  { id: 'cim', name: 'CIM', massKg: 1.28, note: 'Brushed. For old gearboxes.',
    sheet: { trap: set(5310, 2.425, 131, 2.7, 'cim') },
    dyno: { trap: set(5330, 2.41, 131, 2.7, 'recalc') } },
].map(Object.freeze))

export const DATA_SETS = Object.freeze([
  { id: 'sheet', label: 'Vendor sheet' },
  { id: 'dyno', label: 'Dyno (ReCalc)' },
])

export const motorById = (id) => MOTORS.find((m) => m.id === id) ?? MOTORS[0]
export const hasFoc = (id) => !!motorById(id).sheet.foc

/** The spec set to calculate with. FOC falls back to trapezoidal where a motor has none. */
export function motorSpec(id, { foc = false, data = 'sheet' } = {}) {
  const m = motorById(id)
  const pool = m[data === 'dyno' ? 'dyno' : 'sheet']
  const spec = (foc && pool.foc) || pool.trap
  return { ...spec, id: m.id, name: m.name, foc: !!(foc && pool.foc), data: data === 'dyno' ? 'dyno' : 'sheet' }
}
