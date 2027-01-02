import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { TOOLS, ASSUMED, decode, encode, toolById } from './state.js'
import { MOTORS, DATA_SETS, SOURCES, motorById, hasFoc } from './motors.js'
import { motorModel, motorSummary, motorCurve, drivetrain, arm, elevator, flywheel, roller } from './physics.js'
import { BELTS, beltById, centerDistance, nearestLoops, gearCenter, pitchRadius } from './drives.js'
import { CAN_PLAN, CAN_FREE, CAN_SOURCE, BOLTS, BOLT_SOURCE, PITCHES, PITCH_SOURCE, BELT_TIP, WIRE, WIRE_SOURCE } from './reference.js'
import { fmt, num } from './units.js'
import Chart from './Chart.jsx'
import { Slider, Pick, Segmented, MotorPicker, Stat } from './controls.jsx'
import './calc.css'

// Robot design calculators (ledger 0041): /robot/calc?t=<tool>. Every input
// lives in the address, so a link reopens the same numbers. The math is in
// physics.js and drives.js; this file only lays it out.

const C1 = 'var(--gold)', C2 = 'var(--info)', C3 = 'var(--ok)', C4 = 'var(--steel)'
const IN = 0.0254

export default function CalcPage() {
  const [params, setParams] = useSearchParams()
  const state = useMemo(() => decode(params), [params])
  const { tool, units, data, values } = state
  const write = (next) => setParams(new URLSearchParams(encode({ ...state, ...next })), { replace: true })
  const set = (k, v) => write({ values: { ...values, [k]: v } })
  const t = toolById(tool)
  const ctx = { values, set, units, data, assumed: ASSUMED[tool] ?? {} }

  return (
    <main className="cx-wrap" data-page="robot-calc" data-tool={tool}>
      <header className="cx-head">
        <div>
          <Link to="/robot" className="cx-back">Robot</Link>
          <h1 className="cx-title">Design calculators</h1>
          <p className="cx-sub">Pick a mechanism, move the sliders, read the chart. Starts on our 2026 robot. The address bar holds every number, so copy it to share.</p>
        </div>
        <div className="cx-globals">
          <Segmented label="Units" k="units" value={units} onChange={(u) => write({ units: u })} options={[{ value: 'metric', label: 'Metric' }, { value: 'imperial', label: 'Imperial' }]} />
          <Segmented label="Motor data" k="data" value={data} onChange={(d) => write({ data: d })} options={DATA_SETS.map((d) => ({ value: d.id, label: d.label }))} />
          <button type="button" className="cx-chip" onClick={() => write({ values: Object.fromEntries(Object.entries(t.fields).map(([k, f]) => [k, f.def])) })}>Reset to our robot</button>
        </div>
      </header>

      <nav className="cx-tabs" aria-label="Calculators">
        {TOOLS.map((x) => (
          <Link key={x.id} to={`/robot/calc?t=${x.id}`} className={`cx-tab${x.id === tool ? ' is-on' : ''}`} aria-current={x.id === tool ? 'page' : undefined} data-tool-tab={x.id}>{x.short}</Link>
        ))}
      </nav>

      <section className="cx-tool" aria-labelledby="cx-tool-title">
        <div className="cx-tool-head">
          <h2 id="cx-tool-title" className="cx-tool-title">{t.title}</h2>
          <p className="cx-tool-blurb">{t.blurb}</p>
        </div>
        {tool === 'motors' && <MotorsTool {...ctx} />}
        {tool === 'drive' && <DriveTool {...ctx} />}
        {tool === 'arm' && <ArmTool {...ctx} />}
        {tool === 'elevator' && <ElevatorTool {...ctx} />}
        {tool === 'flywheel' && <FlywheelTool {...ctx} />}
        {tool === 'roller' && <RollerTool {...ctx} />}
        {tool === 'belt' && <BeltTool {...ctx} />}
        {tool === 'reference' && <ReferenceTool {...ctx} />}
      </section>

      <footer className="cx-foot">
        <span>Model: the linear DC motor model used by ReCalc, the JVN calculator and WPILib, stepped every millisecond. Real robots lose more to friction and battery sag: check against the robot.</span>
        <span>Motor data: {data === 'dyno' ? 'CTRE dyno fits as ReCalc carries them' : 'vendor spec sheets'}. Sources are listed on the Tables tab, Motors.</span>
      </footer>
    </main>
  )
}

