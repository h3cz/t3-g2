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

/** Luminance of RGBA pixels, composited over black (the glasses' background: black is "off"). */
export function toGray(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Gray {
  const data = new Uint8Array(w * h)
  for (let i = 0, p = 0; p < data.length; i += 4, p++) {
    const alpha = rgba[i + 3] / 255
    data[p] = Math.round((0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * alpha)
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

/** Floyd–Steinberg error diffusion to `levels` greys. Returns a new image; the input is untouched. */
export function ditherFloydSteinberg(img: Gray, levels = GREY_LEVELS): Gray {
  const { w, h } = img
  const work = Float32Array.from(img.data)
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const old = work[i]
      const q = quantize(old, levels)
      out[i] = q
      const err = old - q
      if (x + 1 < w) work[i + 1] += (err * 7) / 16
      if (y + 1 < h) {
        if (x > 0) work[i + w - 1] += (err * 3) / 16
        work[i + w] += (err * 5) / 16
        if (x + 1 < w) work[i + w + 1] += err / 16
      }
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

/**
 * Grey pixels to what the glasses get: fitted into `box`, contrast stretched, dithered, tiled, encoded.
 * `box` must fit in MAX_TILES containers.
 */
export function prepareForGlasses(src: Gray, box: Size): Prepared {
  const size = fitWithin(src, box)
  const scaled = src.w === size.w && src.h === size.h ? src : scaleGray(src, size)
  const dithered = ditherFloydSteinberg(stretchContrast(scaled))
  const tiles = tileGrid(size).map(t => ({ ...t, png: encodePng(crop(dithered, t)) }))
  return { ...size, tiles }
}
