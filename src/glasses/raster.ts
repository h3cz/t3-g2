/**
 * Pictures for the glasses' image containers. Each container takes up to 288 x 144 pixels and the
 * glasses show 16 grey levels, so a picture is scaled to fit, turned to grey, dithered to those 16
 * levels here (so the glasses' own 4-bit conversion has nothing left to round), cut into tiles of at
 * most one container each, and each tile sent as a PNG.
 *
 * Everything in this file is plain arithmetic on byte arrays, so it runs (and is tested) without a
 * browser. Decoding the downloaded file into pixels is the only part that needs one (see mediaView).
 */

export const TILE_MAX_W = 288
export const TILE_MAX_H = 144
/** The firmware rejects image containers smaller than this on either side. */
export const TILE_MIN = 20
/** At most four image containers on a page. */
export const MAX_TILES = 4
export const GREY_LEVELS = 16

export interface Size { w: number; h: number }
export interface Gray extends Size { data: Uint8Array }
export interface Tile { x: number; y: number; w: number; h: number }

/** The largest size with the picture's proportions inside the box, never enlarged past 2x, never under the minimum. */
export function fitWithin(src: Size, box: Size, maxUpscale = 2): Size {
  if (src.w <= 0 || src.h <= 0) return { w: TILE_MIN, h: TILE_MIN }
  const scale = Math.min(box.w / src.w, box.h / src.h, maxUpscale)
  return {
    w: Math.max(TILE_MIN, Math.min(box.w, Math.round(src.w * scale))),
    h: Math.max(TILE_MIN, Math.min(box.h, Math.round(src.h * scale))),
  }
}

/**
 * Luminance of RGBA pixels, composited over `background` where transparent: black by default (the
 * glasses' background: black is "off"), white for dark ink on a transparent sheet.
 */
export function toGray(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, background = 0): Gray {
  const data = new Uint8Array(w * h)
  for (let i = 0, p = 0; p < data.length; i += 4, p++) {
    const alpha = rgba[i + 3] / 255
    data[p] = Math.round((0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * alpha + background * (1 - alpha))
  }
  return { w, h, data }
}

/**
 * Area-average downscale (or nearest-neighbour upscale) of a grey image. The browser's canvas does
 * the first, coarse pass; this keeps scaling testable and is what the tests and demo use.
 */
export function scaleGray(src: Gray, to: Size): Gray {
  const out = new Uint8Array(to.w * to.h)
  const sx = src.w / to.w
  const sy = src.h / to.h
  for (let y = 0; y < to.h; y++) {
    const y0 = Math.floor(y * sy)
    const y1 = Math.max(y0 + 1, Math.min(src.h, Math.floor((y + 1) * sy)))
    for (let x = 0; x < to.w; x++) {
      const x0 = Math.floor(x * sx)
      const x1 = Math.max(x0 + 1, Math.min(src.w, Math.floor((x + 1) * sx)))
      let sum = 0
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += src.data[yy * src.w + xx]
      out[y * to.w + x] = Math.round(sum / ((y1 - y0) * (x1 - x0)))
    }
  }
  return { w: to.w, h: to.h, data: out }
}

/**
 * Stretches the used range to full black..white. Screenshots and photos are often mid-grey on
 * mid-grey; on a 16-level display that collapses to a flat smear. 1% of pixels are allowed to clip
 * at each end so a few stray specks do not hold the stretch back.
 */
export function stretchContrast(img: Gray): Gray {
  const hist = new Uint32Array(256)
  for (const v of img.data) hist[v]++
  const clip = Math.floor(img.data.length * 0.01)
  let lo = 0
  for (let seen = 0; lo < 255 && seen + hist[lo] <= clip; lo++) seen += hist[lo]
  let hi = 255
  for (let seen = 0; hi > lo && seen + hist[hi] <= clip; hi--) seen += hist[hi]
  if (hi - lo < 16) return img // flat picture: stretching would only amplify noise
  const data = new Uint8Array(img.data.length)
  for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(255, Math.round(((img.data[i] - lo) * 255) / (hi - lo))))
  return { ...img, data }
}

/** The nearest of the display's grey levels, as an 8-bit value (0, 17, 34, ... 255). */
export const quantize = (v: number, levels = GREY_LEVELS) => {
  const step = 255 / (levels - 1)
  return Math.round(Math.round(Math.max(0, Math.min(255, v)) / step) * step)
}

/**
 * Floyd–Steinberg error diffusion to `levels` greys, serpentine: rows alternate direction, so the error
 * does not pile up along one edge and leave the diagonal "worms" a one-way scan draws. Returns a new
 * image; the input is untouched.
 */