// Shared bits ---------------------------------------------------------------
const Layout = ({ inputs, children }) => (
  <div className="cx-grid">
    <div className="cx-inputs" role="group" aria-label="Inputs">{inputs}</div>
    <div className="cx-results">{children}</div>
  </div>
)
const Stats = ({ children }) => <div className="cx-stats">{children}</div>
const common = (values, data) => ({ motor: values.m, foc: values.foc && hasFoc(values.m), data, voltage: values.v, currentLimit: values.lim, efficiency: values.eff, motors: values.n })
const ratioPresets = (list) => list.map((r) => ({ label: `${r}:1`, value: r }))
const Volts = ({ values, set, tool }) => <Slider label="Battery voltage" k="v" value={values.v} onChange={(v) => set('v', v)} min={toolById(tool).fields.v.min} max={13} step={0.1} digits={1} hint="12 V is a fresh battery under light load. Try 10.5 V for late in a match." />
const Limit = ({ values, set, hint }) => <Slider label="Stator current limit (0 = none)" k="lim" value={values.lim} onChange={(v) => set('lim', v)} min={0} max={200} step={5} digits={0} hint={hint} />
const Eff = ({ values, set, assumed }) => <Slider label="Efficiency" k="eff" value={values.eff} onChange={(v) => set('eff', v)} min={0.5} max={1} step={0.01} digits={2} assumed={assumed.eff} hint="About 0.95 per gear or belt stage (JVN)." />

// Motors --------------------------------------------------------------------
function MotorsTool({ values, set, units, data }) {
  const a = motorModel(values.m, { foc: values.foc, data }), b = motorModel(values.c, { foc: values.foc, data })
  const ca = motorCurve(a, values.v), cb = motorCurve(b, values.v)
  const sa = motorSummary(a, values.v), sb = motorSummary(b, values.v)
  const pick = (k, label) => <Pick label={label} k={k} value={values[k]} onChange={(v) => set(k, v)} options={MOTORS.map((m) => ({ value: m.id, label: m.name }))} />
  const row = (label, f) => <tr><th scope="row">{label}</th><td>{f(sa, a)}</td><td>{f(sb, b)}</td></tr>
  return (
    <Layout inputs={<>
      {pick('m', 'Motor A')}{pick('c', 'Motor B')}
      <div className="cx-field" data-field="foc"><span className="cx-label">Commutation</span>
        <Segmented label="Commutation" value={values.foc ? 'foc' : 'trap'} onChange={(v) => set('foc', v === 'foc')} options={[{ value: 'trap', label: 'Standard' }, { value: 'foc', label: 'FOC where it exists' }]} />
      </div>
      <Volts tool="motors" values={values} set={set} />
      <p className="cx-hint">{motorById(values.m).note}</p>
    </>}>
      <Chart title="Torque against speed" testid="motor-torque" xLabel="Motor speed (RPM)" yLabel={`Torque (${units === 'imperial' ? 'in·lbf' : 'N·m'})`}
        series={[{ name: a.name + (a.foc ? ' FOC' : ''), color: C1, points: ca.map((p) => [p.rpm, units === 'imperial' ? p.torque * 8.85075 : p.torque]) },
          { name: b.name + (b.foc ? ' FOC' : ''), color: C2, points: cb.map((p) => [p.rpm, units === 'imperial' ? p.torque * 8.85075 : p.torque]) }]} />
      <Chart title="Power and current" testid="motor-power" xLabel="Motor speed (RPM)" yLabel="Watts / amps"
        series={[{ name: `${a.name} power (W)`, color: C1, points: ca.map((p) => [p.rpm, p.power]) }, { name: `${b.name} power (W)`, color: C2, points: cb.map((p) => [p.rpm, p.power]) },
          { name: `${a.name} current (A)`, color: C1, dash: '5 4', width: 1.5, points: ca.map((p) => [p.rpm, p.current]) }, { name: `${b.name} current (A)`, color: C2, dash: '5 4', width: 1.5, points: cb.map((p) => [p.rpm, p.current]) }]} />
      <div className="cx-table-wrap"><table className="cx-table" data-table="motor-compare">
        <thead><tr><th scope="col">At {num(values.v, 1)} V</th><th scope="col">{a.name}{a.foc ? ' FOC' : ''}</th><th scope="col">{b.name}{b.foc ? ' FOC' : ''}</th></tr></thead>
        <tbody>
          {row('Free speed', (s) => `${num(s.freeRpm, 0)} RPM`)}
          {row('Stall torque', (s) => fmt(s.stallTorque, 'torque', units))}
          {row('Stall current', (s) => `${num(s.stallCurrent, 0)} A`)}
          {row('Peak power', (s) => `${num(s.peakPower, 0)} W at ${num(s.peakPowerRpm, 0)} RPM`)}
          {row('Best efficiency', (s) => `${num(s.peakEfficiency * 100, 0)} % at ${num(s.peakEfficiencyRpm, 0)} RPM`)}
          {row('kT (torque per amp)', (s) => `${num(s.kT, 4)} N·m/A`)}
          {row('kV (speed per volt)', (s) => `${num(s.kVrpm, 0)} RPM/V`)}
          {row('Mass', (_, m) => fmt(motorById(m.id).massKg, 'mass', units, 2))}
        </tbody>
      </table></div>
    </Layout>
  )
}

