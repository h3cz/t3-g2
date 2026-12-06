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
export async function capturePhoto(bridge: CameraBridge, now: () => number = Date.now): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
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
  const bytes = fromBase64(asset.base64.replace(/^data:[^,]*,/, ''))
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

/** Decodes a picture and re-encodes it as JPEG at a given size and quality. Browser canvas by default. */
export interface PhotoCodec {
  size(bytes: Uint8Array, mimeType: string): Promise<{ w: number; h: number }>
  jpeg(bytes: Uint8Array, mimeType: string, w: number, h: number, quality: number): Promise<Uint8Array>
}

/**
 * Shrinks a photo for sending: longest side PHOTO_MAX_SIDE, JPEG at PHOTO_QUALITY. If that is still
 * over `maxBytes`, it tries lower quality, then smaller sizes. Throws if nothing fits.
 */
export async function compressPhoto(photo: { bytes: Uint8Array; mimeType: string }, codec: PhotoCodec = canvasCodec, maxBytes = PHOTO_MAX_BYTES): Promise<Uint8Array> {
  const size = await codec.size(photo.bytes, photo.mimeType)
  if (!(size.w > 0 && size.h > 0)) throw new Error('The photo could not be read.')
  const steps: Array<[number, number]> = [
    [PHOTO_MAX_SIDE, PHOTO_QUALITY], [PHOTO_MAX_SIDE, 0.6], [1280, 0.6], [1024, 0.5], [800, 0.5],
  ]
  for (const [side, quality] of steps) {
    const { w, h } = fitWithin(size.w, size.h, side)
    const out = await codec.jpeg(photo.bytes, photo.mimeType, w, h, quality)
    if (out.byteLength > 0 && out.byteLength <= maxBytes) return out
  }
  throw new Error('The photo is too large to send.')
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
  async size(bytes, mimeType) {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mimeType }))
    try { return { w: bitmap.width, h: bitmap.height } } finally { bitmap.close() }
  },
  async jpeg(bytes, mimeType, w, h, quality) {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mimeType }))
    try {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('The photo could not be resized.')
      ctx.drawImage(bitmap, 0, 0, w, h)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (!blob) throw new Error('The photo could not be resized.')
      return new Uint8Array(await blob.arrayBuffer())
    } finally {
      bitmap.close()
    }
  },
}
