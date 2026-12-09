// QR handoff of a scout's waiting saves to another phone (ledger 0047).
// docs/scouting/HANDOFF.md is the design and its sources.
//
// WHAT TRAVELS. The scout's pending queue rows, unchanged: operation id,
// record id, and the exact scouting_save arguments, p_actor = the scout. The
// receiving phone never rewrites them and never sends them under its own
// account: scouting_save refuses any p_actor that is not the caller (42501),
// stores the CALLER as author, and dedupes by (caller, operation id). So a
// teammate's phone keeps a RELAY COPY, and the saves reach the server only
// through the scout's own account: the scout's phone when it gets signal, or
// any phone the scout signs in on, where a handed-back copy is a reviewed
// recovery (recovery.js rules, held until released). The server dedupes by
// the scout's operation id, so every path after the first is harmless.
//
// WIRE FORMAT. JSON envelope -> deflate-raw (CompressionStream, every current
// browser) -> base45 (RFC 9285, the QR alphanumeric alphabet, what the EU
// health certificates used for the same reason) -> frames of at most
// FRAME_DATA characters, each
//   TSH1/<message crc32, 8 hex>/<index from 1>/<count>/<frame crc32, 8 hex>/<data>
// all inside the QR alphanumeric set (5.5 bits a character, against 8 for a
// byte). The message crc is over the whole base45 text, so it is both the
// message id and the end-to-end check. A frame whose crc fails is refused; a
// frame seen twice is ignored; frames arrive in any order.
import { recoveryOperations } from './recovery.js'

export const HANDOFF_FORMAT = 'techmen-scouting-handoff-v1'
export const FRAME_PREFIX = 'TSH1'
// 900 data characters + a 33-character header fits version 19 at level M
// (970 is version 20's limit): dense enough for few frames, sparse enough
// for a phone camera at arm's length.
export const FRAME_DATA = 900
export const MAX_HANDOFF_OPERATIONS = 600
export const MAX_FRAMES = 120
const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const refuse = message => { throw Object.assign(new Error(message), { code: 'HANDOFF_REFUSED' }) }

// RFC 9285 section 4.
export function base45Encode(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 2) {
    if (i + 1 < bytes.length) {
      let n = bytes[i] * 256 + bytes[i + 1]
      const c = n % 45; n = (n - c) / 45; const d = n % 45; const e = (n - d) / 45
      out += B45[c] + B45[d] + B45[e]
    } else {
      const n = bytes[i]; out += B45[n % 45] + B45[Math.floor(n / 45)]
    }
  }
  return out
}
export function base45Decode(text) {
  if (typeof text !== 'string' || text.length % 3 === 1) refuse('This handoff code is damaged.')
  const out = []
  for (let i = 0; i < text.length; i += 3) {
    const chunk = text.slice(i, i + 3), v = [...chunk].map(c => B45.indexOf(c))
    if (v.some(x => x < 0)) refuse('This handoff code is damaged.')
    if (chunk.length === 3) {
      const n = v[0] + v[1] * 45 + v[2] * 2025
      if (n > 65535) refuse('This handoff code is damaged.')
      out.push(n >> 8, n & 255)
    } else {
      const n = v[0] + v[1] * 45
      if (n > 255) refuse('This handoff code is damaged.')
      out.push(n)
    }
  }
  return Uint8Array.from(out)
}

let table = null
export function crc32(input) {
  if (!table) { table = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0 } }
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  let c = 0xffffffff
  for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8)
  return ((c ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0')
}

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream))
  return new Uint8Array(await out.arrayBuffer())
}
export const deflate = bytes => pipe(bytes, new CompressionStream('deflate-raw'))
export async function inflate(bytes, limit = 4 * 1024 * 1024) {
  try {
    const out = await pipe(bytes, new DecompressionStream('deflate-raw'))
    if (out.byteLength > limit) refuse('This handoff is larger than a phone can hold.')
    return out
  } catch (e) { if (e.code === 'HANDOFF_REFUSED') throw e; refuse('This handoff code is damaged.') }
}