// Drivetrain ----------------------------------------------------------------
function DriveTool({ values, set, units, data, assumed }) {
  const r = drivetrain({ ...common(values, data), ratio: values.g, wheelDiameter: values.wd, mass: values.kg, mu: values.mu, distance: values.d, tMax: 4 })
  const vs = units === 'imperial' ? 3.28084 : 1
  // Show the sprint and a little after it, not four seconds of cruising.
  const tEnd = Math.min(4, Math.max(1.5, Math.max(r.timeTo95 ?? 4, r.timeToDistance ?? 0) * 1.25))
  const pts = r.points.filter((p) => p.t <= tEnd + 1e-9)
  return (
    <Layout inputs={<>
      <MotorPicker values={values} set={set} countMax={8} />
      <Slider label="Gear ratio (motor turns per wheel turn)" k="g" value={values.g} onChange={(v) => set('g', v)} min={3} max={15} step={0.01} digits={5} presets={ratioPresets([5.36, 6.12, 6.75, 7.03125, 8.14])} hint="Common swerve ratios. Ours is 7.03125." />
      <Slider label="Wheel diameter" k="wd" value={values.wd} onChange={(v) => set('wd', v)} kind="small" units={units} min={2 * IN} max={6 * IN} presets={[{ label: '3 in', value: 3 * IN }, { label: '4 in', value: 4 * IN }]} hint="Worn tread is smaller: measure it (robot repo, Wheel radius)." />
      <Slider label="Robot mass with bumpers and battery" k="kg" value={values.kg} onChange={(v) => set('kg', v)} kind="mass" units={units} min={20} max={80} step={0.1} />
      <Slider label="Wheel grip (coefficient of friction)" k="mu" value={values.mu} onChange={(v) => set('mu', v)} min={0.5} max={1.6} step={0.05} digits={2} hint="1.1 is new tread on carpet." />
      <Limit values={values} set={set} hint="Our slip current is 70 A (TunerConstants)." />
      <Eff values={values} set={set} assumed={assumed} />
      <Volts tool="drive" values={values} set={set} />
      <Slider label="Sprint distance" k="d" value={values.d} onChange={(v) => set('d', v)} kind="length" units={units} min={1} max={16} step={0.1} />
    </>}>
      <Stats>
        <Stat k="free" label="Top speed" value={fmt(r.freeSpeed, 'speed', units)} sub={`about ${fmt(r.adjustedSpeed, 'speed', units)} with losses`} tone="gold" />
        <Stat k="sprint" label={`Sprint ${fmt(values.d, 'length', units, 1)}`} value={r.timeToDistance === null ? 'Over 4 s' : `${num(r.timeToDistance, 2)} s`} />
        <Stat k="slip" label="Wheels slip at" value={`${num(r.slipCurrent, 0)} A`} sub="per motor" tone={values.lim > 0 && values.lim > r.slipCurrent ? 'warn' : null} />
        <Stat k="peak" label="Peak current" value={`${num(r.peakCurrent, 0)} A`} sub={`per motor, ${num(r.peakCurrent * values.n, 0)} A total`} />
      </Stats>
      {values.lim > 0 && values.lim > r.slipCurrent && <p className="cx-note" data-note="slip">The current limit is above the slip current: the wheels will spin before the limit does anything. Lower it toward {num(r.slipCurrent, 0)} A.</p>}
      <Chart title="Sprint from rest" testid="drive-sprint" xLabel="Time (s)" yLabel={`Speed (${units === 'imperial' ? 'ft/s' : 'm/s'})`}
        xMax={tEnd} series={[{ name: 'Speed', color: C1, points: pts.map((p) => [p.t, p.v * vs]) }]} hLines={[{ y: r.freeSpeed * vs, label: 'Top speed' }]}
        vLines={r.timeToDistance !== null ? [{ x: r.timeToDistance, label: `${fmt(values.d, 'length', units, 1)} reached` }] : []} />
      <Chart title="Current per motor" testid="drive-current" xLabel="Time (s)" yLabel="Amps"
        xMax={tEnd} series={[{ name: 'Current', color: C2, points: pts.map((p) => [p.t, p.current]) }]} hLines={[{ y: r.slipCurrent, label: 'Slip' }]} />
    </Layout>
  )
}

