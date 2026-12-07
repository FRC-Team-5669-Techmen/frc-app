---
title: "Robot design calculators: /robot/calc with motors, drivetrain, arm, elevator, shooter, roller, belts and reference tables"
date: 2026-12-07
branches: [claude/lane-0041-calc]
commits: []
migrations: []
subsystems: ["Robot design calculators", "Navigation"]
---

The roadmap's "Calculators and reference tables for robot design", built as a lane of the 2026-12-07 parallel run (ledger 0041). An earlier agent on this lane was stopped by a usage limit with the pure modules written and uncommitted in `src/calc/`; this session reviewed them, kept them, corrected the NEO data and American spelling, and built the page, tests, spec and docs.

## Research, before building

Read 2026-12-07. What each source changed in the build:

1. **ReCalc** (reca.lc/motors, source `app/lib/models/Motor.ts` in tervay/recalc): the motor table elite teams calculate with, CTRE dyno fits. Read live and matched to the earlier agent's numbers (Kraken X60 6,065 RPM / 7.16 N·m / 374 A / 2.8 A; FOC 5,784 / 9.36 / 476 / 3.5; NEO 5,906 / 4.20 / 216 / 1.8; Vortex 6,825 / 5.96 / 391 / 5.4). It is the `dyno` set. The GitHub API refused the repository in this session, so the site was read instead.
2. **WCP Kraken X60 motor performance** (docs.wcproducts.com): 6,000 RPM, 7.09 N·m, 366 A, 2 A, 1,108 W; FOC 5,800, 9.37, 483, 2, 1,405 W. The `sheet` set, and the peak power is a test target (the model reproduces both within 2 percent).
3. **WCP Kraken X44 motor performance**: 7,758 / 4.11 / 279 / 3; FOC 7,368 / 5.01 / 329 / 3.
4. **REV brushless comparison** (docs.revrobotics.com/brushless/neo/compare): NEO V1.1 5,820 RPM, 3 N·m, 160 A, 2.065 A; Vortex 6,784, 3.6, 211, 3.62. **The earlier agent had REV's old NEO sheet (5,676 / 2.6 / 105 / 1.8); corrected.**
5. **Team 3255 wiki, Motor Specs**: Falcon 500 6,380 / 4.69 / 257 / 1.5 and CIM 5,310 / 2.425 / 131 / 2.7, confirmed.
6. **JVN Mechanical Design Calculator** (Game Manual 0's guide): about 5 percent loss per stage, efficiency as 0.95 to the number of stages. That is the efficiency hint on every tool.
7. **MBHS 2026 flywheel calculations paper** (robot.mbhs.edu): the corrected single-wheel shot, v = 2 Iw Vs / (4 Iw + Ib rw²/rb² + mb rw²), at most 50 percent of the wheel's lost energy into the ball, and the finding that ReCalc's energy form halves the effective inertia. The earlier agent's `flywheelShot` turned out to be exactly this form; a test now proves it, and the half-surface-speed limit.
8. **Team 3255 wiring cheat sheet** and **WPILib Introduction to FRC Robot Wiring**: 10 or 12 AWG on 40 A, 18 AWG on 20 A, 22 AWG on 5 A or a 10 A fuse; 6 AWG battery and main breaker leads. Neither lists a 30 A row, and the table says so instead of filling it.
9. **The robot repo's own CLAUDE.md** (FRC-Team-5669-Techmen/2026-5669-Official): every default and two test targets: the drivetrain's 4.39 m/s at 12 V (Kraken X60 FOC, 7.03125:1, 4 in wheels) and the slip current near 60 A for a 60 kg robot at mu 1.1, plus kT about 0.0194 N·m/A and the shooter's measured hold of about 4,720 RPM from kV 0.15.
10. **WCP belts guide** (via the earlier agent's notes): the equal-pulley formula C = (belt teeth - pulley teeth) / 2 x pitch, which the exact wrap solver reduces to (tested), and the slightly-loose belt tip.

Not adopted: the AMB design spreadsheet's per-team inputs (Google Sheets, not readable as a page here) and a chart library (none ships in the app; a 90-line SVG chart does lines, reference lines, markers and a crosshair).

## What shipped

- `/robot/calc` with eight tools: Motors (two motors' torque, power and current curves and a comparison table), Drive (top speed, sprint time, slip current, current over time, a warning when the stator limit is above slip), Arm, Elevator and climber (cascade rigging), Flywheel shooter (spin-up, exit speed, dip per ball, recovery, the measured-kV hold speed), Intake roller (surface speed against the drivetrain, by ratio), Belts, chain and gears (exact center distance, a to-scale drawing, the nearest loops with a Use button, gear centers), Tables (CAN plan, bolts and taps, pitch, wire and breakers, every motor value with its source link).
- Units toggle, vendor sheet or dyno data, Reset to our robot, every input in the URL.
- A Robot hub tile, a featureGuide entry (so Search and the tour library carry it), search words, a fixture route, a What's new entry, `IconCalc`.

## Measured

- `tests/calc-physics.test.js` 24 tests and `tests/calc-state.test.js` 8, every published-number assertion beside a positive control.
- `robot-calc` feature spec: 55 of 55 at 375, 1152 and 1440.
- Full gate numbers are in the commit report.

## Not verified

- No calculator was checked against a measured mechanism on the robot; the defaults marked Assumed (arm, climber gearbox and spool, shooter wheel size and inertia, roller gearbox) are not in the robot code.
- The bolt and tap table is the standard 75 percent thread table, not re-read from a page this session.
- Real phones were not used; the 375 run is Chromium with touch emulation.
