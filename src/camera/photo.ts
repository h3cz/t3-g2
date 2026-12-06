import type { AppImageAsset } from '@evenrealities/even_hub_sdk'
import type { Attachment } from '../t3/launch'

/** The longest side of a photo sent from the glasses. Enough for an agent to read a screen or a label. */
export const PHOTO_MAX_SIDE = 1600
export const PHOTO_QUALITY = 0.8
/**
 * The most a photo may weigh once compressed. T3 takes images up to 10 MiB; a phone photo at 1600 px
 * is a few hundred KB, so this only bites on pathological input, and the upload stays quick on mobile data.
 */
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024
/**
 * The most the phone will hold of a photo before shrinking it. A phone camera's JPEG is a few MB; this
 * stops a misbehaving host from handing the web view a base64 string it cannot afford to decode.
 */
export const PHOTO_MAX_INPUT_BYTES = 25 * 1024 * 1024
/**
 * The most pixels a photo may have to be decoded at all (4 bytes each once decoded, so about 200 MB).
 * Read from the file's header before decoding; a 48 MP phone sensor fits.
 */
export const PHOTO_MAX_PIXELS = 50_000_000

/** The photo is bigger than the phone will decode. */
export class PhotoTooLargeError extends Error {
  constructor() {
    super('The photo is too large to send.')
    this.name = 'PhotoTooLargeError'
  }
}

/** The camera is missing (the simulator, or an Even app too old to offer it) or refused. */
export class CameraUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('Camera unavailable on this phone. Snap & Ask needs the Even app on a phone with a camera.')
    this.name = 'CameraUnavailableError'
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause
  }
}

/** The part of the Even bridge that takes a photo. */
export interface CameraBridge { captureImageFromCamera?: () => Promise<AppImageAsset | null> }

/**
 * An empty answer faster than this did not come from a person: nobody opens the camera and backs out
 * that quickly. It is a host with no camera behind the call (the simulator answers at once with nothing).
 */
export const INSTANT_EMPTY_MS = 800

/**
 * Takes a photo with the phone's camera through the Even app. Null when the user backed out of the
 * camera without taking one. Throws CameraUnavailableError when there is no camera to ask.
 */
export async function capturePhoto(bridge: CameraBridge, now: () => number = Date.now, maxInputBytes = PHOTO_MAX_INPUT_BYTES): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  if (typeof bridge.captureImageFromCamera !== 'function') throw new CameraUnavailableError()
  const asked = now()
  let asset: AppImageAsset | null
  try {
    asset = await bridge.captureImageFromCamera()
  } catch (error) {
    throw new CameraUnavailableError(error)
  }
  if (!asset?.base64) {
    if (now() - asked < INSTANT_EMPTY_MS) throw new CameraUnavailableError()
    return null
  }
  const text = asset.base64.replace(/^data:[^,]*,/, '')
  // Bounded before decoding: base64 is 4 characters for every 3 bytes.
  if (Math.floor(text.length * 3 / 4) > maxInputBytes) throw new PhotoTooLargeError()
  const bytes = fromBase64(text)
  if (!bytes.length) return null
  return { bytes, mimeType: asset.mimeType || 'image/jpeg' }
}

function fromBase64(text: string): Uint8Array {
  try {
    const raw = atob(text.replace(/\s+/g, ''))
    const out = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
    return out
  } catch {
    return new Uint8Array()
  }
}

/** The size a picture is scaled to so its longest side is at most `max`. Never scales up. */
export function fitWithin(w: number, h: number, max = PHOTO_MAX_SIDE): { w: number; h: number } {
  const longest = Math.max(w, h)
  if (longest <= max || longest <= 0) return { w, h }
  const scale = max / longest
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) }
}

/** A decoded picture, ready to be re-encoded as JPEG at any size. Close it to free the pixels. */
export interface DecodedPhoto {
  w: number
  h: number
  jpeg(w: number, h: number, quality: number): Promise<Uint8Array>
  close(): void
}

/** Decodes a picture once, for any number of re-encodes. Browser canvas by default. */
export interface PhotoCodec {
  decode(bytes: Uint8Array, mimeType: string): Promise<DecodedPhoto>
}

/**
 * The width and height a JPEG, PNG or WebP file declares in its header, without decoding it. Null for
 * anything else or a header that does not parse.
 */