/**
 * The envelope for one member's waiting saves at one event. `operations` are
 * queue rows (storage.js shape); synced rows and rows of another member or
 * event are left out, never sent.
 */
export function buildHandoff({ memberId, eventId, operations, createdAt = Date.now() }) {
  if (!uuid(memberId) || !uuid(eventId)) refuse('A signed-in member and event are required.')
  const pending = (operations ?? []).filter(op => op.status !== 'synced' && op.member_id === memberId && op.event_id === eventId)
  if (!pending.length) refuse('There are no waiting saves to hand off.')
  if (pending.length > MAX_HANDOFF_OPERATIONS) refuse(`Hand off at most ${MAX_HANDOFF_OPERATIONS} saves at once.`)
  return { format: HANDOFF_FORMAT, member_id: memberId, event_id: eventId, created_at: createdAt,
    operations: pending.map(op => ({ id: op.id, record_id: op.record_id, status: op.status, args: structuredClone(op.args) })) }
}

/** Envelope -> frame strings, each one QR code. */
export async function encodeHandoff(envelope, { frameData = FRAME_DATA } = {}) {
  const text = base45Encode(await deflate(new TextEncoder().encode(JSON.stringify(envelope))))
  const count = Math.max(1, Math.ceil(text.length / frameData))
  if (count > MAX_FRAMES) refuse('This handoff is too large for QR codes. Export event data instead.')
  const id = crc32(text), frames = []
  for (let i = 0; i < count; i++) {
    const data = text.slice(i * frameData, (i + 1) * frameData)
    frames.push(`${FRAME_PREFIX}/${id}/${i + 1}/${count}/${crc32(data)}/${data}`)
  }
  return frames
}

const FRAME = /^TSH1\/([0-9A-F]{8})\/([0-9]{1,3})\/([0-9]{1,3})\/([0-9A-F]{8})\/([0-9A-Z $%*+\-./:]*)$/
/** One scanned string -> { id, index, count, data } or a refusal. */
export function parseFrame(text) {
  const m = typeof text === 'string' ? FRAME.exec(text.trim()) : null
  if (!m) refuse('That code is not a Techmen scouting handoff.')
  const index = Number(m[2]), count = Number(m[3])
  if (count < 1 || count > MAX_FRAMES || index < 1 || index > count) refuse('That handoff code is damaged.')
  if (crc32(m[5]) !== m[4]) refuse('That handoff code did not read cleanly. Hold steady and scan it again.')
  return { id: m[1], index, count, data: m[5] }
}

/**
 * Collects frames from the camera or a paste, any order. add() answers
 * { state: 'added' | 'duplicate' | 'refused' | 'complete', id, have, count, error? }.
 * Several messages may be in flight at once (two scouts in front of the lead).
 */
export function createCollector() {
  const messages = new Map()
  return {
    add(text) {
      let frame
      try { frame = parseFrame(text) } catch (e) { return { state: 'refused', error: e.message } }
      let message = messages.get(frame.id)
      if (!message) { message = { count: frame.count, parts: new Map() }; messages.set(frame.id, message) }
      if (message.count !== frame.count) return { state: 'refused', id: frame.id, error: 'That handoff code is damaged.' }
      if (message.parts.has(frame.index)) return { state: 'duplicate', id: frame.id, have: message.parts.size, count: message.count }
      message.parts.set(frame.index, frame.data)
      const done = message.parts.size === message.count
      return { state: done ? 'complete' : 'added', id: frame.id, have: message.parts.size, count: message.count }
    },
    progress: () => [...messages].map(([id, m]) => ({ id, have: m.parts.size, count: m.count })),
    text(id) {
      const m = messages.get(id)
      if (!m || m.parts.size !== m.count) return null
      return Array.from({ length: m.count }, (_, i) => m.parts.get(i + 1)).join('')
    },
    forget(id) { messages.delete(id) },
  }
}

