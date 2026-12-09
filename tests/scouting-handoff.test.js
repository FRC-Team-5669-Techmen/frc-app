import { describe, it, expect } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import jsQR from 'jsqr'
import { createScoutingStore } from '../src/scouting/storage.js'
import { encodeQr, alphanumericCapacity, versionFor } from '../src/scouting/handoffQr.js'
import { base45Encode, base45Decode, crc32, buildHandoff, encodeHandoff, parseFrame, createCollector, decodeHandoff,
  handoffArchive, validateHandoff, mergeRelay, relayEnvelope, FRAME_DATA } from '../src/scouting/handoff.js'

const SCOUT = '10000000-0000-4000-8000-000000000001', LEAD = '10000000-0000-4000-8000-000000000002'
const EVENT = '16000000-0000-4000-8000-000000000001', OTHER_EVENT = '16000000-0000-4000-8000-000000000002'
const observation = (team, match, notes = 'Fixture observation note') => ({ kind: 'observation', team_number: team, match_key: match, payload: { source: 'live', answers: { trench: 'did_not_see' }, match: { auto_fuel: 3 }, notes } })

async function queued(n = 12) {
  const store = await createScoutingStore({ indexedDB: new IDBFactory(), dbName: 'handoff' })
  for (let i = 0; i < n; i++) await store.enqueue(SCOUT, EVENT, observation(1000 + i, `qm${i + 1}`, `Note ${i} ${'x'.repeat(i * 7)}`))
  return { store, queue: await store.listQueue(SCOUT, EVENT) }
}
async function framesFor(queue, options) { return encodeHandoff(buildHandoff({ memberId: SCOUT, eventId: EVENT, operations: queue, createdAt: 1700000000000 }), options) }
function collect(frames) { const c = createCollector(); let last; for (const f of frames) last = c.add(f); return { c, last } }

// Draw modules into an RGBA image the way a screen shows it, and read it back
// with jsQR, an independent decoder. This is the proof the encoder is right.
function readBack(text, scale = 3) {
  const q = encodeQr(text), margin = 4, w = (q.size + 2 * margin) * scale, px = new Uint8ClampedArray(w * w * 4).fill(255)
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.modules[y][x]) for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) { const o = (((y + margin) * scale + dy) * w + (x + margin) * scale + dx) * 4; px[o] = px[o + 1] = px[o + 2] = 0 }
  return { q, read: jsQR(px, w, w)?.data ?? null }
}

describe('QR encoder', () => {
  it('matches the ISO capacity table at level M (thonky.com character capacities)', () => {
    expect([1, 10, 15, 20, 25, 40].map(alphanumericCapacity)).toEqual([20, 311, 600, 970, 1451, 3391])
  })
  it('is read back by jsQR at versions 1 to 40', () => {
    const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
    for (const n of [1, 20, 21, 311, 600, 933, 1451, 3391]) {
      const text = Array.from({ length: n }, (_, i) => A[(i * 7 + n) % 45]).join('')
      const { q, read } = readBack(text)
      expect(q.version).toBe(versionFor(text))
      expect(read).toBe(text)
    }
  })
  it('refuses text outside the alphanumeric set and text too long for version 40', () => {
    expect(() => encodeQr('lower case')).toThrow(/alphanumeric/)
    expect(() => encodeQr('A'.repeat(3392))).toThrow(/too long/)
  })
})

describe('base45 and crc32', () => {
  it('matches RFC 9285 section 4.3 examples', () => {
    expect(base45Encode(new TextEncoder().encode('AB'))).toBe('BB8')
    expect(base45Encode(new TextEncoder().encode('Hello!!'))).toBe('%69 VD92EX0')
    expect(base45Encode(new TextEncoder().encode('base-45'))).toBe('UJCLQE7W581')
    expect(new TextDecoder().decode(base45Decode('QED8WEX0'))).toBe('ietf!')
  })
  it('refuses a base45 triple above 65535 and characters outside the alphabet', () => {
    expect(() => base45Decode('GGW')).toThrow(/damaged/)
    expect(() => base45Decode('ab')).toThrow(/damaged/)
  })
  it('crc32 matches the standard check value', () => { expect(crc32('123456789')).toBe('CBF43926') })
})

