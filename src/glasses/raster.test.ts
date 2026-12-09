import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  analyse, classify, crc32, crop, ditherFloydSteinberg, encodePng, fitWithin, liftGamma, MAX_TILES, posterize, prepareForGlasses,
  quantize, renderForGlasses, scaleGray, stretchContrast, thicken, TILE_MAX_H, TILE_MAX_W, TILE_MIN, tileGrid, toGray, type Gray, type Prepared,
} from './raster'
import { diagramOnWhite, LINE_EVERY, lightScreenshot, photoGradient, rgbaFromGray, transparentLines } from './testImages'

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
  it('composites over another background when asked: transparent becomes that, half-transparent blends', () => {
    const rgba = Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 128])
    expect([...toGray(rgba, 3, 1, 255).data]).toEqual([255, 0, 127])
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
  it('is serpentine: odd rows run right to left, so their error moves left', () => {
    // Row 1 is [0, 100, 100] in two levels. Right to left: 100 -> 0 carries 7/16 of 100 left, making the
    // middle 143.75 -> 255. Left to right would have given [0, 0, 255] instead.
    const img: Gray = { w: 3, h: 2, data: Uint8Array.from([0, 0, 0, 0, 100, 100]) }
    expect([...ditherFloydSteinberg(img, 2).data.subarray(3)]).toEqual([0, 255, 0])
  })
  it('posterizes to a few flat levels without dithering', () => {
    const out = posterize(ramp(256, 2), 4)
    expect(new Set(out.data)).toEqual(new Set([0, 85, 170, 255]))
    // Neighbours in a flat run stay equal: no dither pattern.
    expect(out.data[10]).toBe(out.data[11])
  })
})

describe('line art helpers', () => {
  it('lifts the mid tones, leaving black and white alone', () => {
    const out = liftGamma({ w: 3, h: 1, data: Uint8Array.from([0, 64, 255]) }, 0.7)
    expect(out.data[0]).toBe(0)
    expect(out.data[1]).toBeGreaterThan(64)
    expect(out.data[2]).toBe(255)
  })
  it('thickens a one-pixel bright line with a max filter, a dark one with a min filter', () => {
    const bright = flat(9, 9, 0)
    for (let y = 0; y < 9; y++) bright.data[y * 9 + 4] = 255
    const wide = thicken(bright, 1, true)
    expect([...wide.data.subarray(0, 9)]).toEqual([0, 0, 0, 255, 255, 255, 0, 0, 0])
    const dark = flat(9, 9, 255)
    for (let x = 0; x < 9; x++) dark.data[4 * 9 + x] = 0
    const heavy = thicken(dark, 2, false)
    expect([...Array.from({ length: 9 }, (_, y) => heavy.data[y * 9])]).toEqual([255, 255, 0, 0, 0, 0, 0, 255, 255])
  })
})

/** The whole picture back from its tiles. */
function untile(p: Prepared): Gray {
  const data = new Uint8Array(p.w * p.h)
  for (const t of p.tiles) {
    const png = readPng(t.png)
    for (let y = 0; y < t.h; y++) data.set(png.pixels.subarray(y * t.w, (y + 1) * t.w), (t.y + y) * p.w + t.x)
  }
  return { w: p.w, h: p.h, data }
}

describe('telling pictures apart', () => {
  it('a diagram on white is a diagram', () => {
    expect(classify(analyse(diagramOnWhite()))).toBe('diagram')
  })
  it('black lines on a transparent sheet are a diagram, to be put on white (not lost on black)', () => {
    const stats = analyse(transparentLines())
    expect(stats.transparent).toBeGreaterThan(0.9)
    expect(stats.inkDark).toBe(true)
    expect(classify(stats)).toBe('diagram')
  })
  it('a smooth gradient is a photo', () => {
    expect(classify(analyse(photoGradient()))).toBe('photo')
    expect(classify(analyse(rgbaFromGray(ramp(400, 200))))).toBe('photo')
  })
  it('a light interface with text is a screenshot', () => {
    expect(classify(analyse(lightScreenshot()))).toBe('screenshot')
  })
})

