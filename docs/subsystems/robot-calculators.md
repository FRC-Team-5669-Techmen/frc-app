# Robot design calculators

Ledger 0041, 2026-12-07. `/robot/calc`, a tile on the Robot hub, in Search (featureGuide plus search words in `src/navigation.js`) and so in the guided tour's feature library. Everyone signed in can open it. It reads and writes no team data: no Supabase call on any tool.

## Files

- `src/calc/motors.js`: the motor database, ONE file. Each motor carries two value sets, `sheet` (the vendor spec sheet: WCP for the Krakens, REV's comparison page for NEO and Vortex, Team 3255's table for Falcon and CIM) and `dyno` (CTRE dyno fits as ReCalc carries them, reca.lc/motors), with FOC sets where the motor has FOC. Every set names a key in `SOURCES` (label, URL, date read). **Never type a motor number anywhere else**; add it here with its source. `tests/calc-physics.test.js` checks every set names a real source and that the X60 and NEO numbers equal the pages as read.
- `src/calc/physics.js`: pure math, SI in and out. The linear DC motor model (R, kT, kV from stall and free points, free current as friction, an optional stator limit), stepped at 1 ms explicit Euler: `drivetrain`, `arm`, `elevator`, `flywheel` with `flywheelShot`, `roller`, `motorCurve`, `motorSummary`.
- `src/calc/drives.js`: belt and chain center distance solved exactly from the wrap geometry (bisection), nearest loops, gear centers, stacked ratios. Inches.
- `src/calc/state.js`: one schema per tool (default, bounds, type). `decode` and `encode` are the URL: only values that differ from the default are written, so `/robot/calc?t=drive` is the robot as built. Garbage falls back to the default and numbers clamp. `ASSUMED` names each default the robot repo does not state; the page prints it beside the field.
- `src/calc/reference.js`: the CAN plan (copied from the robot repo's CAN ID Map), bolts and taps, gear and belt pitch, wire size per breaker, each table with its source.
- `src/calc/units.js`, `Chart.jsx` (SVG line chart, no chart library, a crosshair readout), `controls.jsx` (slider with a typed box, pick list, segmented buttons, stat), `CalcPage.jsx`, `calc.css`.

## Rules

- **Defaults are the 2026 robot** (robot repo `CLAUDE.md`, read 2026-12-07): Kraken X60, 7.03125:1, 4 in wheels, 63.2 kg, mu 1.1, 70 A slip current, shooter kV 0.15 and kS 0.2, a 150 RPM ready band, CAN IDs. When the robot changes, change the robot repo first, then `state.js` and `reference.js`.
- **The flywheel shot is the momentum model**: v = 2 Iw Vs / (4 Iw + Ib rw²/rb² + mb rw²), which is Team 449's model as corrected in the MBHS 2026 flywheel paper (ReCalc's energy form treats the transfer as lossless and halves the effective inertia). A single wheel gives the ball at most half the energy the wheel loses; a test holds that.
- **Measured beats modeled.** With a measured kV and kS the flywheel tool shows the speed a voltage can actually hold, which the bare motor model overstates (our 0.15 holds about 4,720 RPM at 12 V, as the robot repo says).
- Tactical HUD tokens only, gold for the active choice and the headline number, 44px controls, inputs left and results right from 1100px, results first below it, a second results column from 1500px. No em dashes, sentence case.

## Tests

`tests/calc-physics.test.js` (motor data against the pages, WCP's published X60 peak power, 4.39 m/s top speed, the robot repo's slip current, closed-form spin-up, the corrected shot model, WCP's equal-pulley belt formula) and `tests/calc-state.test.js` (URL round trip, clamping, defaults, units, tables). `tools/e2e/features/robot-calc.mjs` drives the page at 375, 1152 and 1440.

### Build season checks

Run `node tools/e2e/build-inputs.mjs` for the phone controls and `npx vitest run tests/build-weeks-calc.test.js` for the independent calculations. Drive links use `distance` for meters and still accept numeric `d` from old links. The motor table selector keeps `d=dyno`. Static lifts use the torque available at the selected voltage and current. Fast mechanical responses stop at torque balance within a simulation step. A long elevator run can exceed the six second chart without stalling. The flywheel flags a modeled target capped below free speed.
