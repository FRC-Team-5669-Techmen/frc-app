// A small QR code ENCODER (ISO/IEC 18004, model 2), alphanumeric mode only,
// error correction level M, versions 1 to 40. Written here rather than added
// as a dependency: the handoff frames use only the alphanumeric character set
// (base45 data, RFC 9285, and a header of digits, capitals and "/"), so one
// mode and one level is the whole need. The structure follows Project Nayuki's
// public QR Code generator (MIT): https://www.nayuki.io/page/qr-code-generator-library
// tests/scouting-handoff.test.js decodes what this draws with jsQR, an
// independent decoder, at several versions; that is the proof it is right.
// Decoding a camera image is jsQR's job (or the browser's BarcodeDetector).

export const ALPHANUMERIC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
// Level M, index = version. Error correction codewords per block, and blocks.
const ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28]
const BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49]

function rawDataModules(ver) {
  let result = (16 * ver + 128) * ver + 64
  if (ver >= 2) {
    const align = Math.floor(ver / 7) + 2
    result -= (25 * align - 10) * align - 55
    if (ver >= 7) result -= 36
  }
  return result
}
const dataCodewords = ver => Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ver] * BLOCKS[ver]
const countBits = ver => (ver <= 9 ? 9 : ver <= 26 ? 11 : 13)
const segmentBits = (ver, length) => 4 + countBits(ver) + 11 * Math.floor(length / 2) + 6 * (length % 2)

/** The most alphanumeric characters version `ver` holds at level M. */
export function alphanumericCapacity(ver) {
  let n = 0
  while (segmentBits(ver, n + 1) <= dataCodewords(ver) * 8) n++
  return n
}

/** The smallest version (1 to 40) that holds `text`, or null if none does. */
export function versionFor(text) {
  for (let ver = 1; ver <= 40; ver++) if (segmentBits(ver, text.length) <= dataCodewords(ver) * 8) return ver
  return null
}

// GF(256) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1.
function multiply(x, y) {
  let z = 0
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x }
  return z
}
function divisor(degree) {
  const result = new Array(degree).fill(0); result[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) { result[j] = multiply(result[j], root); if (j + 1 < result.length) result[j] ^= result[j + 1] }
    root = multiply(root, 0x02)
  }
  return result
}
function remainder(data, div) {
  const result = div.map(() => 0)
  for (const b of data) {
    const factor = b ^ result.shift(); result.push(0)
    div.forEach((coef, i) => { result[i] ^= multiply(coef, factor) })
  }
  return result
}

function alignmentPositions(ver, size) {
  if (ver === 1) return []
  const count = Math.floor(ver / 7) + 2
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (count * 2 - 2)) * 2
  const result = [6]
  for (let pos = size - 7; result.length < count; pos -= step) result.splice(1, 0, pos)
  return result
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

function penalty(m) {
  const size = m.length
  let score = 0
  const line = get => {
    let run = 1
    for (let i = 1; i <= size; i++) {
      if (i < size && get(i) === get(i - 1)) run++
      else { if (run >= 5) score += 3 + run - 5; run = 1 }
    }
    // Finder-like 1:1:3:1:1 with four light modules on one side.
    for (let i = 0; i + 11 <= size; i++) {
      const p = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], q = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1]
      if (p.every((v, k) => (get(i + k) ? 1 : 0) === v) || q.every((v, k) => (get(i + k) ? 1 : 0) === v)) score += 40
    }
  }
  for (let y = 0; y < size; y++) line(x => m[y][x])
  for (let x = 0; x < size; x++) line(y => m[y][x])
  let dark = 0
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (m[y][x]) dark++
    if (x + 1 < size && y + 1 < size && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3
  }
  const total = size * size
  score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10
  return score
}

/**
 * Encode alphanumeric `text` as a QR code at level M. Returns
 * { version, size, modules } where modules[y][x] is true for a dark module.
 * Throws when the text has a character outside the alphanumeric set or is
 * longer than version 40 holds (3391 characters).
 */
