import { describe, expect, it, vi } from 'vitest'
import {
  CameraUnavailableError, capturePhoto, compressPhoto, fitWithin, imageDimensions, PHOTO_MAX_BYTES, PHOTO_MAX_PIXELS, PhotoTooLargeError,
  takePhoto, type PhotoCodec,
} from './photo'

const asset = (base64: string, mimeType = 'image/jpeg') => ({ path: '/p.jpg', name: 'p.jpg', mimeType, size: 3, base64 })

/** A PNG header declaring `w` x `h`: enough for the size check, which reads only the header. */
const png = (w: number, h: number) => {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(b.buffer).setUint32(16, w)
  new DataView(b.buffer).setUint32(20, h)
  return b
}

/** A codec that decodes to `w` x `h` and "encodes" to a byte count chosen per call; counts decodes and frees. */
const codec = (w: number, h: number, sizes: (side: { w: number; h: number }, quality: number) => number) => {
  const jpeg = vi.fn(async (ow: number, oh: number, q: number) => new Uint8Array(sizes({ w: ow, h: oh }, q)))
  const close = vi.fn()
  const decode = vi.fn(async () => ({ w, h, jpeg, close }))
  return { decode, jpeg, close } satisfies PhotoCodec & Record<string, unknown>
}

describe('fitWithin', () => {
  it('scales the longest side down to the limit, keeping the aspect ratio', () => {
    expect(fitWithin(4032, 3024)).toEqual({ w: 1600, h: 1200 })
    expect(fitWithin(3024, 4032)).toEqual({ w: 1200, h: 1600 })
  })
  it('never scales up', () => {
    expect(fitWithin(800, 600)).toEqual({ w: 800, h: 600 })
  })
})

describe('capturePhoto', () => {
  it('reads the base64 photo the Even app returns', async () => {
    const photo = await capturePhoto({ captureImageFromCamera: async () => asset('AAEC') })
    expect(photo).toEqual({ bytes: new Uint8Array([0, 1, 2]), mimeType: 'image/jpeg' })
  })
  it('accepts a data: URL too', async () => {
    const photo = await capturePhoto({ captureImageFromCamera: async () => asset('data:image/png;base64,AAEC', 'image/png') })
    expect(photo?.bytes).toEqual(new Uint8Array([0, 1, 2]))
  })
  /** A clock that has moved on by `ms` each time the camera call returns. */
  const after = (ms: number) => { let t = 0; return () => (t += ms) }
  it('is null when the user backs out of the camera', async () => {
    expect(await capturePhoto({ captureImageFromCamera: async () => null }, after(5000))).toBeNull()
    expect(await capturePhoto({ captureImageFromCamera: async () => asset('') }, after(5000))).toBeNull()
  })
  it('an empty answer with no time for a person to act means there is no camera', async () => {
    await expect(capturePhoto({ captureImageFromCamera: async () => null }, after(10))).rejects.toBeInstanceOf(CameraUnavailableError)
  })
  it('without a camera (simulator, old Even app) it says so', async () => {
    await expect(capturePhoto({})).rejects.toBeInstanceOf(CameraUnavailableError)
    await expect(capturePhoto({ captureImageFromCamera: async () => { throw new Error('not implemented') } })).rejects.toBeInstanceOf(CameraUnavailableError)
  })
})

describe('compressPhoto', () => {
  it('re-encodes at 1600 px and quality 0.8 when that fits', async () => {
    const c = codec(4032, 3024, () => 400_000)
    const out = await compressPhoto({ bytes: png(4032, 3024), mimeType: 'image/png' }, c)
    expect(out.byteLength).toBe(400_000)
    expect(c.jpeg).toHaveBeenCalledTimes(1)
    expect(c.jpeg.mock.calls[0]).toEqual([1600, 1200, 0.8])
  })
  it('steps quality, then size, down until it is under the cap', async () => {
    const c = codec(4032, 3024, ({ w }) => (w > 1280 ? PHOTO_MAX_BYTES + 1 : 900_000))
    const out = await compressPhoto({ bytes: png(4032, 3024), mimeType: 'image/png' }, c)
    expect(out.byteLength).toBe(900_000)
    expect(c.jpeg.mock.calls.map(call => [call[0], call[2]])).toEqual([[1600, 0.8], [1600, 0.6], [1280, 0.6]])
  })
  it('gives up rather than send something huge', async () => {
    await expect(compressPhoto({ bytes: png(4000, 3000), mimeType: 'image/png' }, codec(4000, 3000, () => PHOTO_MAX_BYTES + 1))).rejects.toThrow('too large')
  })
  it('refuses a picture it cannot read', async () => {
    await expect(compressPhoto({ bytes: new Uint8Array(5), mimeType: 'image/jpeg' }, codec(10, 10, () => 1))).rejects.toThrow('could not be read')
    await expect(compressPhoto({ bytes: png(10, 10), mimeType: 'image/png' }, codec(0, 0, () => 1))).rejects.toThrow('could not be read')
  })
})