/**
 * The archive shape recovery.js already validates (techmen-scouting-v2 with a
 * device backup), built from an envelope. Reusing recoveryOperations means a
 * handoff passes exactly the transport checks a backup file passes.
 */
export function handoffArchive(envelope) {
  const { member_id: memberId, event_id: eventId } = envelope
  return { format: 'techmen-scouting-v2', event_id: eventId, exported_by: memberId, exported_at: new Date(envelope.created_at).toISOString(),
    device_backup: { format: 'techmen-scouting-device-v1', member_id: memberId, event_id: eventId, captured_at: envelope.created_at,
      operations: envelope.operations.map(op => ({ key: `${memberId}:${eventId}:${op.id}`, id: op.id, record_id: op.record_id, member_id: memberId, event_id: eventId, status: op.status, args: op.args })),
      drafts: [], cache: null } }
}

/** Checks an envelope for this event. Returns it, or refuses. */
export function validateHandoff(envelope, eventId) {
  if (!envelope || envelope.format !== HANDOFF_FORMAT || !uuid(envelope.member_id) || !uuid(envelope.event_id) || !Array.isArray(envelope.operations) || !Number.isFinite(envelope.created_at)) refuse('That code is not a Techmen scouting handoff.')
  if (envelope.event_id !== eventId) refuse('This handoff is for a different event. Open that event, then scan again.')
  if (!envelope.operations.length || envelope.operations.length > MAX_HANDOFF_OPERATIONS) refuse('This handoff has no saves in it.')
  try { recoveryOperations(handoffArchive(envelope), envelope.member_id, eventId) } catch (e) { refuse(e.message.replace('Backup cannot be recovered.', 'This handoff was refused.')) }
  if (envelope.operations.some(op => op.status === 'synced')) refuse('This handoff was refused. It lists a save as already synced.')
  return envelope
}

/** A complete message's text -> a validated envelope for `eventId`. */
export async function decodeHandoff(text, eventId) {
  let envelope
  const bytes = await inflate(base45Decode(text))
  try { envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { refuse('This handoff code is damaged.') }
  return validateHandoff(envelope, eventId)
}

/**
 * Relay copies a phone holds for teammates, as one draft value:
 * { scouts: { <member id>: { operations: [...], received_at } } }. Merging is
 * by operation id; an id that arrives again with a different body is refused,
 * the same rule as the server's operation receipts.
 */
export function mergeRelay(relay, envelope, receivedAt = Date.now()) {
  const next = structuredClone(relay && typeof relay === 'object' && relay.scouts ? relay : { scouts: {} })
  const held = next.scouts[envelope.member_id] ?? { operations: [], received_at: receivedAt }
  const byId = new Map(held.operations.map(op => [op.id, op]))
  let added = 0, same = 0
  for (const op of envelope.operations) {
    const existing = byId.get(op.id)
    if (existing) {
      if (JSON.stringify(existing.args) !== JSON.stringify(op.args)) refuse('A save in this handoff changed after an earlier handoff. Keep both phones for your lead.')
      same++; continue
    }
    byId.set(op.id, { id: op.id, record_id: op.record_id, status: op.status, args: structuredClone(op.args) }); added++
  }
  next.scouts[envelope.member_id] = { operations: [...byId.values()], received_at: receivedAt }
  return { relay: next, added, same }
}

/** A relay entry back into an envelope, to hand back to its scout. */
export function relayEnvelope(relay, memberId, eventId, createdAt = Date.now()) {
  const held = relay?.scouts?.[memberId]
  if (!held?.operations?.length) refuse('No relay copy is held for this scout.')
  return validateHandoff({ format: HANDOFF_FORMAT, member_id: memberId, event_id: eventId, created_at: createdAt, operations: structuredClone(held.operations) }, eventId)
}
