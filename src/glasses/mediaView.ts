import type { FetchedMedia } from '../t3/assets'
import { htmlOutline, type Media } from './media'
import { fitWithin, prepareForGlasses, toGray, type Gray, type Prepared, type Size } from './raster'
import { safeSvg } from './svgImage'

/** What the full-screen view shows for one piece of media. */
export type Shown =
  | { kind: 'image'; prepared: Prepared }
  | { kind: 'text'; lines: string[] }
  | { kind: 'error'; message: string }

/** Formats the WebView can decode into pixels, each with a header this file can read the size from. */
const RASTER = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'])
/** Decoding larger pictures risks the WebView's memory; they are refused before decoding. */
export const MAX_PIXELS = 40_000_000
/** HTML is outlined with regular expressions; past this it is not read on the glasses at all. */
export const MAX_HTML_BYTES = 512 * 1024
/** An SVG is parsed as text before it is drawn; a bigger one is not tried. */
export const MAX_SVG_BYTES = 1024 * 1024

export const OPEN_ON_PHONE = 'HTML embed — open on phone'

const ascii = (b: Uint8Array, at: number, text: string) => [...text].every((c, i) => b[at + i] === c.charCodeAt(0))

/** Sniffs the format from the bytes: servers do not always say, and a name can lie. */
export function sniffMime(bytes: Uint8Array, declared: string): string {
  const b = bytes
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'image/webp'
  if (ascii(b, 4, 'ftyp') && (ascii(b, 8, 'avif') || ascii(b, 8, 'avis'))) return 'image/avif'
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().toLowerCase()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) return 'text/html'
  const mime = declared.toLowerCase()
  return mime === 'image/jpg' ? 'image/jpeg' : mime
}

function jpegSize(b: Uint8Array, view: DataView): Size | null {
  for (let i = 2; i + 3 < b.length;) {
    if (b[i] !== 0xff) return null
    const marker = b[i + 1]
    if (marker === 0xff) { i++; continue } // fill byte
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue } // no length
    if (marker === 0xd9 || marker === 0xda) return null // end of image, or scan data before any frame
    const length = view.getUint16(i + 2)
    if (length < 2) return null
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return i + 8 < b.length ? { w: view.getUint16(i + 7), h: view.getUint16(i + 5) } : null
    }
    i += 2 + length
  }
  return null
}

function webpSize(b: Uint8Array, view: DataView): Size | null {
  if (ascii(b, 12, 'VP8 ') && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
    return { w: view.getUint16(26, true) & 0x3fff, h: view.getUint16(28, true) & 0x3fff }
  }
  if (ascii(b, 12, 'VP8L') && b.length >= 25 && b[20] === 0x2f) {
    const bits = view.getUint32(21, true)
    return { w: (bits & 0x3fff) + 1, h: ((bits >>> 14) & 0x3fff) + 1 }
  }
  if (ascii(b, 12, 'VP8X') && b.length >= 30) {
    const u24 = (at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)
    return { w: u24(24) + 1, h: u24(27) + 1 }
  }
  return null
}

/** AVIF keeps sizes in `ispe` boxes; a grid picture has one per tile and one for the whole, so take the largest. */
function avifSize(b: Uint8Array, view: DataView): Size | null {
  let best: Size | null = null
  const end = Math.min(b.length, 256 * 1024) - 16
  for (let i = 4; i <= end; i++) {
    if (b[i] !== 0x69 || !ascii(b, i, 'ispe')) continue
    const size = { w: view.getUint32(i + 8), h: view.getUint32(i + 12) }
    if (!best || size.w * size.h > best.w * best.h) best = size
  }
  return best
}

function bmpSize(b: Uint8Array, view: DataView): Size | null {
  if (b.length < 26) return null
  const header = view.getUint32(14, true)
  if (header === 12) return { w: view.getUint16(18, true), h: view.getUint16(20, true) }
  if (header < 40) return null
  return { w: Math.abs(view.getInt32(18, true)), h: Math.abs(view.getInt32(22, true)) }
}

/**
 * Width and height from the header of every raster format the glasses show, to refuse huge pictures
 * before decoding them. Null when the header cannot be read: such a file is not decoded at all.
 */
export function headerSize(bytes: Uint8Array, mime = sniffMime(bytes, '')): Size | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let size: Size | null = null
  if (mime === 'image/png') size = bytes.length >= 24 && ascii(bytes, 12, 'IHDR') ? { w: view.getUint32(16), h: view.getUint32(20) } : null
  else if (mime === 'image/gif') size = bytes.length >= 10 ? { w: view.getUint16(6, true), h: view.getUint16(8, true) } : null
  else if (mime === 'image/jpeg') size = jpegSize(bytes, view)
  else if (mime === 'image/webp') size = webpSize(bytes, view)
  else if (mime === 'image/avif') size = avifSize(bytes, view)
  else if (mime === 'image/bmp') size = bmpSize(bytes, view)
  return size && size.w > 0 && size.h > 0 ? size : null
}

/**
 * Checks a file before anything decodes it: a raster picture must be a known format whose header gives
 * a size within MAX_PIXELS; an SVG and HTML must be within their text budgets. Throws the reason.
 */