describe('decoding is bounded and done once', () => {
  it('decodes once for every re-encode attempt, and frees the decoded picture', async () => {
    const c = codec(4032, 3024, ({ w }) => (w > 1024 ? PHOTO_MAX_BYTES + 1 : 500_000))
    await compressPhoto({ bytes: png(4032, 3024), mimeType: 'image/png' }, c)
    expect(c.jpeg.mock.calls.length).toBeGreaterThan(1)
    expect(c.decode).toHaveBeenCalledTimes(1)
    expect(c.close).toHaveBeenCalledTimes(1)
  })
  it('frees the decoded picture when nothing fits too', async () => {
    const c = codec(4000, 3000, () => PHOTO_MAX_BYTES + 1)
    await expect(compressPhoto({ bytes: png(4000, 3000), mimeType: 'image/png' }, c)).rejects.toThrow()
    expect(c.close).toHaveBeenCalledTimes(1)
  })
  it('refuses a picture whose header declares too many pixels, without decoding it', async () => {
    const c = codec(30_000, 30_000, () => 1)
    await expect(compressPhoto({ bytes: png(30_000, 30_000), mimeType: 'image/png' }, c)).rejects.toBeInstanceOf(PhotoTooLargeError)
    expect(c.decode).not.toHaveBeenCalled()
    expect(30_000 * 30_000).toBeGreaterThan(PHOTO_MAX_PIXELS)
  })
  it('refuses input bytes over the limit, without decoding them', async () => {
    const c = codec(10, 10, () => 1)
    await expect(compressPhoto({ bytes: png(10, 10), mimeType: 'image/png' }, c, PHOTO_MAX_BYTES, { inputBytes: 16, pixels: PHOTO_MAX_PIXELS })).rejects.toBeInstanceOf(PhotoTooLargeError)
    expect(c.decode).not.toHaveBeenCalled()
  })
  it('refuses an oversized base64 photo from the camera before decoding it', async () => {
    const big = 'A'.repeat(4 * 1000) // 3000 bytes once decoded
    const atob = vi.spyOn(globalThis, 'atob')
    await expect(capturePhoto({ captureImageFromCamera: async () => asset(big) }, () => 0, 2999)).rejects.toBeInstanceOf(PhotoTooLargeError)
    expect(atob).not.toHaveBeenCalled()
    atob.mockRestore()
  })
})

describe('imageDimensions reads the header only', () => {
  it('PNG', () => expect(imageDimensions(png(4032, 3024))).toEqual({ w: 4032, h: 3024 }))
  it('JPEG, past an APP1 segment to the start of frame', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0b, 0xd0, 0x0f, 0xc0, 0x03, 0, 0, 0, 0, 0, 0])
    expect(imageDimensions(jpeg)).toEqual({ w: 4032, h: 3024 })
  })
  it('WebP (lossy, lossless and extended)', () => {
    const webp = (chunk: string, body: number[]) => new Uint8Array([...'RIFF'].map(c => c.charCodeAt(0)).concat([0, 0, 0, 0], [...`WEBP${chunk}`].map(c => c.charCodeAt(0)), [0, 0, 0, 0], body, Array(16).fill(0)))
    expect(imageDimensions(webp('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0xc0, 0x0f, 0xd0, 0x0b]))).toEqual({ w: 4032, h: 3024 })
    // VP8L: signature 0x2f, then 14-bit width-1 and height-1.
    const w = 4031, h = 3023
    const bits = w | (h << 14)
    expect(imageDimensions(webp('VP8L', [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff]))).toEqual({ w: 4032, h: 3024 })
    expect(imageDimensions(webp('VP8X', [0, 0, 0, 0, 0xbf, 0x0f, 0x00, 0xcf, 0x0b, 0x00]))).toEqual({ w: 4032, h: 3024 })
  })
  it('null for anything else', () => {
    expect(imageDimensions(new Uint8Array([0, 1, 2, 3]))).toBeNull()
    expect(imageDimensions(new Uint8Array())).toBeNull()
  })
})

describe('takePhoto', () => {
  it('returns a JPEG attachment named for the time it was taken', async () => {
    const header = btoa(String.fromCharCode(...png(10, 10)))
    const photo = await takePhoto({ captureImageFromCamera: async () => asset(header, 'image/png') }, codec(10, 10, () => 3), new Date('2026-12-05T10:00:00.000Z'))
    expect(photo).toEqual({ name: 'photo-2026-12-05T10-00-00-000Z.jpg', mimeType: 'image/jpeg', bytes: new Uint8Array(3) })
  })
  it('is null when no photo was taken', async () => {
    let t = 0
    expect(await takePhoto({ captureImageFromCamera: async () => null }, codec(10, 10, () => 3), new Date(), () => (t += 5000))).toBeNull()
  })
})
