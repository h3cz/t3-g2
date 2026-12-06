import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  crc32, crop, ditherFloydSteinberg, encodePng, fitWithin, MAX_TILES, prepareForGlasses, quantize, scaleGray,
  stretchContrast, TILE_MAX_H, TILE_MAX_W, TILE_MIN, tileGrid, toGray, type Gray,
} from './raster'

const ramp = (w: number, h: number): Gray => ({ w, h, data: Uint8Array.from({ length: w * h }, (_, i) => Math.round(((i % w) / (w - 1)) * 255)) })
const flat = (w: number, h: number, v: number): Gray => ({ w, h, data: new Uint8Array(w * h).fill(v) })
const mean = (g: Gray) => g.data.reduce((a, b) => a + b, 0) / g.data.length

/** Reads a PNG back: its size, colour type and pixels, checking every chunk's CRC. */
function readPng(png: Uint8Array) {
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const view = new DataView(png.buffer, png.byteOffset)
  let o = 8
  let w = 0, h = 0, depth = 0, colour = -1
  const idat: Uint8Array[] = []
  while (o < png.length) {
    const len = view.getUint32(o)
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8))
    const data = png.subarray(o + 8, o + 8 + len)
    expect(view.getUint32(o + 8 + len)).toBe((crc32(png.subarray(o + 4, o + 8 + len)) ^ 0xffffffff) >>> 0)
    if (type === 'IHDR') { w = view.getUint32(o + 8); h = view.getUint32(o + 12); depth = data[8]; colour = data[9] }
    if (type === 'IDAT') idat.push(data)
    o += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const pixels = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    expect(raw[y * (w + 1)]).toBe(0) // filter: none
    pixels.set(raw.subarray(y * (w + 1) + 1, (y + 1) * (w + 1)), y * w)
  }
  return { w, h, depth, colour, pixels }
}

describe('fitting a picture to the glasses', () => {
  it('keeps the proportions inside the box', () => {
    expect(fitWithin({ w: 1920, h: 1080 }, { w: 576, h: 257 })).toEqual({ w: 457, h: 257 })
    expect(fitWithin({ w: 1000, h: 100 }, { w: 576, h: 257 })).toEqual({ w: 576, h: 58 })
  })
  it('does not blow a small icon up past 2x, nor shrink anything below the firmware minimum', () => {
    expect(fitWithin({ w: 32, h: 32 }, { w: 576, h: 257 })).toEqual({ w: 64, h: 64 })
    expect(fitWithin({ w: 4000, h: 10 }, { w: 288, h: 144 })).toEqual({ w: 288, h: TILE_MIN })
  })
})

describe('scaling and grey', () => {
  it('turns RGBA into luminance, over black where transparent', () => {
    const rgba = Uint8Array.from([255, 255, 255, 255, 255, 0, 0, 255, 255, 255, 255, 0, 0, 0, 255, 255])
    expect([...toGray(rgba, 4, 1).data]).toEqual([255, 76, 0, 29])
  })
  it('averages when shrinking, so the overall brightness holds', () => {
    const src = ramp(400, 100)
    const small = scaleGray(src, { w: 100, h: 25 })
    expect(small.w).toBe(100)
    expect(small.data.length).toBe(2500)
    expect(Math.abs(mean(small) - mean(src))).toBeLessThan(2)
  })
  it('stretches a washed-out picture to the full range and leaves a flat one alone', () => {
    const dull: Gray = { w: 100, h: 1, data: Uint8Array.from({ length: 100 }, (_, i) => 100 + Math.round(i / 2)) }
    const out = stretchContrast(dull)
    expect(Math.min(...out.data)).toBe(0)
    expect(Math.max(...out.data)).toBe(255)
    const grey = flat(10, 10, 90)
    expect(stretchContrast(grey)).toBe(grey)
  })
})

