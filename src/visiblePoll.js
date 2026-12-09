// A poll that pauses while the page is hidden (a phone in a pocket, a tab in
// the background) and reads again the moment it is shown. Every page that
// re-reads on a timer goes through this, so a forgotten Home tab does not
// fetch a member's whole attendance history every 30 seconds all day.
// Returns the cleanup for a useEffect. `fn` is called as is; it handles its
// own errors.
export function visiblePoll(fn, ms, doc = typeof document === 'undefined' ? null : document) {
  const shown = () => !doc || doc.visibilityState !== 'hidden'
  const timer = setInterval(() => { if (shown()) fn() }, ms)
  const onVis = () => { if (shown()) fn() }
  doc?.addEventListener('visibilitychange', onVis)
  return () => { clearInterval(timer); doc?.removeEventListener('visibilitychange', onVis) }
}