// Arm -----------------------------------------------------------------------
function ArmTool({ values, set, units, data, assumed }) {
  const r = arm({ ...common(values, data), ratio: values.g, mass: values.kg, length: values.l, start: values.a0, end: values.a1, tMax: 5 })
  const deg = 180 / Math.PI
  return (
    <Layout inputs={<>
      <MotorPicker values={values} set={set} />
      <Slider label="Gear ratio" k="g" value={values.g} onChange={(v) => set('g', v)} min={5} max={300} step={1} digits={0} presets={ratioPresets([25, 50, 75, 100, 150])} assumed={assumed.g} />
      <Slider label="Arm mass" k="kg" value={values.kg} onChange={(v) => set('kg', v)} kind="mass" units={units} min={0.2} max={30} step={0.1} assumed={assumed.kg} />
      <Slider label="Pivot to center of mass" k="l" value={values.l} onChange={(v) => set('l', v)} kind="length" units={units} min={0.05} max={1.5} step={0.01} assumed={assumed.l} />
      <Slider label="Start angle (0 = flat)" k="a0" value={values.a0} onChange={(v) => set('a0', v)} kind="angle" units={units} min={-Math.PI / 2} max={Math.PI} step={Math.PI / 180} />
      <Slider label="End angle" k="a1" value={values.a1} onChange={(v) => set('a1', v)} kind="angle" units={units} min={-Math.PI / 2} max={Math.PI} step={Math.PI / 180} />
      <Limit values={values} set={set} />
      <Eff values={values} set={set} assumed={assumed} />
      <Volts tool="arm" values={values} set={set} />
    </>}>
      <Stats>
        <Stat k="time" label="Time to move" value={r.stalled ? 'Stalls' : `${num(r.time, 2)} s`} tone={r.stalled ? 'fault' : 'gold'} sub={r.stalled ? `stops near ${num(r.stallAngle * deg, 0)}°` : null} />
        <Stat k="hold" label="Current to hold flat" value={`${num(r.holdCurrent, 1)} A`} sub="per motor" />
        <Stat k="peak" label="Peak current" value={`${num(r.peakCurrent, 0)} A`} sub="per motor" />
        <Stat k="max" label="Heaviest load held flat" value={fmt(r.maxLoadMassAtLength, 'mass', units)} sub={`at ${fmt(values.l, 'length', units)}`} />
      </Stats>
      <Chart title="Angle over time" testid="arm-angle" xLabel="Time (s)" yLabel="Angle (°)" yMin={Math.min(0, values.a0 * deg)}
        series={[{ name: 'Angle', color: C1, points: r.points.map((p) => [p.t, p.angle * deg]) }]} hLines={[{ y: values.a1 * deg, label: 'Target' }]} />
      <Chart title="Current per motor" testid="arm-current" xLabel="Time (s)" yLabel="Amps"
        series={[{ name: 'Current', color: C2, points: r.points.map((p) => [p.t, p.current]) }]} hLines={[{ y: r.holdCurrent, label: 'Hold' }]} />
    </Layout>
  )
}

