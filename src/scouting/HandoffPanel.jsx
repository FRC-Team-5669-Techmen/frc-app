import { useEffect, useRef, useState } from 'react'
import { buildHandoff, encodeHandoff, createCollector, decodeHandoff, handoffArchive, mergeRelay, relayEnvelope } from './handoff'
import { encodeQr, qrPath } from './handoffQr'
import { downloadArchive } from './backup'
import './handoff.css'

// QR handoff (ledger 0047, docs/scouting/HANDOFF.md). A phone with no signal
// shows its waiting saves as QR codes; another phone scans them. A teammate's
// phone keeps a RELAY COPY and never sends it under its own account (the
// server would refuse it and would record the wrong author). The scout's own
// account sends the saves: from the scout's phone when it gets signal, or
// from any phone the scout signs in on, after a reviewed recovery.
export const RELAY_DRAFT = 'handoff-relay'
const FRAME_MS = 650

function QrFrames({ frames, label, onDone }) {
  const [index, setIndex] = useState(0), [playing, setPlaying] = useState(frames.length > 1)
  useEffect(() => { setIndex(0); setPlaying(frames.length > 1) }, [frames])
  useEffect(() => {
    if (!playing || frames.length < 2) return undefined
    const t = setInterval(() => setIndex(i => (i + 1) % frames.length), FRAME_MS)
    return () => clearInterval(t)
  }, [playing, frames])
  const code = qrPath(encodeQr(frames[index]))
  return <figure className="sc-handoff-show" data-handoff-show data-frame={index + 1} data-frames={frames.length}>
    <div className="sc-handoff-plate">
      <svg viewBox={code.viewBox} role="img" aria-label={`${label}, code ${index + 1} of ${frames.length}`} shapeRendering="crispEdges"><rect width="100%" height="100%" className="sc-handoff-light" /><path d={code.d} className="sc-handoff-dark" /></svg>
    </div>
    <figcaption><strong>Code {index + 1} of {frames.length}</strong> · {label}. {frames.length > 1 ? 'The codes cycle by themselves. Hold the phone still until the other phone says it has them all.' : 'Hold the phone still until the other phone says it has it.'} Turn your screen brightness up.</figcaption>
    <div className="sc-actions sc-handoff-controls">
      {frames.length > 1 && <button onClick={() => { setPlaying(false); setIndex(i => (i - 1 + frames.length) % frames.length) }}>Previous code</button>}
      {frames.length > 1 && <button aria-pressed={!playing} onClick={() => setPlaying(p => !p)}>{playing ? 'Pause' : 'Play'}</button>}
      {frames.length > 1 && <button onClick={() => { setPlaying(false); setIndex(i => (i + 1) % frames.length) }}>Next code</button>}
      <button className="sc-primary" onClick={onDone}>Done showing</button>
    </div>
  </figure>
}

function useCamera(onText) {
  const video = useRef(null), stream = useRef(null), timer = useRef(null), canvas = useRef(null)
  const [state, setState] = useState('off'), [error, setError] = useState('')
  const handler = useRef(onText); handler.current = onText
  function stop() {
    clearTimeout(timer.current); timer.current = null
    stream.current?.getTracks().forEach(track => track.stop()); stream.current = null
    setState('off')
  }
  useEffect(() => stop, [])
  async function start() {
    setError('')
    if (!navigator.mediaDevices?.getUserMedia) { setError('This browser cannot open the camera. Paste the code instead.'); return }
    try {
      setState('starting')
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      video.current.srcObject = stream.current; await video.current.play()
      // BarcodeDetector where the browser has it (Android Chrome); jsQR, loaded
      // only now, everywhere else (iOS Safari has no BarcodeDetector).
      let detect
      const formats = globalThis.BarcodeDetector?.getSupportedFormats ? await globalThis.BarcodeDetector.getSupportedFormats().catch(() => []) : []
      if (formats.includes('qr_code')) {
        const detector = new globalThis.BarcodeDetector({ formats: ['qr_code'] })
        detect = async () => (await detector.detect(video.current)).map(code => code.rawValue)
      } else {
        const { default: jsQR } = await import('jsqr')
        canvas.current = canvas.current || document.createElement('canvas')
        detect = async () => {
          const v = video.current, scale = Math.min(1, 800 / (v.videoWidth || 800))
          const w = Math.round((v.videoWidth || 0) * scale), h = Math.round((v.videoHeight || 0) * scale)
          if (!w || !h) return []
          canvas.current.width = w; canvas.current.height = h
          const ctx = canvas.current.getContext('2d', { willReadFrequently: true }); ctx.drawImage(v, 0, 0, w, h)
          const found = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })
          return found ? [found.data] : []
        }
      }
      setState('on')
      const loop = async () => {
        if (!stream.current) return
        try { for (const text of await detect()) handler.current(text) } catch { /* a frame that fails to read is skipped */ }
        timer.current = setTimeout(loop, 90)
      }
      loop()
    } catch (e) { stop(); setError(e?.name === 'NotAllowedError' ? 'Camera permission was refused. Allow the camera for this site, or paste the code instead.' : 'The camera could not start. Paste the code instead.') }
  }
  return { video, state, error, start, stop }
}