describe('handoff frames', () => {
  it('round trips the exact operations, ids and bodies, through real QR codes', async () => {
    const { queue } = await queued(40)
    const frames = await framesFor(queue)
    expect(frames.length).toBeGreaterThan(1)
    for (const f of frames) { expect(f.length).toBeLessThanOrEqual(FRAME_DATA + 33); expect(readBack(f, 2).read).toBe(f) }
    const { c, last } = collect([...frames].reverse())
    expect(last.state).toBe('complete')
    const envelope = await decodeHandoff(c.text(last.id), EVENT)
    expect(envelope.member_id).toBe(SCOUT)
    expect(envelope.operations.map(o => [o.id, o.record_id, o.args])).toEqual(queue.map(o => [o.id, o.record_id, o.args]))
    expect(envelope.operations.every(o => o.args.p_actor === SCOUT && o.args.p_operation === o.id)).toBe(true)
  })
  it('compresses: 40 observations fit in a handful of frames', async () => {
    const { queue } = await queued(40)
    const raw = JSON.stringify(queue.map(o => o.args)).length, frames = await framesFor(queue)
    expect(frames.join('').length).toBeLessThan(raw)
  })
  it('refuses a corrupted frame and keeps the good ones', async () => {
    const { queue } = await queued(40)
    const frames = await framesFor(queue, { frameData: 300 })
    const broken = frames[1].slice(0, -5) + (frames[1].at(-5) === 'A' ? 'B' : 'A') + frames[1].slice(-4)
    const c = createCollector()
    expect(c.add(frames[0]).state).toBe('added')
    const refused = c.add(broken)
    expect(refused.state).toBe('refused')
    expect(refused.error).toMatch(/did not read cleanly/)
    expect(c.progress()[0].have).toBe(1)
    let last; for (const f of frames.slice(1)) last = c.add(f)
    expect(last.state).toBe('complete')
  })
  it('ignores a duplicate frame', async () => {
    const { queue } = await queued(40)
    const frames = await framesFor(queue, { frameData: 300 })
    const c = createCollector()
    expect(c.add(frames[0]).state).toBe('added')
    expect(c.add(frames[0])).toMatchObject({ state: 'duplicate', have: 1 })
    expect(c.progress()[0]).toMatchObject({ have: 1, count: frames.length })
  })
  it('refuses a handoff for another event, with a positive control for the right one', async () => {
    const { queue } = await queued(3)
    const frames = await framesFor(queue)
    const { c, last } = collect(frames)
    await expect(decodeHandoff(c.text(last.id), OTHER_EVENT)).rejects.toThrow(/different event/)
    await expect(decodeHandoff(c.text(last.id), EVENT)).resolves.toMatchObject({ event_id: EVENT })
  })
  it('refuses a handoff whose request claims another member (the recovery rules)', async () => {
    const { queue } = await queued(2)
    const envelope = buildHandoff({ memberId: SCOUT, eventId: EVENT, operations: queue, createdAt: 1 })
    expect(validateHandoff(structuredClone(envelope), EVENT).operations).toHaveLength(2)
    const forged = structuredClone(envelope); forged.operations[0].args.p_actor = LEAD
    expect(() => validateHandoff(forged, EVENT)).toThrow(/another account/)
    const moved = structuredClone(envelope); moved.operations[1].args.p_operation = moved.operations[0].id
    expect(() => validateHandoff(moved, EVENT)).toThrow(/refused/)
  })
  it('refuses frames that are not a handoff, and a mismatched frame count', async () => {
    const c = createCollector()
    expect(c.add('HELLO').state).toBe('refused')
    const { queue } = await queued(3)
    const [frame] = await framesFor(queue)
    const m = parseFrame(frame)
    expect(c.add(frame).state).toBe('complete')
    const wrong = `TSH1/${m.id}/1/2/${crc32(m.data)}/${m.data}`
    expect(c.add(wrong).state).toBe('refused')
  })
  it('leaves synced saves and other members out of a handoff', async () => {
    const { queue } = await queued(3)
    const rows = [...queue, { ...queue[0], id: 'x', status: 'synced' }, { ...queue[1], id: 'y', member_id: LEAD }]
    expect(buildHandoff({ memberId: SCOUT, eventId: EVENT, operations: rows }).operations).toHaveLength(3)
    expect(() => buildHandoff({ memberId: SCOUT, eventId: EVENT, operations: [] })).toThrow(/no waiting saves/)
  })
})

describe('relay copy and hand back', () => {
  it('merges by operation id, refuses a changed body, and hands back an envelope recovery accepts', async () => {
    const { queue } = await queued(4)
    const first = buildHandoff({ memberId: SCOUT, eventId: EVENT, operations: queue.slice(0, 3), createdAt: 1 })
    const second = buildHandoff({ memberId: SCOUT, eventId: EVENT, operations: queue, createdAt: 2 })
    let { relay, added, same } = mergeRelay(null, first, 10)
    expect([added, same]).toEqual([3, 0]);
    ({ relay, added, same } = mergeRelay(relay, second, 11))
    expect([added, same]).toEqual([1, 3])
    const changed = structuredClone(second); changed.operations[0].args.p_payload.notes = 'edited'
    expect(() => mergeRelay(relay, changed)).toThrow(/changed/)
    const back = relayEnvelope(relay, SCOUT, EVENT, 5)
    expect(back.operations.map(o => o.id).sort()).toEqual(queue.map(o => o.id).sort())
    // The handed-back copy restores as a held, reviewed recovery under the scout only.
    const fresh = await createScoutingStore({ indexedDB: new IDBFactory(), dbName: 'fresh' })
    const archive = handoffArchive(back)
    const plan = await fresh.previewRecovery(SCOUT, EVENT, archive)
    expect(plan.map(p => p.state)).toEqual(['ready', 'ready', 'ready', 'ready'])
    const rows = await fresh.restoreRecovery(SCOUT, EVENT, archive, plan.map(p => p.id))
    expect(rows.every(r => r.status === 'recovered' && r.args.p_actor === SCOUT)).toBe(true)
    await expect(fresh.previewRecovery(LEAD, EVENT, archive)).rejects.toThrow(/original member account/)
    expect(() => relayEnvelope(relay, LEAD, EVENT)).toThrow(/No relay copy/)
  })
})