describe('drawing each kind', () => {
  const BOX = { w: 576, h: 257 }

  it('a diagram on white is inverted: black ground, bright strokes, 4 flat levels', () => {
    const { prepared, info } = renderForGlasses(diagramOnWhite(), BOX)
    expect(info).toMatchObject({ detected: 'diagram', kind: 'diagram', inverted: true })
    const out = untile(prepared)
    expect([...new Set(out.data)].every(v => [0, 85, 170, 255].includes(v))).toBe(true)
    expect(out.data[0]).toBe(0) // the white page is now black
    // The 2 px horizontal connector (source y 174-175, scaled by 257/600) is lit along its run.
    const y = Math.round(175 * (prepared.h / 600))
    const lit = Array.from({ length: 40 }, (_, i) => Math.max(out.data[(y - 1) * out.w + 200 + i], out.data[y * out.w + 200 + i]))
    expect(Math.min(...lit)).toBeGreaterThanOrEqual(170)
  })

  it('a transparent PNG with black lines comes out as bright lines on black, thickened so none vanish', () => {
    const src = transparentLines()
    const { prepared, info } = renderForGlasses(src, BOX)
    expect(info).toMatchObject({ kind: 'diagram', inverted: true })
    const out = untile(prepared)
    const scale = prepared.w / src.w
    expect(scale).toBeLessThan(0.5) // the case that needs thickening
    // Every vertical line shows up bright in the middle row.
    const mid = Math.floor(out.h / 2)
    for (let x = 30; x < src.w; x += LINE_EVERY) {
      const at = Math.round(x * scale)
      const near = [at - 1, at, at + 1].filter(c => c >= 0 && c < out.w).map(c => out.data[mid * out.w + c])
      expect(Math.max(...near)).toBeGreaterThanOrEqual(170)
    }
    // Between lines it stays black.
    const gap = Math.round(60 * scale)
    expect(out.data[Math.round(60 * scale) * out.w + gap]).toBe(0)
    // Over black (the old way), the same picture was nothing at all.
    expect(toGray(src.data, src.w, src.h).data.every(v => v === 0)).toBe(true)
  })

  it('a photo is not inverted and keeps its dithered 16 greys', () => {
    const { prepared, info } = renderForGlasses(photoGradient(), BOX)
    expect(info).toMatchObject({ detected: 'photo', kind: 'photo', inverted: false })
    const out = untile(prepared)
    const levels = [...new Set(out.data)]
    expect(levels.every(v => v % 17 === 0)).toBe(true)
    expect(levels.length).toBeGreaterThan(10)
  })

  it('a light screenshot is inverted and not dithered', () => {
    const { prepared, info } = renderForGlasses(lightScreenshot(), BOX)
    expect(info).toMatchObject({ kind: 'screenshot', inverted: true })
    const out = untile(prepared)
    // The white page (top right, under the title bar) is black now.
    expect(out.data[Math.round(out.h * 0.95) * out.w + out.w - 4]).toBe(0)
  })

  it('a manual choice wins over detection; invert flips the kind\'s own choice', () => {
    const asPhoto = renderForGlasses(diagramOnWhite(), BOX, { kind: 'photo', invert: false })
    expect(asPhoto.info).toMatchObject({ detected: 'diagram', kind: 'photo', inverted: false })
    expect(untile(asPhoto.prepared).data[0]).toBe(255) // white stays white
    const flipped = renderForGlasses(diagramOnWhite(), BOX, { kind: 'auto', invert: true })
    expect(flipped.info).toMatchObject({ kind: 'diagram', inverted: false })
    const photoInverted = renderForGlasses(photoGradient(), BOX, { kind: 'auto', invert: true })
    expect(photoInverted.info.inverted).toBe(true)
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