export function ditherFloydSteinberg(img: Gray, levels = GREY_LEVELS): Gray {
  const { w, h } = img
  const work = Float32Array.from(img.data)
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const dir = y % 2 === 0 ? 1 : -1
    for (let k = 0; k < w; k++) {
      const x = dir === 1 ? k : w - 1 - k
      const i = y * w + x
      const old = work[i]
      const q = quantize(old, levels)
      out[i] = q
      const err = old - q
      const ahead = x + dir
      const behind = x - dir
      if (ahead >= 0 && ahead < w) work[i + dir] += (err * 7) / 16
      if (y + 1 < h) {
        if (behind >= 0 && behind < w) work[i + w - dir] += (err * 3) / 16
        work[i + w] += (err * 5) / 16
        if (ahead >= 0 && ahead < w) work[i + w + dir] += err / 16
      }
    }
  }
  return { w, h, data: out }
}

/** Every pixel to its nearest of `levels` greys, without dithering: flat areas stay flat, edges stay clean. */
export function posterize(img: Gray, levels: number): Gray {
  const lut = Uint8Array.from({ length: 256 }, (_, v) => quantize(v, levels))
  return { ...img, data: img.data.map(v => lut[v]) }
}

/** Light becomes dark and dark light. */
export function invertGray(img: Gray): Gray {
  return { ...img, data: img.data.map(v => 255 - v) }
}

/** One grey value with its mid tones lifted (gamma under 1): thin lines that averaged down to dim grey show again. */
export const liftValue = (v: number, gamma: number) => Math.min(255, Math.round(255 * Math.pow(Math.max(0, v) / 255, gamma)))

export function liftGamma(img: Gray, gamma: number): Gray {
  if (gamma === 1) return img
  const lut = Uint8Array.from({ length: 256 }, (_, v) => liftValue(v, gamma))
  return { ...img, data: img.data.map(v => lut[v]) }
}

/**
 * Thickens thin strokes before a big downscale, so a one-pixel line does not average away to nothing:
 * a square max filter (bright ink on a dark ground) or min filter (dark ink on a light ground) of
 * `radius`. Separable, so it costs 2 x (2r + 1) reads per pixel.
 */
export function thicken(img: Gray, radius: number, brightInk: boolean): Gray {
  const r = Math.floor(radius)
  if (r < 1) return img
  const { w, h } = img
  const pick = brightInk ? (a: number, b: number) => (a > b ? a : b) : (a: number, b: number) => (a < b ? a : b)
  const start = brightInk ? 0 : 255
  const across = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      let v = start
      for (let xx = Math.max(0, x - r), end = Math.min(w - 1, x + r); xx <= end; xx++) v = pick(v, img.data[row + xx])
      across[row + x] = v
    }
  }
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = start
      for (let yy = Math.max(0, y - r), end = Math.min(h - 1, y + r); yy <= end; yy++) v = pick(v, across[yy * w + x])
      out[y * w + x] = v
    }
  }
  return { w, h, data: out }
}

/**
 * Splits a picture into at most MAX_TILES tiles of at most one container each, in equal columns and
 * rows (so no sliver comes out below the firmware minimum). Positions are relative to the picture.
 */
export function tileGrid(size: Size): Tile[] {
  const cols = Math.ceil(size.w / TILE_MAX_W)
  const rows = Math.ceil(size.h / TILE_MAX_H)
  if (cols * rows > MAX_TILES) throw new Error(`picture ${size.w}x${size.h} needs more than ${MAX_TILES} tiles`)
  const edges = (total: number, parts: number) => Array.from({ length: parts + 1 }, (_, i) => Math.round((total * i) / parts))
  const xs = edges(size.w, cols)
  const ys = edges(size.h, rows)
  const tiles: Tile[] = []
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) tiles.push({ x: xs[c], y: ys[r], w: xs[c + 1] - xs[c], h: ys[r + 1] - ys[r] })
  return tiles
}

export function crop(img: Gray, tile: Tile): Gray {
  const data = new Uint8Array(tile.w * tile.h)
  for (let y = 0; y < tile.h; y++) data.set(img.data.subarray((tile.y + y) * img.w + tile.x, (tile.y + y) * img.w + tile.x + tile.w), y * tile.w)
  return { w: tile.w, h: tile.h, data }
}

// --- PNG ---------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8)
  return crc
}

function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (const v of bytes) { a = (a + v) % 65521; b = (b + a) % 65521 }
  return ((b << 16) | a) >>> 0
}

