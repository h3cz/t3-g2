#!/usr/bin/env node
/**
 * Validates assets/icon.png (or the path given as the first argument) against
 * Even Realities icon rules:
 *   - PNG exactly 24x24
 *   - Each pixel fully transparent (alpha=0) or fully opaque #F4F4F4 (R=G=B=0xf4, alpha=255)
 *   - Visible pixels in complete 2x2 blocks (the design is on a 12x12 grid, upscaled x2)
 *   - File size <= 1 MB
 *
 * Usage: node scripts/check-icon.mjs [path/to/icon.png]
 * Exits 0 on pass, 1 on failure.
 */
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

const PATH = process.argv[2] ?? 'assets/icon.png'

function fail(msg) { console.error(`FAIL ${PATH}: ${msg}`); process.exit(1) }

const buf = readFileSync(PATH)

// Size
if (buf.length > 1_048_576) fail(`file size ${buf.length} exceeds 1 MB`)

// PNG signature
const SIG = [137, 80, 78, 71, 13, 10, 26, 10]
if (SIG.some((b, i) => buf[i] !== b)) fail('not a PNG file')

// IHDR
const ihdrLen = buf.readUInt32BE(8)
if (ihdrLen !== 13) fail(`unexpected IHDR length ${ihdrLen}`)
if (buf.toString('ascii', 12, 16) !== 'IHDR') fail('missing IHDR chunk')
const W = buf.readUInt32BE(16)
const H = buf.readUInt32BE(20)
const bitDepth = buf[24]
const colorType = buf[25]
if (W !== 24 || H !== 24) fail(`dimensions are ${W}x${H}; expected 24x24`)
if (bitDepth !== 8) fail(`bit depth is ${bitDepth}; expected 8`)
if (colorType !== 6) fail(`color type is ${colorType}; expected 6 (RGBA)`)

// Collect IDAT data
const idatChunks = []
let pos = 8
while (pos < buf.length - 4) {
  const len = buf.readUInt32BE(pos)
  const type = buf.toString('ascii', pos + 4, pos + 8)
  if (type === 'IDAT') idatChunks.push(buf.slice(pos + 8, pos + 8 + len))
  if (type === 'IEND') break
  pos += 12 + len
}
if (!idatChunks.length) fail('no IDAT chunk found')

const compressed = Buffer.concat(idatChunks)
const raw = inflateSync(compressed)
const rowBytes = 1 + W * 4  // filter + RGBA pixels

if (raw.length !== H * rowBytes) fail(`unexpected raw data length ${raw.length}`)

// Decode pixels
const pixels = Array.from({ length: H }, (_, y) => {
  const base = y * rowBytes
  if (raw[base] !== 0) fail(`row ${y} uses non-None filter byte ${raw[base]}; re-generate with filter 0`)
  return Array.from({ length: W }, (_, x) => {
    const off = base + 1 + x * 4
    return { r: raw[off], g: raw[off + 1], b: raw[off + 2], a: raw[off + 3] }
  })
})

let errors = 0
const err = msg => { console.error(`  ${msg}`); errors++ }

// Rule 1: each pixel fully transparent or fully opaque #F4F4F4
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const { r, g, b, a } = pixels[y][x]
    if (a !== 0 && a !== 255) err(`pixel (${x},${y}): alpha=${a} is not 0 or 255`)
    else if (a === 255 && (r !== 0xf4 || g !== 0xf4 || b !== 0xf4)) err(`pixel (${x},${y}): opaque but color is rgb(${r},${g},${b}), not #F4F4F4`)
  }
}

// Rule 2: visible pixels in complete 2x2 blocks
for (let by = 0; by < H; by += 2) {
  for (let bx = 0; bx < W; bx += 2) {
    const alphas = [pixels[by][bx].a, pixels[by][bx + 1].a, pixels[by + 1][bx].a, pixels[by + 1][bx + 1].a]
    if (!alphas.every(a => a === alphas[0])) err(`2x2 block at (${bx},${by}): pixels have mixed transparency ${alphas.join(',')}`)
  }
}

if (errors > 0) {
  console.error(`FAIL ${PATH}: ${errors} violation(s)`)
  process.exit(1)
}
console.log(`OK ${PATH}: 24x24, all pixels #F4F4F4/transparent, all 2x2 blocks uniform`)