export function checkBeforeDecoding(bytes: Uint8Array, mime: string): void {
  if (mime === 'text/html') {
    if (bytes.length > MAX_HTML_BYTES) throw new Error('This page is too long to read on the glasses.')
    return
  }
  if (mime === 'image/svg+xml') {
    if (bytes.length > MAX_SVG_BYTES) throw new Error('This SVG is too large to show on the glasses.')
    return
  }
  if (!RASTER.has(mime)) throw new Error(`Can't show ${mime || 'this file'} on the glasses.`)
  const size = headerSize(bytes, mime)
  if (!size) throw new Error('The picture could not be read.')
  if (size.w * size.h > MAX_PIXELS) throw new Error('Picture too large to show on the glasses.')
}

/**
 * Decodes a picture into grey pixels about the size it will be shown (the canvas does the big
 * downscale, which is fast and smooth). Browser only. An SVG is drawn through an image element, which
 * neither runs script nor loads anything, and only after the same check page charts pass.
 */
export async function decodeToGray(bytes: Uint8Array, mime: string, box: Size): Promise<Gray> {
  if (typeof document === 'undefined') throw new Error('Pictures need the phone app.')
  checkBeforeDecoding(bytes, mime)
  if (mime === 'image/svg+xml' && !safeSvg(new TextDecoder().decode(bytes))) throw new Error('This SVG is not shown on the glasses.')
  const blob = new Blob([bytes as BlobPart], { type: mime })
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.decoding = 'async'
    const ok = await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), 10_000)
      image.onload = () => { clearTimeout(timer); resolve(true) }
      image.onerror = () => { clearTimeout(timer); resolve(false) }
      image.src = url
    })
    if (!ok || !image.naturalWidth || !image.naturalHeight) throw new Error('The picture could not be read.')
    const fit = fitWithin({ w: image.naturalWidth, h: image.naturalHeight }, box)
    const canvas = document.createElement('canvas')
    canvas.width = fit.w
    canvas.height = fit.h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('The picture could not be drawn.')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, fit.w, fit.h)
    return toGray(ctx.getImageData(0, 0, fit.w, fit.h).data, fit.w, fit.h)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Turns fetched bytes into what the glasses show. Never throws: failures become a message. */
export async function present(fetched: FetchedMedia, box: Size, decode = decodeToGray): Promise<Shown> {
  try {
    const mime = sniffMime(fetched.bytes, fetched.mimeType)
    checkBeforeDecoding(fetched.bytes, mime)
    if (mime === 'text/html') {
      const lines = htmlOutline(new TextDecoder().decode(fetched.bytes))
      return lines.length ? { kind: 'text', lines } : { kind: 'error', message: OPEN_ON_PHONE }
    }
    return { kind: 'image', prepared: prepareForGlasses(await decode(fetched.bytes, mime, box), box) }
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : 'Could not show this.' }
  }
}

/**
 * Loads one piece of media at a time for the full-screen view, keeping only the last result.
 *
 * - One download at a time: swiping through several pictures does not start several downloads. While
 *   one is loading, only the newest request is remembered; the ones swiped past are never fetched.
 * - The last picture stays cached, so going back to the thread and reopening it is instant and costs
 *   no bandwidth.
 */
export class MediaLoader {
  private last: { key: string; shown: Shown } | null = null
  private busy = false
  private next: { media: Media; done: (shown: Shown) => void } | null = null

  constructor(
    private readonly fetch: (media: Media) => Promise<FetchedMedia>,
    private readonly box: Size,
    private readonly decode = decodeToGray,
  ) {}

  /** The cached result for this media, if it is the last one loaded. */
  cached(media: Media): Shown | null {
    return this.last?.key === media.key ? this.last.shown : null
  }

  /** Asks for `media`; `done` is called once with what to show, unless a newer request replaces it first. */
  request(media: Media, done: (shown: Shown) => void) {
    const hit = this.cached(media)
    if (hit) return done(hit)
    this.next = { media, done }
    if (!this.busy) void this.drain()
  }

  /** Forgets a request that has not started (the view was closed). */
  cancel() { this.next = null }

  private async drain() {
    this.busy = true
    try {
      while (this.next) {
        const { media, done } = this.next
        this.next = null
        let shown: Shown
        if (media.kind === 'external') shown = { kind: 'error', message: 'This picture is on another site. Open it on your phone.' }
        else {
          try { shown = await present(await this.fetch(media), this.box, this.decode) } catch (error) {
            shown = { kind: 'error', message: error instanceof Error ? error.message : 'Could not load it.' }
          }
          if (media.kind === 'html' && shown.kind === 'error' && shown.message !== OPEN_ON_PHONE) shown = { kind: 'error', message: `${OPEN_ON_PHONE}\n\n${shown.message}` }
        }
        // Errors are not cached, so a retry after a network blip works.
        if (shown.kind !== 'error') this.last = { key: media.key, shown }
        // A newer request supersedes this one: its result is cached but not shown.
        if (!this.next) done(shown)
      }
    } finally {
      this.busy = false
    }
  }
}
