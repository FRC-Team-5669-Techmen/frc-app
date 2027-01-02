import { useEffect, useId, useState } from 'react'
import { MOTORS, hasFoc } from './motors.js'
import { toShown, fromShown, unitOf } from './units.js'

// The calculators' inputs (ledger 0041). Every control reads and writes SI;
// the person sees their chosen units. A slider for anything continuous (so a
// chart moves as the thumb moves), with a typed box beside it for an exact
// number, and a pick list wherever there is a short list of real choices.

const round = (v, d) => Number(v.toFixed(Math.max(0, d)))

export function Slider({ label, k, value, onChange, kind, units, min, max, step, digits, hint, assumed, presets }) {
  const id = useId()
  const u = unitOf(kind, units)
  const d = digits ?? u.d
  const shown = toShown(value, kind, units)
  const lo = toShown(min, kind, units), hi = toShown(max, kind, units)
  const st = step ?? (hi - lo) / 200
  const [text, setText] = useState(String(round(shown, d)))
  useEffect(() => { setText(String(round(shown, d))) }, [shown, d])
  const commit = (raw) => {
    const v = Number(raw)
    const current = String(round(shown, d))
    setText(current)
    if (raw === '' || raw === current || !Number.isFinite(v)) return
    onChange(Math.min(max, Math.max(min, fromShown(v, kind, units))))
  }
  return (
    <div className="cx-field" data-field={k}>
      <div className="cx-field-top">
        <label htmlFor={`${id}-n`} className="cx-label">{label}</label>
        <span className="cx-num">
          <input id={`${id}-n`} type="number" inputMode="decimal" value={text} step="any"
            onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') commit(e.currentTarget.value) }} />
          {u.u && <span className="cx-unit">{u.u}</span>}
        </span>
      </div>
      <input type="range" className="cx-range" aria-label={`${label} slider`} min={lo} max={hi} step={st} value={shown}
        onChange={(e) => onChange(Math.min(max, Math.max(min, fromShown(Number(e.target.value), kind, units))))} />
      {presets?.length > 0 && (
        <div className="cx-presets" role="group" aria-label={`${label} presets`}>
          {presets.map((p) => (
            <button key={p.label} type="button" className={`cx-chip${Math.abs(p.value - value) < 1e-9 ? ' is-on' : ''}`} aria-pressed={Math.abs(p.value - value) < 1e-9} onClick={() => onChange(p.value)}>{p.label}</button>
          ))}
        </div>
      )}
      {(assumed || hint) && <p className={`cx-hint${assumed ? ' cx-assumed' : ''}`}>{assumed ? `Assumed: ${assumed}` : hint}</p>}
    </div>
  )
}

export function Pick({ label, k, value, onChange, options, hint }) {
  const id = useId()
  return (
    <div className="cx-field" data-field={k}>
      <label htmlFor={id} className="cx-label">{label}</label>
      <select id={id} className="cx-select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {hint && <p className="cx-hint">{hint}</p>}
    </div>
  )
}

export function Segmented({ label, value, onChange, options, k }) {
  return (
    <div className="cx-seg" role="radiogroup" aria-label={label} data-field={k}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={`cx-seg-btn${value === o.value ? ' is-on' : ''}`} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

/** Motor, how many, and FOC: the three choices every mechanism starts from. */
export function MotorPicker({ values, set, countMax = 4, showCount = true }) {
  const foc = hasFoc(values.m)
  return (
    <div className="cx-motor">
      <Pick label="Motor" k="m" value={values.m} onChange={(v) => set('m', v)} options={MOTORS.map((m) => ({ value: m.id, label: m.name }))} />
      {showCount && <Pick label="How many" k="n" value={String(values.n)} onChange={(v) => set('n', Number(v))} options={Array.from({ length: countMax }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} />}
      <div className="cx-field" data-field="foc">
        <span className="cx-label">Commutation</span>
        <Segmented label="Commutation" value={foc && values.foc ? 'foc' : 'trap'} onChange={(v) => set('foc', v === 'foc')}
          options={foc ? [{ value: 'trap', label: 'Standard' }, { value: 'foc', label: 'FOC (Pro)' }] : [{ value: 'trap', label: 'Standard' }]} />
        <p className="cx-hint">{foc ? 'FOC needs a Phoenix Pro license on that Talon. On our robot: 16, 17 and 22.' : 'This motor has no FOC mode.'}</p>
      </div>
    </div>
  )
}

export function Stat({ label, value, sub, tone, k }) {
  return (
    <div className={`cx-stat${tone ? ` cx-stat-${tone}` : ''}`} data-stat={k}>
      <span className="cx-stat-label">{label}</span>
      <b className="cx-stat-value">{value}</b>
      {sub && <span className="cx-stat-sub">{sub}</span>}
    </div>
  )
}