/** zlib stream with uncompressed ("stored") deflate blocks: no dependency, always valid. */
export function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(raw.length / 65535))
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4)
  out[0] = 0x78; out[1] = 0x01
  let o = 2
  for (let i = 0; i < blocks; i++) {
    const chunk = raw.subarray(i * 65535, Math.min(raw.length, (i + 1) * 65535))
    out[o++] = i === blocks - 1 ? 1 : 0
    out[o++] = chunk.length & 0xff; out[o++] = chunk.length >>> 8
    out[o++] = ~chunk.length & 0xff; out[o++] = (~chunk.length >>> 8) & 0xff
    out.set(chunk, o)
    o += chunk.length
  }
  new DataView(out.buffer).setUint32(o, adler32(raw))
  return out
}

/** The bytes a PNG of this grey image stores before compression: each row starts with filter 0. */
export function pngScanlines(img: Gray): Uint8Array {
  const raw = new Uint8Array(img.h * (img.w + 1))
  for (let y = 0; y < img.h; y++) raw.set(img.data.subarray(y * img.w, (y + 1) * img.w), y * (img.w + 1) + 1)
  return raw
}

/**
 * An 8-bit greyscale PNG, stored uncompressed by default. Size does not matter here: the PNG only
 * crosses from the WebView to the Even app on the phone, which converts it to 4-bit before it goes
 * over Bluetooth, so compressing it would cost time and buy nothing on the slow link.
 */
export function encodePng(img: Gray, zlib: Uint8Array = zlibStored(pngScanlines(img))): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length)
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
    out.set(data, 8)
    view.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0)
    return out
  }
  const ihdr = new Uint8Array(13)
  const v = new DataView(ihdr.buffer)
  v.setUint32(0, img.w); v.setUint32(4, img.h)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 0 // greyscale
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib), chunk('IEND', new Uint8Array(0))]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

export interface PreparedTile extends Tile { png: Uint8Array }
export interface Prepared extends Size { tiles: PreparedTile[] }

/** A finished picture (already in the display's greys) cut into tiles and encoded. */
export function toTiles(img: Gray): Prepared {
  return { w: img.w, h: img.h, tiles: tileGrid(img).map(t => ({ ...t, png: encodePng(crop(img, t)) })) }
}

/**
 * Grey pixels to what the glasses get, as a photo: fitted into `box`, contrast stretched, dithered,
 * tiled, encoded. `box` must fit in MAX_TILES containers.
 */
export function prepareForGlasses(src: Gray, box: Size): Prepared {
  const size = fitWithin(src, box)
  const scaled = src.w === size.w && src.h === size.h ? src : scaleGray(src, size)
  return toTiles(ditherFloydSteinberg(stretchContrast(scaled)))
}

// --- what kind of picture it is, and how to draw each kind ----------------------------------------

/** Decoded pixels, 4 bytes (RGBA) each. */
export interface Rgba extends Size { data: Uint8ClampedArray | Uint8Array }

/**
 * - diagram: line art (charts, flowcharts, logos): few flat tones, mostly background.
 * - screenshot: an interface or a page of text: a dominant flat background, more tones, many edges.
 * - photo: continuous tone.
 */
export type ImageKind = 'diagram' | 'screenshot' | 'photo'
export const IMAGE_KINDS: readonly ImageKind[] = ['diagram', 'screenshot', 'photo']

/** How to draw one picture: `kind` 'auto' uses what was detected; `invert` flips the kind's own choice. */
export interface RenderChoice { kind: ImageKind | 'auto'; invert: boolean }
export const AUTO: RenderChoice = { kind: 'auto', invert: false }

/** What a picture was found to be and how it was drawn. */
export interface RenderInfo { detected: ImageKind; kind: ImageKind; inverted: boolean; choice: RenderChoice }

export interface ImageStats {
  /** Share of pixels that are mostly transparent. */
  transparent: number
  /** The visible parts of a transparent picture are dark, so they need a light sheet behind them. */
  inkDark: boolean
  /** The most common grey (after compositing), as a 0-255 bin centre. */
  background: number
  /** Share of flat pixels at the background grey or one bin either side (compression noise). */
  backgroundShare: number
  /** Share of flat pixels in the 2 and 4 fullest of 16 grey bins. */
  top2: number
  top4: number
  /** How many of the 16 grey bins hold at least 0.5% of the flat pixels. */
  levels: number
  /** Share of (sampled) pixels on a hard edge. */
  edges: number
}

const BINS = 16
/** Tones and edges are measured on a grid of about this many pixels: enough for proportions, fast on any size. */
const SAMPLE_PIXELS = 40_000
const lumaAt = (d: Uint8ClampedArray | Uint8Array, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]