export function encodeQr(text, { minVersion = 1, mask: forcedMask = null } = {}) {
  if (typeof text !== 'string' || [...text].some(c => !ALPHANUMERIC.includes(c))) throw new Error('A QR frame may only use QR alphanumeric characters.')
  let ver = versionFor(text)
  if (!ver) throw new Error('This frame is too long for one QR code.')
  ver = Math.max(ver, minVersion)
  const capacity = dataCodewords(ver) * 8
  const bits = []
  const push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1) }
  push(0b0010, 4); push(text.length, countBits(ver))
  for (let i = 0; i + 1 < text.length; i += 2) push(ALPHANUMERIC.indexOf(text[i]) * 45 + ALPHANUMERIC.indexOf(text[i + 1]), 11)
  if (text.length % 2) push(ALPHANUMERIC.indexOf(text[text.length - 1]), 6)
  push(0, Math.min(4, capacity - bits.length))
  push(0, (8 - (bits.length % 8)) % 8)
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8)
  const data = []
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0))

  // Split into blocks, add Reed-Solomon codewords, interleave.
  const blockCount = BLOCKS[ver], eccLen = ECC_PER_BLOCK[ver], rawCodewords = Math.floor(rawDataModules(ver) / 8)
  const shortBlocks = blockCount - (rawCodewords % blockCount), shortLen = Math.floor(rawCodewords / blockCount)
  const div = divisor(eccLen), blocks = []
  for (let i = 0, k = 0; i < blockCount; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < shortBlocks ? 0 : 1)); k += dat.length
    const ecc = remainder(dat, div)
    if (i < shortBlocks) dat.push(0)
    blocks.push(dat.concat(ecc))
  }
  const codewords = []
  for (let i = 0; i < blocks[0].length; i++) blocks.forEach((block, j) => { if (i !== shortLen - eccLen || j >= shortBlocks) codewords.push(block[i]) })

  const size = ver * 4 + 17
  const modules = Array.from({ length: size }, () => new Array(size).fill(false))
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false))
  const set = (x, y, dark) => { modules[y][x] = dark; fixed[y][x] = true }
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0) }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy
      if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4)
    }
  }
  const align = alignmentPositions(ver, size)
  for (let i = 0; i < align.length; i++) for (let j = 0; j < align.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) continue
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(align[i] + dx, align[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
  }
  const drawFormat = mask => {
    const value = (0 << 3) | mask // level M has format bits 00
    let rem = value
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
    const bitsF = ((value << 10) | rem) ^ 0x5412, bit = i => ((bitsF >>> i) & 1) === 1
    for (let i = 0; i <= 5; i++) set(8, i, bit(i))
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8))
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i))
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i))
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i))
    set(8, size - 8, true)
  }
  drawFormat(0) // reserve the format area before placing data
  if (ver >= 7) {
    let rem = ver
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
    const vbits = (ver << 12) | rem
    for (let i = 0; i < 18; i++) { const dark = ((vbits >>> i) & 1) === 1, a = size - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, dark); set(b, a, dark) }
  }
  let i = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, upward = ((right + 1) & 2) === 0, y = upward ? size - 1 - vert : vert
      if (!fixed[y][x] && i < codewords.length * 8) { modules[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++ }
    }
  }
  const applyMask = mask => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) modules[y][x] = !modules[y][x] }
  let best = forcedMask
  if (best === null) {
    let low = Infinity
    for (let mask = 0; mask < 8; mask++) {
      applyMask(mask); drawFormat(mask)
      const p = penalty(modules)
      if (p < low) { low = p; best = mask }
      applyMask(mask)
    }
  }
  applyMask(best); drawFormat(best)
  return { version: ver, size, mask: best, modules }
}

/** One SVG path string ("M x y h1 v1 h-1 z" per dark module), quiet zone `margin`. */
export function qrPath({ size, modules }, margin = 4) {
  let d = ''
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (modules[y][x]) d += `M${x + margin} ${y + margin}h1v1h-1z`
  return { d, viewBox: `0 0 ${size + margin * 2} ${size + margin * 2}` }
}
