#!/usr/bin/env node
/**
 * Generates assets/icon.png: a 24x24 RGBA PNG with the Even icon rules.
 * Rules: each pixel fully transparent OR fully opaque #F4F4F4; visible pixels in
 * complete 2x2 blocks (design on 12x12 grid, upscale x2).
 *
 * Glyph: glasses (rows 1-3) + terminal prompt >_ (rows 6-8).
 *
 * Usage: node scripts/gen-icon.mjs [--out <path>]
 */
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'

const outArg = process.argv.indexOf('--out')
const OUT = outArg >= 0 ? process.argv[outArg + 1] : 'assets/icon.png'

// 12x12 design grid (1 = opaque #F4F4F4, 0 = transparent)
// Each cell maps to a 2x2 block in the 24x24 PNG.
const GRID = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // row 0
  [0, 1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 0], // row 1  glasses frames + bridge
  [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 0], // row 2  glasses sides
  [0, 1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 0], // row 3  glasses bottom + bridge
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // row 4
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // row 5
  [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // row 6  > top-left
  [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0], // row 7  > point
  [0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 0, 0], // row 8  > bottom + _ underline
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // row 9
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // row 10
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // row 11
]

const W = 24
const H = 24
const OPAQUE = [0xf4, 0xf4, 0xf4, 0xff]  // #F4F4F4, fully opaque
const TRANSPARENT = [0, 0, 0, 0]          // fully transparent

// Build 24x24 pixel grid (RGBA)
const pixels = Array.from({ length: H }, (_, y) =>
  Array.from({ length: W }, (_, x) => {
    const gridRow = Math.floor(y / 2)
    const gridCol = Math.floor(x / 2)
    return GRID[gridRow][gridCol] === 1 ? OPAQUE : TRANSPARENT
  })
)

// Raw PNG filter-0 scanlines
const rawRows = pixels.map(row => {
  const scan = new Uint8Array(1 + W * 4)
  scan[0] = 0 // filter type None
  for (let x = 0; x < W; x++) {
    const [r, g, b, a] = row[x]
    scan[1 + x * 4] = r
    scan[2 + x * 4] = g
    scan[3 + x * 4] = b
    scan[4 + x * 4] = a
  }
  return scan
})

const rawData = new Uint8Array(rawRows.reduce((acc, r) => acc + r.length, 0))
let offset = 0
for (const r of rawRows) { rawData.set(r, offset); offset += r.length }

function crc32(buf) {
  let crc = 0xffffffff
  const table = crc32.table ??= (() => {
    const t = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      t[n] = c
    }
    return t
  })()
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const crcBuf = Buffer.concat([typeBytes, Buffer.from(data)])
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(crcBuf))
  return Buffer.concat([len, typeBytes, Buffer.from(data), c])
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(W, 0)
ihdr.writeUInt32BE(H, 4)
ihdr[8] = 8   // bit depth
ihdr[9] = 6   // color type: RGBA
ihdr[10] = 0  // compression
ihdr[11] = 0  // filter
ihdr[12] = 0  // interlace

const idatData = deflateSync(rawData, { level: 9 })
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), // PNG signature
  chunk('IHDR', ihdr),
  chunk('IDAT', idatData),
  chunk('IEND', Buffer.alloc(0)),
])

writeFileSync(OUT, png)
console.log(`wrote ${OUT}: ${png.length} bytes, ${W}x${H} RGBA`)

// Verify rules
let violations = 0
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const [r, g, b, a] = pixels[y][x]
    if (a !== 0 && a !== 255) { console.error(`pixel (${x},${y}) has non-binary alpha ${a}`); violations++ }
    if (a === 255 && (r !== 0xf4 || g !== 0xf4 || b !== 0xf4)) { console.error(`pixel (${x},${y}) is opaque but not #F4F4F4`); violations++ }
  }
}
// Check 2x2 block rule: for each 2x2 block, pixels must all be the same
for (let by = 0; by < H; by += 2) {
  for (let bx = 0; bx < W; bx += 2) {
    const alphas = [pixels[by][bx][3], pixels[by][bx+1][3], pixels[by+1][bx][3], pixels[by+1][bx+1][3]]
    if (!alphas.every(a => a === alphas[0])) { console.error(`2x2 block at (${bx},${by}) is not uniform`); violations++ }
  }
}
if (violations === 0) {
  console.log('icon rules: OK (all pixels binary alpha #F4F4F4/transparent, all 2x2 blocks uniform)')
} else {
  process.exit(1)
}
