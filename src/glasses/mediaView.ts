import type { FetchedMedia } from '../t3/assets'
import { htmlOutline, type Media } from './media'
import { fitWithin, prepareForGlasses, toGray, type Gray, type Prepared, type Size } from './raster'
import { safeSvg } from './svgImage'

/** What the full-screen view shows for one piece of media. */
export type Shown =
  | { kind: 'image'; prepared: Prepared }
  | { kind: 'text'; lines: string[] }
  | { kind: 'error'; message: string }

/** Formats the WebView can decode into pixels. Anything else is not tried. */
const RASTER = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'])
/** Decoding larger pictures risks the WebView's memory; they are refused before decoding. */
const MAX_PIXELS = 40_000_000

export const OPEN_ON_PHONE = 'HTML embed — open on phone'

/** Sniffs the format from the bytes: servers do not always say, and a name can lie. */
export function sniffMime(bytes: Uint8Array, declared: string): string {
  const b = bytes
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp'
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().toLowerCase()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) return 'text/html'
  return declared.toLowerCase()
}

/** Width and height from a PNG/GIF/JPEG header, to refuse huge pictures before decoding them. */
export function headerSize(bytes: Uint8Array): Size | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50) return { w: view.getUint32(16), h: view.getUint32(20) }
  if (bytes.length > 10 && bytes[0] === 0x47 && bytes[1] === 0x49) return { w: view.getUint16(6, true), h: view.getUint16(8, true) }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let i = 2; i + 9 < bytes.length;) {
      if (bytes[i] !== 0xff) { i++; continue }
      const marker = bytes[i + 1]
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { w: view.getUint16(i + 7), h: view.getUint16(i + 5) }
      i += 2 + view.getUint16(i + 2)
    }
  }
  return null
}

/**
 * Decodes a picture into grey pixels about the size it will be shown (the canvas does the big
 * downscale, which is fast and smooth). Browser only. An SVG is drawn through an image element, which
 * neither runs script nor loads anything, and only after the same check page charts pass.
 */
export async function decodeToGray(bytes: Uint8Array, mime: string, box: Size): Promise<Gray> {
  if (typeof document === 'undefined') throw new Error('Pictures need the phone app.')
  const svg = mime === 'image/svg+xml'
  if (svg && !safeSvg(new TextDecoder().decode(bytes))) throw new Error('This SVG is not shown on the glasses.')
  if (!svg && !RASTER.has(mime)) throw new Error(`Can't show ${mime || 'this file'} on the glasses.`)
  const size = headerSize(bytes)
  if (size && size.w * size.h > MAX_PIXELS) throw new Error('Picture too large to show on the glasses.')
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
