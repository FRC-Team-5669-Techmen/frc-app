// The drawn match plan (ledger 0046): a vector schematic of the 2026 REBUILT
// field (field.js) with each robot's paths and arrows on top. Our wall is
// always on the left. Touch, pen and mouse all draw through Pointer Events;
// while drawing is on, the field takes the touch (touch-action: none) so a
// finger draws instead of scrolling the page.
//
// Color is never the only signal: each of our three robots has its own ink
// AND its own dash pattern, and every stroke carries the team number at its
// start.
//
// On a phone held upright the field turns to portrait (our wall at the
// bottom), so a finger has the whole screen width to draw on. Points are
// stored in the same landscape fractions either way.
import { useEffect, useRef, useState } from 'react'
import { FIELD, OURS, THEIRS } from './field'
import { decodePoints, makeStroke } from './plan'

const VW = Math.round(FIELD.length * 100), VH = Math.round(FIELD.width * 100)
const cm = v => v * 100
export const INKS = Object.freeze([
  { color: 'var(--hr-volunteer)', dash: '', name: 'solid' },
  { color: 'var(--hr-competition)', dash: '28 14', name: 'dashed' },
  { color: 'var(--role-lead)', dash: '6 12', name: 'dotted' },
])
const OTHER = { color: 'var(--steel)', dash: '18 10 4 10', name: 'other' }
export const inkOf = (team, robots) => { const i = robots.indexOf(Number(team)); return i >= 0 ? INKS[i % INKS.length] : OTHER }

const NARROW = '(max-width: 700px)'
function useNarrow() {
  const q = () => typeof window !== 'undefined' && !!window.matchMedia?.(NARROW).matches
  const [narrow, setNarrow] = useState(q)
  useEffect(() => {
    const m = window.matchMedia?.(NARROW)
    if (!m) return
    const on = () => setNarrow(m.matches)
    m.addEventListener?.('change', on)
    return () => m.removeEventListener?.('change', on)
  }, [])
  return narrow
}
// Landscape fractions to view units, and back. Portrait: our wall at the
// bottom, their wall at the top (x' = field y, y' = 1 - field x).
const viewOf = (p, tall) => (tall ? { x: p.y * VH, y: (1 - p.x) * VW } : { x: p.x * VW, y: p.y * VH })
const fieldOf = (v, tall) => (tall ? { x: 1 - v.y / VW, y: v.x / VH } : { x: v.x / VW, y: v.y / VH })
const pathD = pts => pts.map((p, i) => `${i ? 'L' : 'M'}${Math.round(p.x)} ${Math.round(p.y)}`).join(' ')
function head(pts, size) {
  if (pts.length < 2) return ''
  const b = pts.at(-1)
  let a = pts.at(-2)
  for (let i = pts.length - 2; i >= 0 && Math.hypot(b.x - a.x, b.y - a.y) < size; i--) a = pts[i]
  const ang = Math.atan2(b.y - a.y, b.x - a.x), s = size
  const p1 = { x: b.x - s * Math.cos(ang - 0.45), y: b.y - s * Math.sin(ang - 0.45) }
  const p2 = { x: b.x - s * Math.cos(ang + 0.45), y: b.y - s * Math.sin(ang + 0.45) }
  return `M${Math.round(b.x)} ${Math.round(b.y)} L${Math.round(p1.x)} ${Math.round(p1.y)} L${Math.round(p2.x)} ${Math.round(p2.y)} Z`
}

function Box({ b, className, rx = 0 }) {
  return <rect className={className} x={cm(b.x)} y={cm(b.y)} width={cm(b.w)} height={cm(b.h)} rx={rx} />
}

function Side({ s, which, tall }) {
  const cx = cm(s.hub.x + s.hub.w / 2), cy = cm(s.hub.y + s.hub.h / 2)
  return (
    <g className={`fp-side fp-${which}`}>
      <Box b={s.zone} className="fp-zone" />
      {s.bumps.map((b, i) => <Box key={`b${i}`} b={b} className="fp-bump" rx={18} />)}
      {s.trenches.map((b, i) => <Box key={`t${i}`} b={b} className="fp-trench" />)}
      <Box b={s.tower} className="fp-tower" rx={8} />
      <Box b={s.hub} className="fp-hub" rx={10} />
      <text className="fp-label" x={cx} y={cy + 14} textAnchor="middle" transform={tall ? `rotate(90 ${cx} ${cy})` : undefined}>HUB</text>
    </g>
  )
}