describe('dithering to the 16 greys the glasses show', () => {
  it('quantizes to multiples of 17', () => {
    expect(quantize(0)).toBe(0)
    expect(quantize(255)).toBe(255)
    expect(quantize(8)).toBe(0)
    expect(quantize(9)).toBe(17)
    expect(quantize(128)).toBe(136)
  })
  it('only ever outputs the display levels', () => {
    const out = ditherFloydSteinberg(ramp(97, 31))
    for (const v of out.data) expect(v % 17).toBe(0)
  })
  it('keeps the average brightness of a mid-grey that falls between two levels', () => {
    const between = flat(64, 64, 8) // halfway between level 0 and level 17
    const out = ditherFloydSteinberg(between)
    expect(new Set(out.data)).toEqual(new Set([0, 17]))
    expect(Math.abs(mean(out) - 8)).toBeLessThan(0.5)
  })
  it('in 2 levels it is plain black and white with the right share of each', () => {
    const out = ditherFloydSteinberg(flat(50, 50, 64), 2)
    expect(new Set(out.data)).toEqual(new Set([0, 255]))
    expect(Math.abs(mean(out) - 64)).toBeLessThan(3)
  })
  it('does not change its input', () => {
    const src = ramp(20, 5)
    const copy = Uint8Array.from(src.data)
    ditherFloydSteinberg(src)
    expect(src.data).toEqual(copy)
  })
})

describe('tiles', () => {
  it('a picture that fits one container is one tile', () => {
    expect(tileGrid({ w: 288, h: 144 })).toEqual([{ x: 0, y: 0, w: 288, h: 144 }])
  })
  it('full screen splits evenly into 2 x 2, each within a container, covering every pixel once', () => {
    const tiles = tileGrid({ w: 576, h: 257 })
    expect(tiles).toHaveLength(MAX_TILES)
    for (const t of tiles) {
      expect(t.w).toBeLessThanOrEqual(TILE_MAX_W)
      expect(t.h).toBeLessThanOrEqual(TILE_MAX_H)
      expect(t.h).toBeGreaterThanOrEqual(TILE_MIN)
    }
    expect(tiles.reduce((n, t) => n + t.w * t.h, 0)).toBe(576 * 257)
  })
  it('a picture just over a container is split in halves, not a sliver', () => {
    const tiles = tileGrid({ w: 290, h: 100 })
    expect(tiles.map(t => t.w)).toEqual([145, 145])
  })
  it('refuses a picture that would need more than four containers', () => {
    expect(() => tileGrid({ w: 600, h: 300 })).toThrow()
  })
  it('crops the right pixels', () => {
    const src = ramp(10, 4)
    const part = crop(src, { x: 5, y: 2, w: 3, h: 2 })
    expect([...part.data]).toEqual([...src.data.subarray(25, 28), ...src.data.subarray(35, 38)])
  })
})

describe('PNG', () => {
  it('encodes an 8-bit grey PNG that decodes back to the same pixels', () => {
    const img = ramp(300, 3) // rows longer than one stored block would hold several of
    const png = readPng(encodePng(img))
    expect(png).toMatchObject({ w: 300, h: 3, depth: 8, colour: 0 })
    expect(png.pixels).toEqual(img.data)
  })
  it('splits data over 64 KB into several stored blocks', () => {
    const img = ramp(288, 300)
    expect(readPng(encodePng(img)).pixels).toEqual(img.data)
  })
})

describe('the whole pipeline', () => {
  // A real 1920 x 1080 frame is the point of this test, and it is CPU-bound: ~1.4 s on a quiet N100, but a
  // shared CI runner with the other test files in parallel workers has gone past vitest's 5 s default.
  it('a 1080p screenshot becomes four dithered tiles that together fill the fitted size', () => {
    const shot = ramp(1920, 1080)
    const out = prepareForGlasses(shot, { w: 576, h: 257 })
    expect({ w: out.w, h: out.h }).toEqual({ w: 457, h: 257 })
    expect(out.tiles).toHaveLength(4)
    for (const t of out.tiles) {
      const png = readPng(t.png)
      expect({ w: png.w, h: png.h }).toEqual({ w: t.w, h: t.h })
      for (const v of png.pixels) expect(v % 17).toBe(0)
    }
  }, 30_000)
})
