import { useEffect, useId, useMemo, useRef, useState } from 'react'

// A small live line chart for the calculators (ledger 0041): SVG, theme
// tokens only, scales to its box, one readout under the pointer. No chart
// library: the app ships none and a calculator needs only lines, a marker
// and a crosshair. Every series is [[x, y], ...] already in display units.

const PAD = { l: 52, r: 16, t: 14, b: 38 }

function ticks(lo, hi, count = 5) {
  if (!(hi > lo)) return [lo]
  const raw = (hi - lo) / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw) ?? raw
  const out = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Number(v.toPrecision(10)))
  return out
}
const label = (v) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(Math.abs(v) % 1000 ? 1 : 0)}k` : Number(v.toPrecision(4)).toString())

export default function Chart({ title, series, xLabel, yLabel, xMax, yMin = 0, yMax, markers = [], hLines = [], vLines = [], testid }) {
  const id = useId()
  const [hover, setHover] = useState(null)
  // The drawing is laid out at the box's real width, so tick text stays its
  // real size on a phone instead of shrinking with a fixed viewBox.
  const box = useRef(null)
  const [W, setW] = useState(640)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const H = Math.round(Math.min(300, Math.max(210, W * 0.42)))
  const live = series.filter((s) => s.points?.length)
  const { xs, ys, x0, x1, y0, y1 } = useMemo(() => {
    const allX = live.flatMap((s) => s.points.map((p) => p[0]))
    const allY = live.flatMap((s) => s.points.map((p) => p[1])).concat(hLines.map((h) => h.y))
    const x0 = Math.min(0, ...allX), x1 = xMax ?? Math.max(1e-9, ...allX)
    const y0 = Math.min(yMin, ...allY), top = yMax ?? Math.max(1e-9, ...allY) * 1.08
    const ys = ticks(y0, top), xs = ticks(x0, x1, W < 420 ? 4 : 6)
    return { xs, ys, x0, x1, y0, y1: Math.max(top, ys[ys.length - 1] ?? top) }
  }, [live, hLines, xMax, yMax, yMin, W])
  const sx = (x) => PAD.l + ((x - x0) / (x1 - x0 || 1)) * (W - PAD.l - PAD.r)
  const sy = (y) => H - PAD.b - ((y - y0) / (y1 - y0 || 1)) * (H - PAD.t - PAD.b)
  const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('')

  const onMove = (e) => {
    const box = e.currentTarget.getBoundingClientRect()
    const x = x0 + (((e.clientX - box.left) / box.width) * W - PAD.l) / (W - PAD.l - PAD.r) * (x1 - x0)
    if (x < x0 || x > x1) return setHover(null)
    setHover(x)
  }
  const at = (s, x) => {
    let best = null
    for (const p of s.points) if (best === null || Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p
    return best
  }
  const summary = live.map((s) => `${s.name}: ${s.points.length} points`).join('; ')

  return (
    <figure className="cx-chart" data-chart={testid}>
      <figcaption className="cx-chart-head">
        <span className="cx-chart-title" id={`${id}-t`}>{title}</span>
        <span className="cx-legend">
          {live.map((s) => <span key={s.name} className="cx-key"><i style={{ background: s.color }} aria-hidden="true" />{s.name}</span>)}
        </span>
      </figcaption>
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`}
        onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <desc id={`${id}-d`}>{`${yLabel} against ${xLabel}. ${summary}`}</desc>
        {ys.map((v) => <g key={`y${v}`}><line className="cx-gridline" x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} /><text className="cx-tick" x={PAD.l - 6} y={sy(v) + 4} textAnchor="end">{label(v)}</text></g>)}
        {xs.map((v) => <text key={`x${v}`} className="cx-tick" x={sx(v)} y={H - PAD.b + 16} textAnchor="middle">{label(v)}</text>)}
        <text className="cx-axis" x={(PAD.l + W - PAD.r) / 2} y={H - 4} textAnchor="middle">{xLabel}</text>
        <text className="cx-axis" x={12} y={(PAD.t + H - PAD.b) / 2} textAnchor="middle" transform={`rotate(-90 12 ${(PAD.t + H - PAD.b) / 2})`}>{yLabel}</text>
        {hLines.map((h) => h.y >= y0 && h.y <= y1 && <g key={`h${h.label}`}><line className="cx-ref" x1={PAD.l} x2={W - PAD.r} y1={sy(h.y)} y2={sy(h.y)} /><text className="cx-ref-label" x={W - PAD.r - 4} y={sy(h.y) - 5} textAnchor="end">{h.label}</text></g>)}
        {vLines.map((v) => v.x >= x0 && v.x <= x1 && <g key={`v${v.label}`}><line className="cx-ref" x1={sx(v.x)} x2={sx(v.x)} y1={PAD.t} y2={H - PAD.b} /><text className="cx-ref-label" x={sx(v.x) + 4} y={PAD.t + 10}>{v.label}</text></g>)}
        {live.map((s) => <path key={s.name} d={path(s.points)} fill="none" stroke={s.color} strokeWidth={s.width ?? 2.25} strokeDasharray={s.dash} vectorEffect="non-scaling-stroke" />)}
        {markers.map((m) => <g key={`m${m.label}`}><circle className="cx-marker" cx={sx(m.x)} cy={sy(m.y)} r="5" /><text className="cx-marker-label" x={sx(m.x) + 8} y={sy(m.y) - 8}>{m.label}</text></g>)}
        {hover !== null && <line className="cx-cross" x1={sx(hover)} x2={sx(hover)} y1={PAD.t} y2={H - PAD.b} />}
      </svg>
      <div className="cx-readout" aria-live="off">
        {hover === null ? <span className="cx-muted">Point at the chart to read it.</span>
          : <><b>{xLabel.split(' (')[0]} {label(hover)}</b>{live.map((s) => { const p = at(s, hover); return p && <span key={s.name}>{s.name} {label(p[1])}</span> })}</>}
      </div>
    </figure>
  )
}