/** Measures a picture for `classify`: transparency, its grey histogram, and how much of it is edges. */
export function analyse(src: Rgba): ImageStats {
  const { w, h, data } = src
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / SAMPLE_PIXELS)))
  const cols = Math.ceil(w / step)
  const rows = Math.ceil(h / step)
  // Every pixel for transparency and ink: thin lines on a transparent sheet fall between sample points.
  let transparent = 0
  let opaque = 0
  let ink = 0
  for (let i = 0; i < w * h * 4; i += 4) {
    if (data[i + 3] < 128) transparent++
    else { opaque++; ink += lumaAt(data, i) }
  }
  const total = cols * rows
  const transparentShare = transparent / (w * h)
  const inkDark = transparentShare > 0.02 && opaque > 0 && ink / opaque < 128
  const sheet = inkDark ? 255 : 0
  const grid = new Uint8Array(total)
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const i = (gy * step * w + gx * step) * 4
      const a = data[i + 3] / 255
      grid[gy * cols + gx] = Math.round(lumaAt(data, i) * a + sheet * (1 - a))
    }
  }
  // Tones are counted on flat points only (close to the neighbours right and below): the soft steps a
  // resize or antialiasing puts along every edge would otherwise read as extra tones.
  const all = new Uint32Array(BINS)
  const flat = new Uint32Array(BINS)
  let edges = 0
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const p = gy * cols + gx
      const right = gx + 1 < cols ? Math.abs(grid[p] - grid[p + 1]) : 0
      const down = gy + 1 < rows ? Math.abs(grid[p] - grid[p + cols]) : 0
      const bin = Math.min(BINS - 1, grid[p] >> 4)
      all[bin]++
      if (right <= 12 && down <= 12) flat[bin]++
      if (right + down > 64) edges++
    }
  }
  const flatCount = flat.reduce((n, c) => n + c, 0)
  // Mostly texture (foliage, noise): no flat ground to speak of, so count everything.
  const hist = flatCount >= total * 0.2 ? flat : all
  const counted = flatCount >= total * 0.2 ? flatCount : total
  let peak = 0
  for (let b = 1; b < BINS; b++) if (hist[b] > hist[peak]) peak = b
  const near = hist[peak] + (peak > 0 ? hist[peak - 1] : 0) + (peak < BINS - 1 ? hist[peak + 1] : 0)
  const sorted = [...hist].sort((a, b) => b - a)
  return {
    transparent: transparentShare,
    inkDark,
    background: peak * 16 + 8,
    backgroundShare: near / counted,
    top2: (sorted[0] + sorted[1]) / counted,
    top4: (sorted[0] + sorted[1] + sorted[2] + sorted[3]) / counted,
    levels: sorted.filter(n => n >= counted * 0.005).length,
    edges: edges / total,
  }
}

/** Diagram, screenshot or photo, from `analyse`. Heuristic: a wrong guess is fixed from the menu. */
export function classify(stats: ImageStats): ImageKind {
  // A cut-out on a transparent sheet with few tones: a logo, an icon, a chart drawn for any background.
  if (stats.transparent > 0.2 && stats.top2 >= 0.7) return 'diagram'
  // Nearly two flat tones, mostly background: line art; dense with edges, it is text, which reads as a screenshot.
  if (stats.backgroundShare >= 0.5 && stats.top2 >= 0.85 && stats.levels <= 8) return stats.edges > 0.08 ? 'screenshot' : 'diagram'
  // A big flat background and a handful of tones: an interface.
  if (stats.backgroundShare >= 0.3 && stats.top4 >= 0.75) return 'screenshot'
  return 'photo'
}

export interface Preset {
  /** Swap light and dark when the background is light, so lines and text glow on black. */
  invertLight: boolean
  /** Mid-tone lift after scaling (1: none). */
  gamma: number
  /** The most a stroke is thickened, in source pixels either side, when the picture shrinks below half. */
  maxThicken: number
  levels: number
  dither: boolean
}

export const PRESETS: Record<ImageKind, Preset> = {
  // The same lift inline page SVGs get (svgImage), 4 clean levels: antialiasing becomes one soft step.
  diagram: { invertLight: true, gamma: 0.7, maxThicken: 2, levels: 4, dither: false },
  // Text needs its antialiasing but not dither noise around every letter.
  screenshot: { invertLight: true, gamma: 0.85, maxThicken: 1, levels: GREY_LEVELS, dither: false },
  photo: { invertLight: false, gamma: 1, maxThicken: 0, levels: GREY_LEVELS, dither: true },
}