// Elevator ------------------------------------------------------------------
function ElevatorTool({ values, set, units, data, assumed }) {
  const r = elevator({ ...common(values, data), ratio: values.g, spoolDiameter: values.sd, stages: Number(values.st), mass: values.kg, travel: values.h, tMax: 6 })
  const ls = units === 'imperial' ? 3.28084 : 1
  const canLift = r.maxLoad >= values.kg
  return (
    <Layout inputs={<>
      <MotorPicker values={values} set={set} />
      <Slider label="Gear ratio" k="g" value={values.g} onChange={(v) => set('g', v)} min={2} max={100} step={0.5} digits={1} presets={ratioPresets([5, 9, 12, 20, 25])} assumed={assumed.g} />
      <Slider label="Spool or pulley diameter" k="sd" value={values.sd} onChange={(v) => set('sd', v)} kind="small" units={units} min={0.25 * IN} max={3 * IN} assumed={assumed.sd} />
      <Pick label="Rigging" k="st" value={values.st} onChange={(v) => set('st', v)} options={[{ value: '1', label: 'Continuous (carriage moves with the cable)' }, { value: '2', label: 'Cascade, 2 stages' }, { value: '3', label: 'Cascade, 3 stages' }]} hint="Cascade moves faster and pulls harder on the motor." />
      <Slider label="Load lifted" k="kg" value={values.kg} onChange={(v) => set('kg', v)} kind="mass" units={units} min={1} max={80} step={0.1} hint="63.2 kg is the whole robot, for a climb." />
      <Slider label="Travel" k="h" value={values.h} onChange={(v) => set('h', v)} kind="length" units={units} min={0.05} max={2} step={0.01} />
      <Limit values={values} set={set} hint="Our climber runs 40 A stator." />
      <Eff values={values} set={set} assumed={assumed} />
      <Volts tool="elevator" values={values} set={set} />
    </>}>
      <Stats>
        <Stat k="time" label="Time to travel" value={r.stalled ? 'Cannot lift' : r.time === null ? 'Over 6 s' : `${num(r.time, 2)} s`} tone={r.stalled ? 'fault' : 'gold'} />
        <Stat k="max" label="Most it can lift" value={fmt(r.maxLoad, 'mass', units)} tone={canLift ? null : 'fault'} sub={canLift ? `${num((r.maxLoad / values.kg) * 100, 0)} % of the load` : 'below the load'} />
        <Stat k="hold" label="Current to hold" value={`${num(r.holdCurrent, 1)} A`} sub="per motor" />
        <Stat k="free" label="Top speed" value={fmt(r.freeSpeed, 'speed', units)} />
      </Stats>
      <Chart title="Height over time" testid="elevator-height" xLabel="Time (s)" yLabel={`Height (${units === 'imperial' ? 'ft' : 'm'})`}
        series={[{ name: 'Height', color: C1, points: r.points.map((p) => [p.t, p.x * ls]) }]} hLines={[{ y: values.h * ls, label: 'Top' }]} />
      <Chart title="Current per motor" testid="elevator-current" xLabel="Time (s)" yLabel="Amps"
        series={[{ name: 'Current', color: C2, points: r.points.map((p) => [p.t, p.current]) }]} hLines={[{ y: r.holdCurrent, label: 'Hold' }]} />
    </Layout>
  )
}