export function imageDimensions(b: Uint8Array): { w: number; h: number } | null {
  const u16be = (i: number) => (b[i] << 8) | b[i + 1]
  const u32be = (i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]
  const u24le = (i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n))
  // PNG: signature, then IHDR first.
  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 3) === 'PNG' && ascii(12, 4) === 'IHDR') return { w: u32be(16), h: u32be(20) }
  // WebP: RIFF....WEBP, then a VP8, VP8L or VP8X chunk.
  if (b.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const chunk = ascii(12, 4)
    if (chunk === 'VP8 ') return { w: (b[26] | (b[27] << 8)) & 0x3fff, h: (b[28] | (b[29] << 8)) & 0x3fff }
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      return { w: 1 + (((b[22] & 0x3f) << 8) | b[21]), h: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) }
    }
    if (chunk === 'VP8X') return { w: 1 + u24le(24), h: 1 + u24le(27) }
    return null
  }
  // JPEG: walk the segments to the first start-of-frame.
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null
      const marker = b[i + 1]
      if (marker === 0xff) { i++; continue } // fill byte
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { w: u16be(i + 7), h: u16be(i + 5) }
      if (marker === 0xd9 || marker === 0xda) return null
      i += 2 + u16be(i + 2)
    }
  }
  return null
}

/**
 * Shrinks a photo for sending: longest side PHOTO_MAX_SIDE, JPEG at PHOTO_QUALITY. If that is still
 * over `maxBytes`, it tries lower quality, then smaller sizes. Throws if nothing fits.
 * The input and its pixel count are bounded before anything is decoded, and it is decoded only once.
 */
export async function compressPhoto(
  photo: { bytes: Uint8Array; mimeType: string }, codec: PhotoCodec = canvasCodec, maxBytes = PHOTO_MAX_BYTES,
  limits: { inputBytes: number; pixels: number } = { inputBytes: PHOTO_MAX_INPUT_BYTES, pixels: PHOTO_MAX_PIXELS },
): Promise<Uint8Array> {
  if (photo.bytes.byteLength > limits.inputBytes) throw new PhotoTooLargeError()
  const declared = imageDimensions(photo.bytes)
  if (!declared || !(declared.w > 0 && declared.h > 0)) throw new Error('The photo could not be read.')
  if (declared.w * declared.h > limits.pixels) throw new PhotoTooLargeError()
  const decoded = await codec.decode(photo.bytes, photo.mimeType)
  try {
    if (!(decoded.w > 0 && decoded.h > 0)) throw new Error('The photo could not be read.')
    if (decoded.w * decoded.h > limits.pixels) throw new PhotoTooLargeError()
    const steps: Array<[number, number]> = [
      [PHOTO_MAX_SIDE, PHOTO_QUALITY], [PHOTO_MAX_SIDE, 0.6], [1280, 0.6], [1024, 0.5], [800, 0.5],
    ]
    for (const [side, quality] of steps) {
      const { w, h } = fitWithin(decoded.w, decoded.h, side)
      const out = await decoded.jpeg(w, h, quality)
      if (out.byteLength > 0 && out.byteLength <= maxBytes) return out
    }
    throw new PhotoTooLargeError()
  } finally {
    decoded.close()
  }
}

/** Captures, then compresses: what Snap & Ask attaches. */
export async function takePhoto(bridge: CameraBridge, codec: PhotoCodec = canvasCodec, now = new Date(), clock: () => number = Date.now): Promise<Attachment | null> {
  const raw = await capturePhoto(bridge, clock)
  if (!raw) return null
  const bytes = await compressPhoto(raw, codec)
  return { name: `photo-${now.toISOString().replace(/[:.]/g, '-')}.jpg`, mimeType: 'image/jpeg', bytes }
}

/** The phone's own decoder and canvas. Runs in the Even app's web view, on the phone. */
export const canvasCodec: PhotoCodec = {
  async decode(bytes, mimeType) {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mimeType }))
    return {
      w: bitmap.width,
      h: bitmap.height,
      async jpeg(w, h, quality) {
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        try {
          const ctx = canvas.getContext('2d')
          if (!ctx) throw new Error('The photo could not be resized.')
          ctx.drawImage(bitmap, 0, 0, w, h)
          const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
          if (!blob) throw new Error('The photo could not be resized.')
          return new Uint8Array(await blob.arrayBuffer())
        } finally {
          // Release the canvas's backing store now rather than whenever it is collected.
          canvas.width = 0
          canvas.height = 0
        }
      },
      close: () => bitmap.close(),
    }
  },
}