/** A background at least this light (and at least this common) counts as light. */
const LIGHT = 160
const LIGHT_SHARE = 0.25

/**
 * Decoded pixels to what the glasses get, drawn for what the picture is (or what `choice` says it is).
 * `src` is the decoder's output: at least the fitted size, often larger so strokes can be thickened
 * before the last downscale; it is never enlarged here.
 */
export function renderForGlasses(src: Rgba, box: Size, choice: RenderChoice = AUTO): { prepared: Prepared; info: RenderInfo } {
  const stats = analyse(src)
  const detected = classify(stats)
  const kind = choice.kind === 'auto' ? detected : choice.kind
  const preset = PRESETS[kind]
  let gray = toGray(src.data, src.w, src.h, stats.inkDark ? 255 : 0)
  const light = stats.background >= LIGHT && stats.backgroundShare >= LIGHT_SHARE
  const autoInvert = preset.invertLight && light
  const inverted = choice.invert ? !autoInvert : autoInvert
  if (inverted) gray = invertGray(gray)
  const size = fitWithin(src, box, 1)
  const scale = Math.min(size.w / src.w, size.h / src.h)
  if (preset.maxThicken > 0 && scale < 0.5) {
    // A stroke of (2r + 1) source pixels comes out about one pixel wide.
    const radius = Math.min(preset.maxThicken, Math.ceil((1 / scale - 1) / 2))
    const ground = inverted ? 255 - stats.background : stats.background
    gray = thicken(gray, radius, ground < 128)
  }
  const scaled = gray.w === size.w && gray.h === size.h ? gray : scaleGray(gray, size)
  const lifted = liftGamma(stretchContrast(scaled), preset.gamma)
  const out = preset.dither ? ditherFloydSteinberg(lifted, preset.levels) : posterize(lifted, preset.levels)
  return { prepared: toTiles(out), info: { detected, kind, inverted, choice } }
}

/** The most common grey value: the ground a picture (or a part of one) is drawn on. */
export function dominant(img: Gray): number {
  const hist = new Uint32Array(256)
  for (const v of img.data) hist[v]++
  let peak = 0
  for (let v = 1; v < 256; v++) if (hist[v] > hist[peak]) peak = v
  return peak
}

/**
 * A part of a picture (already grey, composited, not inverted) drawn for the glasses at `size`, with the
 * same preset the whole picture gets: the zoomed and region views. `size` must fit in MAX_TILES containers.
 * Shrinking averages; enlarging repeats pixels, which keeps text edges hard.
 */
export function drawGray(img: Gray, size: Size, kind: ImageKind, inverted: boolean): Gray {
  const preset = PRESETS[kind]
  let gray = inverted ? invertGray(img) : img
  const scale = Math.min(size.w / gray.w, size.h / gray.h)
  if (preset.maxThicken > 0 && scale < 0.5) {
    const radius = Math.min(preset.maxThicken, Math.ceil((1 / scale - 1) / 2))
    gray = thicken(gray, radius, dominant(gray) < 128)
  }
  const scaled = gray.w === size.w && gray.h === size.h ? gray : scaleGray(gray, size)
  const lifted = liftGamma(stretchContrast(scaled), preset.gamma)
  return preset.dither ? ditherFloydSteinberg(lifted, preset.levels) : posterize(lifted, preset.levels)
}

/**
 * Area-average downscale of RGBA pixels, weighted by alpha so a transparent pixel's colour does not bleed
 * into its neighbours. Only shrinks: a target larger than the source on either side keeps the source size.
 */
export function shrinkRgba(src: Rgba, to: Size): Rgba {
  const w = Math.min(src.w, Math.max(1, to.w))
  const h = Math.min(src.h, Math.max(1, to.h))
  if (w === src.w && h === src.h) return src
  const out = new Uint8ClampedArray(w * h * 4)
  const sx = src.w / w
  const sy = src.h / h
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy)
    const y1 = Math.max(y0 + 1, Math.min(src.h, Math.floor((y + 1) * sy)))
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx)
      const x1 = Math.max(x0 + 1, Math.min(src.w, Math.floor((x + 1) * sx)))
      let r = 0, g = 0, b = 0, a = 0
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.w + xx) * 4
          const alpha = src.data[i + 3]
          r += src.data[i] * alpha; g += src.data[i + 1] * alpha; b += src.data[i + 2] * alpha; a += alpha
        }
      }
      const o = (y * w + x) * 4
      const n = (y1 - y0) * (x1 - x0)
      if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a }
      out[o + 3] = a / n
    }
  }
  return { w, h, data: out }
}