// Flywheel ------------------------------------------------------------------
function FlywheelTool({ values, set, units, data, assumed }) {
  const r = flywheel({ ...common(values, data), ratio: values.g, inertia: values.j, targetRpm: values.rpm, readyBandRpm: values.band, wheelDiameter: values.wd, ballMass: values.bm, ballDiameter: values.bd, mode: values.mode, kV: values.kv, kS: values.ks })
  const shift = r.spinUpTime ?? (r.spinPoints.at(-1)?.t ?? 0)
  const rec = r.recoveryPoints.map((p) => [shift + 0.15 + p.t, p.rpm])
  return (
    <Layout inputs={<>
      <MotorPicker values={values} set={set} />
      <Slider label="Target wheel speed" k="rpm" value={values.rpm} onChange={(v) => set('rpm', v)} min={500} max={7000} step={50} digits={0} hint="Elite 2026 teams shot at 24 to 50 percent of free speed (robot repo research)." />
      <Slider label="Ratio (motor turns per wheel turn)" k="g" value={values.g} onChange={(v) => set('g', v)} min={0.25} max={4} step={0.05} digits={2} presets={ratioPresets([0.5, 0.75, 1, 1.5, 2])} assumed={assumed.g} />
      <Slider label="Wheel diameter" k="wd" value={values.wd} onChange={(v) => set('wd', v)} kind="small" units={units} min={2 * IN} max={8 * IN} assumed={assumed.wd} />
      <Slider label="Spinning inertia (wheels and shafts)" k="j" value={values.j} onChange={(v) => set('j', v)} kind="inertia" units={units} min={0.5 / 3417.17} max={40 / 3417.17} step={0.25 / 3417.17} assumed={assumed.j} />
      <Pick label="Shooter type" k="mode" value={values.mode} onChange={(v) => set('mode', v)} options={[{ value: 'hooded', label: 'Hooded (one wheel, ball rolls on the hood)' }, { value: 'dual', label: 'Two wheels, counter-spinning' }]} />
      <Slider label="Ball mass" k="bm" value={values.bm} onChange={(v) => set('bm', v)} kind="mass" units={units} min={0.05} max={1} step={0.005} digits={units === 'imperial' ? 2 : 3} />
      <Slider label="Ball diameter" k="bd" value={values.bd} onChange={(v) => set('bd', v)} kind="small" units={units} min={2 * IN} max={10 * IN} />
      <Slider label="Ready band" k="band" value={values.band} onChange={(v) => set('band', v)} min={10} max={500} step={10} digits={0} hint="Our robot fires within 150 RPM." />
      <Limit values={values} set={set} />
      <Slider label="Measured kV (V per motor rot/s, 0 = skip)" k="kv" value={values.kv} onChange={(v) => set('kv', v)} min={0} max={0.5} step={0.005} digits={3} hint="Ours: 0.15 (Shot Map Day, Oct 26)." />
      <Slider label="Measured kS (V)" k="ks" value={values.ks} onChange={(v) => set('ks', v)} min={0} max={1} step={0.01} digits={2} />
      <Volts tool="flywheel" values={values} set={set} />
    </>}>
      <Stats>
        <Stat k="spin" label="Spin-up" value={r.spinUpTime === null ? 'Never' : `${num(r.spinUpTime, 2)} s`} tone={r.spinUpTime === null ? 'fault' : 'gold'} sub="from rest to ready" />
        <Stat k="exit" label="Ball exit speed" value={fmt(r.exitVelocity, 'speed', units)} sub={`surface ${fmt(r.surfaceSpeed, 'speed', units)}`} />
        <Stat k="dip" label="Dip per ball" value={`${num(r.dropRpm, 0)} RPM`} sub={`recovers in ${r.recoveryTime === null ? 'never' : `${num(r.recoveryTime, 2)} s`}`} />
        <Stat k="rate" label="Balls per second" value={r.recoveryTime === 0 || r.shotsPerSecond > 15 ? 'Feed limited' : num(r.shotsPerSecond, 1)} sub={r.recoveryTime === 0 || r.shotsPerSecond > 15 ? 'the wheel recovers faster than balls can arrive' : 'if each must be back in the band'} />
      </Stats>
      {values.rpm > r.target + 1e-6 && <p className="cx-note cx-note-warn" data-note="free">The model caps the requested {values.rpm} RPM at {num(r.target, 0)} RPM just below free speed. All shot estimates use that lower speed.</p>}
      {r.measuredTopRpm !== null && <p className={`cx-note${r.measuredTopRpm < values.rpm ? ' cx-note-warn' : ''}`} data-note="kv">With kV {num(values.kv, 3)} and kS {num(values.ks, 2)}, {num(values.v, 1)} V holds about {num(r.measuredTopRpm, 0)} RPM at the wheel{r.measuredTopRpm < values.rpm ? ': below the target, so the robot will never reach it.' : '.'}</p>}
      <Chart title="Spin-up, shot and recovery" testid="flywheel-rpm" xLabel="Time (s)" yLabel="Wheel speed (RPM)"
        series={[{ name: 'Spin-up', color: C1, points: r.spinPoints.map((p) => [p.t, p.rpm]) }, { name: 'After one ball', color: C2, points: rec }]}
        hLines={[{ y: r.target, label: 'Target' }, { y: r.target - values.band, label: 'Ready' }]} />
      <Chart title="Current per motor" testid="flywheel-current" xLabel="Time (s)" yLabel="Amps"
        series={[{ name: 'Spin-up', color: C1, points: r.spinPoints.map((p) => [p.t, p.current]) }]} />
    </Layout>
  )
}

// Roller --------------------------------------------------------------------
function RollerTool({ values, set, units, data, assumed }) {
  const r = roller({ ...common(values, data), ratio: values.g, rollerDiameter: values.rd, driveSpeed: values.ds })
  const ratios = Array.from({ length: 39 }, (_, i) => 1 + i * 0.5)
  const curve = ratios.map((g) => [g, roller({ ...common(values, data), ratio: g, rollerDiameter: values.rd, driveSpeed: values.ds }).ratioToDrive])
  const ok = r.ratioToDrive >= 2
  return (
    <Layout inputs={<>
      <MotorPicker values={values} set={set} countMax={3} />
      <Slider label="Gear ratio" k="g" value={values.g} onChange={(v) => set('g', v)} min={1} max={20} step={0.25} digits={2} presets={ratioPresets([1, 2, 3, 4, 5])} assumed={assumed.g} />
      <Slider label="Roller diameter" k="rd" value={values.rd} onChange={(v) => set('rd', v)} kind="small" units={units} min={1 * IN} max={4 * IN} assumed={assumed.rd} />
      <Slider label="Drivetrain top speed" k="ds" value={values.ds} onChange={(v) => set('ds', v)} kind="speed" units={units} min={1} max={6} step={0.01} hint="Ours: 4.39 m/s. Use the Drive tab for yours." />
      <Limit values={values} set={set} hint="Our roller runs 60 A stator." />
      <Eff values={values} set={set} assumed={assumed} />
      <Volts tool="roller" values={values} set={set} />
    </>}>
      <Stats>
        <Stat k="surface" label="Roller surface speed" value={fmt(r.freeSurface, 'speed', units)} sub={`${num(r.rollerRpm, 0)} RPM`} tone="gold" />
        <Stat k="ratio" label="Against the drivetrain" value={`${num(r.ratioToDrive, 1)}x`} tone={ok ? null : 'warn'} sub={ok ? 'at least 2x: grabs on the move' : 'under 2x: may push balls away'} />
        <Stat k="jam" label="Push when jammed" value={fmt(r.jamForce, 'force', units)} sub={fmt(r.jamTorque, 'torque', units) + ' at the roller'} />
      </Stats>
      <Chart title="Surface speed over drivetrain speed, by ratio" testid="roller-ratio" xLabel="Gear ratio" yLabel="Times drivetrain speed"
        series={[{ name: 'Roller / drive', color: C1, points: curve }]} hLines={[{ y: 2, label: '2x rule of thumb' }]} markers={[{ x: values.g, y: r.ratioToDrive, label: 'Yours' }]} />
    </Layout>
  )
}

