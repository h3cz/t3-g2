import { describe, expect, it, vi } from 'vitest'
import { CameraUnavailableError, capturePhoto, compressPhoto, fitWithin, PHOTO_MAX_BYTES, takePhoto, type PhotoCodec } from './photo'

const asset = (base64: string, mimeType = 'image/jpeg') => ({ path: '/p.jpg', name: 'p.jpg', mimeType, size: 3, base64 })

/** A codec that reports a size and "encodes" to a byte count chosen per call. */
const codec = (w: number, h: number, sizes: (side: { w: number; h: number }, quality: number) => number): PhotoCodec & { jpeg: ReturnType<typeof vi.fn> } => ({
  size: async () => ({ w, h }),
  jpeg: vi.fn(async (_b: Uint8Array, _m: string, ow: number, oh: number, q: number) => new Uint8Array(sizes({ w: ow, h: oh }, q))),
})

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
    const out = await compressPhoto({ bytes: new Uint8Array(5), mimeType: 'image/jpeg' }, c)
    expect(out.byteLength).toBe(400_000)
    expect(c.jpeg).toHaveBeenCalledTimes(1)
    expect(c.jpeg.mock.calls[0].slice(2)).toEqual([1600, 1200, 0.8])
  })
  it('steps quality, then size, down until it is under the cap', async () => {
    const c = codec(4032, 3024, ({ w }) => (w > 1280 ? PHOTO_MAX_BYTES + 1 : 900_000))
    const out = await compressPhoto({ bytes: new Uint8Array(5), mimeType: 'image/jpeg' }, c)
    expect(out.byteLength).toBe(900_000)
    expect(c.jpeg.mock.calls.map(call => [call[2], call[4]])).toEqual([[1600, 0.8], [1600, 0.6], [1280, 0.6]])
  })
  it('gives up rather than send something huge', async () => {
    await expect(compressPhoto({ bytes: new Uint8Array(5), mimeType: 'image/jpeg' }, codec(4000, 3000, () => PHOTO_MAX_BYTES + 1))).rejects.toThrow('too large')
  })
  it('refuses a picture it cannot read', async () => {
    await expect(compressPhoto({ bytes: new Uint8Array(5), mimeType: 'image/jpeg' }, codec(0, 0, () => 1))).rejects.toThrow('could not be read')
  })
})

describe('takePhoto', () => {
  it('returns a JPEG attachment named for the time it was taken', async () => {
    const photo = await takePhoto({ captureImageFromCamera: async () => asset('AAEC', 'image/heic') }, codec(10, 10, () => 3), new Date('2026-12-05T10:00:00.000Z'))
    expect(photo).toEqual({ name: 'photo-2026-12-05T10-00-00-000Z.jpg', mimeType: 'image/jpeg', bytes: new Uint8Array(3) })
  })
  it('is null when no photo was taken', async () => {
    let t = 0
    expect(await takePhoto({ captureImageFromCamera: async () => null }, codec(10, 10, () => 3), new Date(), () => (t += 5000))).toBeNull()
  })
})