export default function HandoffPanel({ store, uid, eventId, queue, nameFor = id => id, onRestored }) {
  const pending = queue.filter(op => op.status !== 'synced')
  const [show, setShow] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [progress, setProgress] = useState([]), [mine, setMine] = useState(null), [relay, setRelay] = useState(null), [paste, setPaste] = useState('')
  const collector = useRef(createCollector()), alive = useRef(true), busy = useRef(new Set())
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    let live = true
    store.getDraft(uid, eventId, RELAY_DRAFT).then(value => { if (live) setRelay(value ?? { scouts: {} }) }).catch(() => { if (live) setRelay({ scouts: {} }) })
    return () => { live = false }
  }, [store, uid, eventId])

  async function showMine() {
    setError(''); setNotice('')
    try {
      const frames = await encodeHandoff(buildHandoff({ memberId: uid, eventId, operations: pending }))
      if (alive.current) setShow({ frames, label: `${pending.length} waiting ${pending.length === 1 ? 'save' : 'saves'} from ${nameFor(uid)}` })
    } catch (e) { setError(e.message) }
  }
  async function showRelay(memberId) {
    setError(''); setNotice('')
    try {
      const envelope = relayEnvelope(relay, memberId, eventId)
      const frames = await encodeHandoff(envelope)
      if (alive.current) setShow({ frames, label: `${envelope.operations.length} relayed ${envelope.operations.length === 1 ? 'save' : 'saves'} for ${nameFor(memberId)}` })
    } catch (e) { setError(e.message) }
  }
  function saveFile(memberId) {
    try {
      const archive = handoffArchive(relayEnvelope(relay, memberId, eventId))
      downloadArchive({ ...archive, recovery: { scope: 'A relay copy taken by QR. Restore only while signed in as this scout, for this event. Recovered saves wait for review.' } }, `techmen-scouting-relay-${memberId}-${new Date().toISOString().replaceAll(':', '-')}.json`)
    } catch (e) { setError(e.message) }
  }

  async function received(id) {
    if (busy.current.has(id)) return
    busy.current.add(id)
    try {
      const envelope = await decodeHandoff(collector.current.text(id), eventId)
      collector.current.forget(id)
      if (envelope.member_id === uid) {
        // Your own saves coming back to you: the reviewed recovery path.
        const archive = handoffArchive(envelope), plan = await store.previewRecovery(uid, eventId, archive)
        if (alive.current) { setMine({ archive, plan }); setNotice(`Read ${envelope.operations.length} of your own saves. Review them below.`) }
      } else {
        // A teammate's saves: keep a relay copy, in one durable write.
        const current = (await store.getDraft(uid, eventId, RELAY_DRAFT)) ?? { scouts: {} }
        const merged = mergeRelay(current, envelope)
        await store.saveDraft(uid, eventId, RELAY_DRAFT, merged.relay)
        if (alive.current) { setRelay(merged.relay); setNotice(`Saved a relay copy of ${envelope.operations.length} ${envelope.operations.length === 1 ? 'save' : 'saves'} from ${nameFor(envelope.member_id)} on this phone (${merged.added} new, ${merged.same} already held). Their own account sends them; you are holding a backup.`) }
      }
    } catch (e) { collector.current.forget(id); if (alive.current) setError(e.message) }
    finally { busy.current.delete(id); if (alive.current) setProgress(collector.current.progress()) }
  }
  function add(text) {
    const result = collector.current.add(text)
    if (!alive.current) return result
    if (result.state === 'refused') { setError(result.error); return result }
    setError('')
    setProgress(collector.current.progress())
    if (result.state === 'complete') received(result.id)
    return result
  }
  const camera = useCamera(add)
  function addPasted() {
    const lines = paste.split(/\s*\n\s*/).map(line => line.trim()).filter(Boolean)
    if (!lines.length) { setError('Paste a handoff code first.'); return }
    let refused = 0
    for (const line of lines) if (add(line).state === 'refused') refused++
    if (!refused) setPaste('')
  }
  async function restoreMine() {
    const ready = mine.plan.filter(row => row.state === 'ready').map(row => row.id)
    if (!ready.length) { setMine(null); return }
    try {
      const rows = await store.restoreRecovery(uid, eventId, mine.archive, ready)
      onRestored?.(rows)
      if (alive.current) { setMine(null); setNotice(`${rows.length} saves restored on this phone and held for review. Open Saved work on this device to review and send each one.`) }
    } catch (e) { if (alive.current) setError(e.message) }
  }

  const scouts = Object.entries(relay?.scouts ?? {}).filter(([, held]) => held.operations?.length)
  const reading = progress.filter(p => p.have < p.count)
  return <details className="sc-card sc-handoff" data-handoff>
    <summary>Hand off saves by QR{pending.length ? ` (${pending.length} waiting)` : ''}</summary>
    <p className="sc-help">No signal? Show your waiting saves to a teammate's phone as QR codes. No Wi-Fi or hotspot is used. Your saves stay on your phone and still send themselves when you get signal; the teammate holds a backup copy, and nothing is ever saved twice.</p>
    {error && <p role="alert" className="sc-error">{error}</p>}
    {notice && <p role="status" className="sc-handoff-notice">{notice}</p>}
    {show ? <QrFrames frames={show.frames} label={show.label} onDone={() => setShow(null)} /> : <div className="sc-handoff-grid">
      <section aria-labelledby="sc-handoff-give">
        <h3 id="sc-handoff-give">Hand off by QR</h3>
        <p className="sc-help">{pending.length ? `${pending.length} ${pending.length === 1 ? 'save is' : 'saves are'} waiting on this phone.` : 'No waiting saves on this phone.'}</p>
        <button className="sc-primary" disabled={!pending.length} onClick={showMine}>Show {pending.length || ''} waiting {pending.length === 1 ? 'save' : 'saves'} as QR</button>
      </section>
      <section aria-labelledby="sc-handoff-take">
        <h3 id="sc-handoff-take">Scan handoffs</h3>
        <p className="sc-help">Point this phone at a teammate's codes. A teammate's saves are kept here as a backup copy; your own saves come back for review.</p>
        <div className="sc-actions">{camera.state === 'off' ? <button className="sc-primary" onClick={camera.start}>Scan with camera</button> : <button onClick={camera.stop}>Stop camera</button>}</div>
        <video ref={camera.video} className="sc-handoff-video" hidden={camera.state === 'off'} muted playsInline aria-label="Camera view for scanning handoff codes" />
        {camera.error && <p role="alert" className="sc-error">{camera.error}</p>}
        {reading.map(p => <p key={p.id} role="status" className="sc-handoff-progress" data-handoff-progress>Reading a handoff: {p.have} of {p.count} codes</p>)}
        <details className="sc-handoff-paste"><summary>Paste a handoff code</summary>
          <label>Handoff code<textarea rows={3} value={paste} onChange={e => setPaste(e.target.value)} spellCheck={false} autoCapitalize="characters" /></label>
          <button onClick={addPasted}>Add code</button>
        </details>
      </section>
    </div>}
    {mine && <div className="sc-handoff-mine" data-handoff-mine>
      <h3>Your own saves</h3>
      <p className="sc-help">{mine.plan.filter(r => r.state === 'ready').length} can be restored · {mine.plan.filter(r => r.state === 'existing').length} already on this phone · {mine.plan.filter(r => r.state === 'blocked').length} blocked by other work. Restored saves wait for your review before they send.</p>
      <div className="sc-actions"><button className="sc-primary" disabled={!mine.plan.some(r => r.state === 'ready')} onClick={restoreMine}>Restore {mine.plan.filter(r => r.state === 'ready').length} for review</button><button onClick={() => setMine(null)}>Not now</button></div>
    </div>}
    {!!scouts.length && <div className="sc-handoff-relay" data-handoff-relay>
      <h3>Backup copies on this phone</h3>
      <p className="sc-help">These belong to teammates. This phone never sends them. If a teammate's phone is lost or dead, they sign in on any phone and scan their codes from here, or restore the file.</p>
      <ul>{scouts.map(([memberId, held]) => <li key={memberId} data-relay-member={memberId}>
        <div><strong>{nameFor(memberId)}</strong><span>{held.operations.length} {held.operations.length === 1 ? 'save' : 'saves'} · {[...new Set(held.operations.map(op => op.args.p_match).filter(Boolean))].slice(0, 6).join(', ') || 'no match labels'}</span></div>
        <div className="sc-actions"><button onClick={() => showRelay(memberId)}>Show as QR to hand back</button><button onClick={() => saveFile(memberId)}>Save recovery file</button></div>
      </li>)}</ul>
    </div>}
  </details>
}