// Belts, chain and gears ----------------------------------------------------
function BeltTool({ values, set }) {
  const b = beltById(values.bt)
  const c = centerDistance({ type: values.bt, teeth1: values.t1, teeth2: values.t2, loopTeeth: values.lp })
  const near = nearestLoops({ type: values.bt, teeth1: values.t1, teeth2: values.t2, center: values.cc })
  const word = b.kind === 'chain' ? 'links' : 'teeth'
  const r1 = pitchRadius(b.kind, b.pitch, values.t1), r2 = pitchRadius(b.kind, b.pitch, values.t2)
  const teeth = (k, label) => <Slider label={label} k={k} value={values[k]} onChange={(v) => set(k, Math.round(v))} min={8} max={84} step={1} digits={0} />
  return (
    <Layout inputs={<>
      <Pick label="Belt or chain" k="bt" value={values.bt} onChange={(v) => set('bt', v)} options={BELTS.map((x) => ({ value: x.id, label: x.label }))} />
      {teeth('t1', 'Driving pulley or sprocket teeth')}{teeth('t2', 'Driven pulley or sprocket teeth')}
      <Slider label={`Loop length (${word})`} k="lp" value={values.lp} onChange={(v) => set('lp', Math.round(v))} min={10} max={600} step={b.kind === 'chain' ? 2 : 1} digits={0} />
      <Slider label="Center distance you want (in)" k="cc" value={values.cc} onChange={(v) => set('cc', v)} min={0.5} max={30} step={0.01} digits={3} />
      <hr className="cx-rule" />
      <Pick label="Gear pitch" k="dp" value={values.dp} onChange={(v) => set('dp', v)} options={[{ value: '20', label: '20 DP' }, { value: '32', label: '32 DP' }]} />
      <Slider label="Gear 1 teeth" k="g1" value={values.g1} onChange={(v) => set('g1', Math.round(v))} min={8} max={120} step={1} digits={0} />
      <Slider label="Gear 2 teeth" k="g2" value={values.g2} onChange={(v) => set('g2', Math.round(v))} min={8} max={120} step={1} digits={0} />
    </>}>
      <Stats>
        <Stat k="center" label={`Center for ${values.lp} ${word}`} value={c === null ? 'Too short' : `${num(c, 3)} in`} tone={c === null ? 'fault' : 'gold'} sub={c === null ? null : `${num(c * 25.4, 1)} mm`} />
        <Stat k="ratio" label="Ratio" value={`${num(values.t2 / values.t1, 3)}:1`} />
        <Stat k="gear" label={`Gear center, ${values.dp} DP`} value={`${num(gearCenter({ dp: Number(values.dp), teeth1: values.g1, teeth2: values.g2 }), 4)} in`} sub={`${num(values.g2 / values.g1, 3)}:1`} />
      </Stats>
      <BeltDrawing r1={r1} r2={r2} c={c} label={b.label} />
      <div className="cx-table-wrap"><table className="cx-table" data-table="loops">
        <caption>Loops nearest {num(values.cc, 3)} in ({near.exact === null ? 'too close for clearance' : `exact fit ${num(near.exact, 1)} ${word}`})</caption>
        <thead><tr><th scope="col">Loop</th><th scope="col">Center</th><th scope="col">Off by</th><th scope="col" /></tr></thead>
        <tbody>{near.options.map((o) => (
          <tr key={o.loop}><td>{o.loop} {word}</td><td>{num(o.center, 3)} in</td><td>{o.off >= 0 ? '+' : ''}{num(o.off, 3)} in</td>
            <td><button type="button" className="cx-chip" onClick={() => set('lp', o.loop)}>Use</button></td></tr>
        ))}</tbody>
      </table></div>
      <p className="cx-hint">{BELT_TIP}</p>
    </Layout>
  )
}

