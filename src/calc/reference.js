// Reference tables for /robot/calc (ledger 0041). Plain data with a source
// for each table. The CAN plan is the robot's own (robot repo CLAUDE.md, CAN
// ID Map, "re-checked Oct 2026" in Phoenix Tuner X); when the robot changes,
// change it there first and copy it here.

export const CAN_SOURCE = 'Robot repo CLAUDE.md, CAN ID Map (Phoenix Tuner X names), read 2026-12-07'
export const CAN_PLAN = Object.freeze([
  [1, 'Talon FX', 'Back Right turn', 'Swerve'], [2, 'Talon FX', 'Front Right turn', 'Swerve'],
  [3, 'Talon FX', 'Back Left drive', 'Swerve'], [4, 'Talon FX', 'Back Right drive', 'Swerve'],
  [5, 'Talon FX', 'Front Left turn', 'Swerve'], [6, 'Talon FX', 'Front Left drive', 'Swerve'],
  [7, 'Talon FX', 'Back Left turn', 'Swerve'], [8, 'Talon FX', 'Front Right drive', 'Swerve'],
  [9, 'CANcoder', 'Front Right', 'Swerve'], [10, 'CANcoder', 'Front Left', 'Swerve'],
  [11, 'CANcoder', 'Back Left', 'Swerve'], [12, 'CANcoder', 'Back Right', 'Swerve'],
  [13, 'Talon FX', 'Spindex', 'Indexer'], [14, 'Talon FX', 'AngleShooter', 'Turret'],
  [15, 'Talon FX', 'UpTakeChannelForShooter', 'Uptake'], [16, 'Talon FX (Pro)', 'Shooter Bottom', 'Shooter leader'],
  [17, 'Talon FX (Pro)', 'Shooter Bottom', 'Shooter follower'], [18, 'Talon FX (Kraken X44)', 'Shooter Top', 'Hood'],
  [19, 'Talon FX', 'Elevator', 'Climber'], [20, 'Talon FX', 'Right Ground Intake Raise', 'Intake pivot leader'],
  [21, 'Talon FX', 'Left Ground Intake Raise', 'Intake pivot follower'], [22, 'Talon FX (Pro)', 'Intake motor(22)', 'Intake roller'],
  [41, 'Pigeon 2', 'Pigeon 2', 'Swerve gyro'],
].map(([id, device, name, use]) => Object.freeze({ id, device, name, use })))
export const CAN_FREE = 'Free for new devices: 23 to 40, 42 to 50, 52 and up. A new CTRE device ships as ID 0: set its ID in Tuner X first.'

export const BOLT_SOURCE = 'Standard 75 percent thread tap drills and free-fit clearance holes (Machinery’s Handbook tables; ISO 273 medium for metric)'
export const BOLTS = Object.freeze([
  { size: '#4-40', tap: '#43 (0.0890 in)', clear: '#30 (0.1285 in)', use: 'Small brackets, sensors' },
  { size: '#6-32', tap: '#36 (0.1065 in)', clear: '#25 (0.1495 in)', use: 'Electronics mounts' },
  { size: '#8-32', tap: '#29 (0.1360 in)', clear: '#16 (0.1770 in)', use: 'Light brackets' },
  { size: '#10-24', tap: '#25 (0.1495 in)', clear: '#7 (0.2010 in)', use: 'Coarse thread in soft parts' },
  { size: '#10-32', tap: '#21 (0.1590 in)', clear: '#7 (0.2010 in)', use: 'The FRC standard: gearboxes, tube, gussets' },
  { size: '1/4-20', tap: '#7 (0.2010 in)', clear: 'H (0.2660 in)', use: 'Heavy loads, pivots' },
  { size: '5/16-18', tap: 'F (0.2570 in)', clear: 'Q (0.3320 in)', use: 'Shoulder bolts, big pivots' },
  { size: 'M3 x 0.5', tap: '2.5 mm', clear: '3.4 mm', use: 'Electronics, cameras' },
  { size: 'M4 x 0.7', tap: '3.3 mm', clear: '4.5 mm', use: 'Motor faces on some metric parts' },
  { size: 'M5 x 0.8', tap: '4.2 mm', clear: '5.5 mm', use: 'Metric brackets' },
  { size: 'M6 x 1.0', tap: '5.0 mm', clear: '6.6 mm', use: 'Metric heavy loads' },
])

export const PITCH_SOURCE = 'WCP belts and pulleys guide (pitches, minimum center distance) and standard gear geometry'
export const PITCHES = Object.freeze([
  { name: '20 DP gear', pitch: '20 teeth per inch of pitch diameter', pd: 'teeth / 20 in', center: '(N1 + N2) / 40 in', use: 'Most FRC gearboxes and spur gears' },
  { name: '32 DP gear', pitch: '32 teeth per inch of pitch diameter', pd: 'teeth / 32 in', center: '(N1 + N2) / 64 in', use: 'Small pinions' },
  { name: 'HTD 5 mm belt', pitch: '5 mm (0.1969 in)', pd: 'teeth x 5 mm / pi', center: 'Use the Belts tool', use: 'Drive stages, shooters, intakes' },
  { name: 'GT2 3 mm belt', pitch: '3 mm (0.1181 in)', pd: 'teeth x 3 mm / pi', center: 'Use the Belts tool', use: 'Light, fast stages' },
  { name: '#25 chain', pitch: '0.250 in', pd: '0.25 / sin(180° / N) in', center: 'Use the Belts tool', use: 'Light arms, intakes' },
  { name: '#35 chain', pitch: '0.375 in', pd: '0.375 / sin(180° / N) in', center: 'Use the Belts tool', use: 'Heavy arms, climbers' },
])
export const BELT_TIP = 'WCP suggests running a belt slightly loose on low-load stages: minus 0.015 to 0.020 in for intake rollers and conveyors, minus 0.000 to 0.003 in on a first reduction.'

export const WIRE_SOURCE = 'Team 3255 wiring cheat sheet (gauge to breaker standard) and the WPILib Introduction to FRC Robot Wiring (6 AWG battery and main breaker leads). Check the current season’s manual before inspection.'
export const WIRE = Object.freeze([
  { breaker: '120 A main breaker', gauge: '6 AWG', note: 'Battery to main breaker to PDH. A burnt lug trips the breaker early (Beach Blitz, Oct 31).' },
  { breaker: '40 A breaker', gauge: '12 AWG (10 AWG also fine)', note: 'Each drive and mechanism motor controller' },
  { breaker: '30 A breaker', gauge: '14 AWG', note: 'Neither source read lists a 30 A row. Confirm in the game manual before you use one.' },
  { breaker: '20 A breaker or fuse', gauge: '18 AWG', note: 'Small motors, radio power module feeds' },
  { breaker: '5 A breaker or 10 A fuse', gauge: '22 AWG', note: 'Sensors, CAN and low-current devices' },
])