/** One stroke as drawn. */
function Stroke({ s, robots, big, tall }) {
  const pts = decodePoints(s.p).map(p => viewOf(p, tall))
  if (pts.length < 2) return null
  const ink = inkOf(s.r, robots)
  const w = big ? 16 : 11
  return (
    <g className={`fp-stroke fp-ph-${s.ph}`} data-stroke={s.r} style={{ color: ink.color }}>
      <path d={pathD(pts)} fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={ink.dash || undefined} />
      <path d={head(pts, big ? 70 : 54)} fill="currentColor" />
      <circle cx={pts[0].x} cy={pts[0].y} r={big ? 30 : 24} className="fp-start" stroke="currentColor" strokeWidth={6} />
      <text className="fp-team" x={pts[0].x} y={pts[0].y - (big ? 42 : 34)} textAnchor="middle">{s.r || ''}</text>
    </g>
  )
}

/**
 * strokes: plan strokes. robots: our alliance, in ink order. phase: 'all' or
 * a phase id to show. draw: null (read only) or { team, kind, phase, onAdd }.
 */
export default function FieldPad({ strokes = [], robots = [], phase = 'all', draw = null, color = 'blue', big = false, label = 'Match plan drawing' }) {
  const tall = useNarrow()
  const svg = useRef(null)
  const live = useRef(null)
  const [livePts, setLivePts] = useState(null)
  const shown = strokes.filter(s => phase === 'all' || s.ph === phase)

  // Through the screen matrix, so a letterboxed field still maps exactly.
  const at = e => {
    const el = svg.current
    const m = el?.getScreenCTM?.()
    if (!m) return null
    const pt = el.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY
    const v = pt.matrixTransform(m.inverse())
    const f = fieldOf(v, tall)
    return { x: Math.max(0, Math.min(1, f.x)), y: Math.max(0, Math.min(1, f.y)) }
  }
  const down = e => {
    if (!draw || (e.button != null && e.button > 0)) return
    const p = at(e); if (!p) return
    e.preventDefault()
    try { svg.current.setPointerCapture(e.pointerId) } catch { /* old browser */ }
    live.current = { id: e.pointerId, pts: [p] }
    setLivePts([p])
  }
  const move = e => {
    const l = live.current
    if (!l || l.id !== e.pointerId) return
    const p = at(e); if (!p) return
    const last = l.pts.at(-1)
    if (Math.hypot(p.x - last.x, p.y - last.y) < 0.003) return
    l.pts.push(p)
    setLivePts([...l.pts])
  }
  const up = e => {
    const l = live.current
    if (!l || l.id !== e.pointerId) return
    live.current = null
    setLivePts(null)
    const s = makeStroke({ team: draw.team, kind: draw.kind, phase: draw.phase, points: l.pts })
    if (s) draw.onAdd(s)
  }

  const liveInk = draw ? inkOf(draw.team, robots) : OTHER
  const livePath = livePts && (draw?.kind === 'arrow' ? [livePts[0], livePts.at(-1)] : livePts).map(p => viewOf(p, tall))
  const [w, h] = tall ? [VH, VW] : [VW, VH]
  return (
    <svg ref={svg} className={`fp ${draw ? 'fp-drawing' : ''} ${big ? 'fp-big' : ''} ${tall ? 'fp-tall' : ''} fp-us-${color}`} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} data-field-pad data-strokes={shown.length} data-orient={tall ? 'portrait' : 'landscape'}>
      <g transform={tall ? `matrix(0 -1 1 0 0 ${VW})` : undefined}>
        <rect className="fp-floor" x="0" y="0" width={VW} height={VH} rx="24" />
        <Side s={OURS} which="ours" tall={tall} />
        <Side s={THEIRS} which="theirs" tall={tall} />
        <line className="fp-mid" x1={VW / 2} y1="0" x2={VW / 2} y2={VH} />
      </g>
      <text className="fp-wall" x="30" y={tall ? h - 30 : 52}>OUR SIDE</text>
      <text className="fp-wall" x={w - 30} y={52} textAnchor="end">THEIR SIDE</text>
      {shown.map((s, i) => <Stroke key={i} s={s} robots={robots} big={big} tall={tall} />)}
      {livePath && livePath.length > 1 && (
        <path d={pathD(livePath)} fill="none" stroke={liveInk.color} strokeWidth={11} strokeLinecap="round" strokeDasharray={liveInk.dash || undefined} opacity=".8" />
      )}
    </svg>
  )
}