function BeltDrawing({ r1, r2, c, label }) {
  const W = 640, H = 200
  if (c === null) return <p className="cx-note cx-note-warn" data-note="short">That loop is too short to fit around both. Make it longer or the pulleys smaller.</p>
  const span = c + r1 + r2
  const s = Math.min((W - 40) / span, (H - 30) / (2 * Math.max(r1, r2)))
  const x1 = 20 + r1 * s, x2 = x1 + c * s, y = H / 2
  const a = Math.asin((r2 - r1) / c)
  const tp = (x, r, sign) => [x - Math.sin(a) * r * s * 1, y + sign * Math.cos(a) * r * s]
  const [ax, ay] = tp(x1, r1, -1), [bx, by] = tp(x2, r2, -1), [cx, cy] = tp(x1, r1, 1), [dx, dy] = tp(x2, r2, 1)
  return (
    <figure className="cx-chart cx-belt" data-chart="belt-drawing">
      <figcaption className="cx-chart-head"><span className="cx-chart-title">To scale: {label}</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Two pulleys ${num(c, 3)} inches apart`}>
        <circle cx={x1} cy={y} r={r1 * s} className="cx-pulley" /><circle cx={x2} cy={y} r={r2 * s} className="cx-pulley" />
        <line x1={ax} y1={ay} x2={bx} y2={by} className="cx-beltline" /><line x1={cx} y1={cy} x2={dx} y2={dy} className="cx-beltline" />
        <line x1={x1} y1={y} x2={x2} y2={y} className="cx-ref" />
        <text x={(x1 + x2) / 2} y={y - 6} textAnchor="middle" className="cx-ref-label">{num(c, 3)} in</text>
      </svg>
    </figure>
  )
}

// Reference -----------------------------------------------------------------
function ReferenceTool({ values, set }) {
  const tabs = [{ value: 'can', label: 'CAN IDs' }, { value: 'bolts', label: 'Bolts and taps' }, { value: 'pitch', label: 'Gear and belt pitch' }, { value: 'wire', label: 'Wire and breakers' }, { value: 'motors', label: 'Motors' }]
  const T = ({ head, rows, source, id }) => (
    <div className="cx-table-wrap"><table className="cx-table cx-table-ref" data-table={id}>
      <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table><p className="cx-source">Source: {source}</p></div>
  )
  return (
    <div className="cx-ref-wrap">
      <Segmented label="Table" k="tab" value={values.tab} onChange={(v) => set('tab', v)} options={tabs} />
      {values.tab === 'can' && <><T id="can" head={['ID', 'Device', 'Tuner X name', 'Job']} rows={CAN_PLAN.map((r) => [r.id, r.device, r.name, r.use])} source={CAN_SOURCE} /><p className="cx-hint">{CAN_FREE}</p></>}
      {values.tab === 'bolts' && <T id="bolts" head={['Size', 'Tap drill', 'Clearance drill', 'Used for']} rows={BOLTS.map((r) => [r.size, r.tap, r.clear, r.use])} source={BOLT_SOURCE} />}
      {values.tab === 'pitch' && <T id="pitch" head={['Type', 'Pitch', 'Pitch diameter', 'Center distance', 'Used for']} rows={PITCHES.map((r) => [r.name, r.pitch, r.pd, r.center, r.use])} source={PITCH_SOURCE} />}
      {values.tab === 'wire' && <T id="wire" head={['Breaker', 'Smallest wire', 'Note']} rows={WIRE.map((r) => [r.breaker, r.gauge, r.note])} source={WIRE_SOURCE} />}
      {values.tab === 'motors' && <T id="motors" head={['Motor', 'Set', 'Free speed', 'Stall torque', 'Stall current', 'Free current', 'Source']}
        rows={MOTORS.flatMap((m) => ['sheet', 'dyno'].flatMap((d) => Object.entries(m[d]).map(([mode, s]) => [m.name, `${d === 'dyno' ? 'Dyno' : 'Sheet'}${mode === 'foc' ? ', FOC' : ''}`, `${s.freeRpm} RPM`, `${s.stallTorque} N·m`, `${s.stallCurrent} A`, `${s.freeCurrent} A`,
          <a key="s" href={SOURCES[s.src].url} target="_blank" rel="noreferrer">{SOURCES[s.src].label}</a>])))}
        source="each row names its own; read 2026-12-07" />}
    </div>
  )
}

