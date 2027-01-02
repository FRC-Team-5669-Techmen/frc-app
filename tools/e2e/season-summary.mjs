// node tools/e2e/season-summary.mjs [artifacts/season/phone.jsonl] [/route] [role]
// The local file keeps the exact copy and accessible names out of checked-in reports.
import { readFileSync } from 'node:fs'
const [, , path = 'artifacts/season/phone.jsonl', route, role] = process.argv
const rows = readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  .filter(r => (!route || r.route === route) && (!role || r.role === role))
if (!rows.length) throw Error('No matching measurements')
const views = rows.filter(r => r.scale)
const states = rows.filter(r => r.states)
const count = (list, read) => list.reduce((n, r) => n + Number(read(r)), 0)
console.table([...new Set(views.map(r => r.width))].map(width => {
  const list = views.filter(r => r.width === width)
  const total = read => count(list, read)
  return {
    width, views: list.length, controls: total(r => r.ax.length), unnamed: total(r => r.ax.filter(([, n]) => !n).length),
    fieldsBelow16: total(r => r.zoomInputs.length), covered: total(r => r.covered.length),
    targetsBelow44: total(r => r.small.length), samples: total(r => r.samples), below4_5: total(r => r.dim.length),
    overflow1x: total(r => r.scale === 1 && r.overflow > 0), overflow2x: total(r => r.scale === 2 && r.overflow > 0),
  }
}))
const queried = s => s.queries.some(k => k !== 'can_approve_signouts')
console.table(['loading', 'empty', 'refused', 'offline'].map(mode => {
  const list = states.map(r => r.states[mode])
  return { mode, snapshots: list.length, queried: count(list, queried),
    blank: count(list, s => !s.copy && !s.alerts.some(Boolean)), alertsOrStatus: count(list, s => s.alerts.some(Boolean)) }
}))
const same = states.filter(({ states: s }) => queried(s.offline) && s.offline.copy === s.empty.copy)
console.log('Same empty and failed first text, including static sections:', [...new Set(same.map(r => r.route))].join(', '))
console.log('Harness or page errors:', rows.filter(r => r.error || r.errors?.length).length)
if (route) {
  for (const r of states) for (const [mode, state] of Object.entries(r.states)) {
    console.log(r.role, mode, state.alerts.filter(Boolean), state.copy || '(no visible text)')
  }
}
