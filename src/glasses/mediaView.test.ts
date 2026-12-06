import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodePng, type Rgba } from './raster'
import type { Media } from './media'
import {
  decodeSize, detailSize, headerSize, keepPixels, MAX_DETAIL_PIXELS, MAX_HTML_BYTES, MediaLoader, MEDIA_DEADLINE_MS, OPEN_ON_PHONE, present, rerender, SETTLE_MS, sniffMime, TOO_SLOW,
} from './mediaView'
import { transparentLines } from './testImages'
import { ZOOM_MAX_PIXELS, zoomCap } from './zoom'

const BOX = { w: 576, h: 257 }
const decode = vi.fn(async (_bytes: Uint8Array, _mime: string, box: { w: number; h: number }): Promise<Rgba> =>
  ({ w: box.w, h: 100, data: new Uint8Array(box.w * 100 * 4).fill(128).map((v, i) => (i % 4 === 3 ? 255 : v)) }))
const image = (key: string): Media => ({ key, kind: 'image', name: key, source: { type: 'attachment', id: key, mimeType: 'image/png', name: key } })

/** Builds a byte array from numbers and ASCII strings. */
const bytesOf = (...parts: Array<number | string | number[]>) => Uint8Array.from(parts.flatMap(p => typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : typeof p === 'number' ? [p] : p))
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff]
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff]
const le32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff]
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff]
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
const fixtures = {
  jpeg: (w: number, h: number) => bytesOf(0xff, 0xd8, 0xff, 0xe0, be16(16), 'JFIF', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, be16(17), 8, be16(h), be16(w), 3, Array(12).fill(0)),
  webpLossy: (w: number, h: number) => bytesOf('RIFF', le32(30), 'WEBP', 'VP8 ', le32(10), 0, 0, 0, 0x9d, 0x01, 0x2a, le16(w), le16(h)),
  webpLossless: (w: number, h: number) => bytesOf('RIFF', le32(30), 'WEBP', 'VP8L', le32(5), 0x2f, le32((w - 1) | ((h - 1) << 14))),
  webpExtended: (w: number, h: number) => bytesOf('RIFF', le32(30), 'WEBP', 'VP8X', le32(10), 0, 0, 0, 0, le24(w - 1), le24(h - 1)),
  bmp: (w: number, h: number) => bytesOf('BM', Array(12).fill(0), le32(40), le32(w), le32(-h), Array(8).fill(0)),
  avif: (w: number, h: number) => bytesOf(be32(20), 'ftyp', 'avif', 0, 0, 0, 0, 'mif1', be32(20), 'ispe', 0, 0, 0, 0, be32(w), be32(h)),
}
const png = () => ({ bytes: encodePng({ w: 4, h: 4, data: new Uint8Array(16) }), mimeType: 'image/png' })

describe('reading what was downloaded', () => {
  it('trusts the bytes over the declared type', () => {
    expect(sniffMime(encodePng({ w: 1, h: 1, data: new Uint8Array(1) }), 'application/octet-stream')).toBe('image/png')
    expect(sniffMime(Uint8Array.from([0xff, 0xd8, 0xff]), '')).toBe('image/jpeg')
    expect(sniffMime(new TextEncoder().encode('  <svg viewBox="0 0 1 1"></svg>'), 'text/plain')).toBe('image/svg+xml')
    expect(sniffMime(new TextEncoder().encode('<!DOCTYPE html><p>x'), 'image/png')).toBe('text/html')
  })
  it('reads a PNG\'s size from its header, to refuse huge ones before decoding', () => {
    expect(headerSize(encodePng({ w: 7, h: 3, data: new Uint8Array(21) }))).toEqual({ w: 7, h: 3 })
    expect(headerSize(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x20, 0x00, 0, 0]))).toEqual({ w: 16, h: 32 })
  })
  it('reads the size from every supported format\'s header', () => {
    expect(headerSize(fixtures.jpeg(640, 480))).toEqual({ w: 640, h: 480 })
    expect(headerSize(fixtures.webpLossy(300, 200))).toEqual({ w: 300, h: 200 })
    expect(headerSize(fixtures.webpLossless(300, 200))).toEqual({ w: 300, h: 200 })
    expect(headerSize(fixtures.webpExtended(9000, 7000))).toEqual({ w: 9000, h: 7000 })
    expect(headerSize(fixtures.bmp(64, 32))).toEqual({ w: 64, h: 32 })
    expect(headerSize(fixtures.avif(1024, 768))).toEqual({ w: 1024, h: 768 })
    expect(sniffMime(fixtures.avif(1, 1), '')).toBe('image/avif')
  })

  it('refuses before decoding: a huge picture in any format, an unreadable header, an unknown format', async () => {
    const decodeSpy = vi.fn(decode)
    for (const bytes of [fixtures.webpExtended(10_000, 10_000), fixtures.avif(20_000, 20_000), fixtures.bmp(50_000, 1_000), fixtures.jpeg(65_000, 65_000)]) {
      expect(await present({ bytes, mimeType: '' }, BOX, decodeSpy)).toEqual({ kind: 'error', message: 'Picture too large to show on the glasses.' })
    }
    // Says it is an AVIF but has no size box; says it is a TIFF.
    expect(await present({ bytes: new Uint8Array(64), mimeType: 'image/avif' }, BOX, decodeSpy)).toEqual({ kind: 'error', message: 'The picture could not be read.' })
    expect(await present({ bytes: new Uint8Array(64), mimeType: 'image/tiff' }, BOX, decodeSpy)).toMatchObject({ kind: 'error' })
    expect(decodeSpy).not.toHaveBeenCalled()
  })

  it('does not read an HTML page past its text budget', async () => {
    const big = new TextEncoder().encode(`<html><p>${'x'.repeat(MAX_HTML_BYTES)}</p></html>`)
    expect(await present({ bytes: big, mimeType: 'text/html' }, BOX, decode)).toMatchObject({ kind: 'error', message: expect.stringContaining('too long') })
  })

  it('a picture becomes dithered tiles; HTML becomes an outline, or the open-on-phone note', async () => {
    const shown = await present(png(), BOX, decode)
    expect(shown.kind).toBe('image')
    const html = await present({ bytes: new TextEncoder().encode('<h1>Hi</h1>'), mimeType: 'text/html' }, BOX, decode)
    expect(html).toEqual({ kind: 'text', lines: ['# Hi'] })
    expect(await present({ bytes: new TextEncoder().encode('<html><canvas></canvas></html>'), mimeType: 'text/html' }, BOX, decode)).toEqual({ kind: 'error', message: OPEN_ON_PHONE })
  })
  it('a picture is drawn for what it is, and redrawn another way from its kept pixels without decoding again', async () => {
    const lines = transparentLines()
    const decodeLines = vi.fn(async () => lines)
    const shown = await present(png(), BOX, decodeLines)
    if (shown.kind !== 'image') throw new Error('expected a picture')
    expect(shown.info).toMatchObject({ detected: 'diagram', kind: 'diagram', inverted: true })
    expect(shown.source).toBe(lines)
    const asPhoto = rerender(shown, BOX, { kind: 'photo', invert: false })
    expect(asPhoto.info).toMatchObject({ detected: 'diagram', kind: 'photo' })
    expect(asPhoto.source).toBe(lines)
    expect(asPhoto.prepared.tiles[0].png).not.toEqual(shown.prepared.tiles[0].png)
    expect(rerender(shown, BOX, shown.info.choice)).toBe(shown) // the same choice is no work
    expect(decodeLines).toHaveBeenCalledTimes(1)
  })
  it('decodes a big picture at up to 3x its fitted size (for thickening), within a pixel budget; a small one at its fitted size', () => {
    expect(detailSize({ w: 3000, h: 2000 }, BOX)).toEqual({ w: 1158, h: 771 })
    expect(detailSize({ w: 32, h: 32 }, BOX)).toEqual({ w: 64, h: 64 })
    expect(detailSize({ w: 600, h: 300 }, BOX)).toEqual({ w: 600, h: 300 })
    const huge = detailSize({ w: 40_000, h: 1000 }, BOX)
    expect(huge.w * huge.h).toBeLessThanOrEqual(MAX_DETAIL_PIXELS * 1.01)
  })
  it('decodes at the size of the zoom copy when that is bigger than the drawing needs', () => {
    expect(decodeSize({ w: 2000, h: 1000 }, BOX)).toEqual({ w: 2000, h: 1000 })
    expect(decodeSize({ w: 8000, h: 2000 }, BOX)).toEqual(zoomCap({ w: 8000, h: 2000 }))
    expect(decodeSize({ w: 32, h: 32 }, BOX)).toEqual({ w: 64, h: 64 }) // small: the fitted size, as before
  })
  it('keeps a drawing copy at the detail size and a grey zoom copy at full size; zooming needs no decode', async () => {
    const decoded: Rgba = { w: 2000, h: 1000, data: new Uint8Array(2000 * 1000 * 4).fill(200).map((v, i) => (i % 4 === 3 ? 255 : v)) }
    const { source, zoom } = keepPixels(decoded, BOX)
    expect({ w: source.w, h: source.h }).toEqual(detailSize({ w: 2000, h: 1000 }, BOX))
    expect({ w: zoom.w, h: zoom.h }).toEqual({ w: 2000, h: 1000 })
    expect(zoom.data.length).toBe(2000 * 1000) // one byte a pixel
    expect(zoom.data[0]).toBe(200)
    // A decoder that ignored the caps still leaves a capped zoom copy.
    const huge = keepPixels({ w: 3000, h: 2000, data: new Uint8Array(3000 * 2000 * 4).fill(255) }, BOX).zoom
    expect(huge.w * huge.h).toBeLessThanOrEqual(ZOOM_MAX_PIXELS)
    const shown = await present(png(), BOX, async () => decoded)
    if (shown.kind !== 'image') throw new Error('expected a picture')
    expect({ w: shown.zoom.w, h: shown.zoom.h }).toEqual({ w: 2000, h: 1000 })
    expect(rerender(shown, BOX, { kind: 'photo', invert: true }).zoom).toBe(shown.zoom)
  })
  it('the zoom copy of a transparent picture puts it on the same sheet as its drawing', () => {
    const lines = transparentLines()
    const { zoom } = keepPixels(lines, BOX)
    const clear = Array.from({ length: lines.w * lines.h }, (_, i) => i).find(i => lines.data[i * 4 + 3] === 0)!
    expect(zoom.data[clear]).toBe(255) // dark ink on a transparent sheet: the sheet is white
  })
  it('a decode failure is a message, not a crash', async () => {
    const shown = await present(png(), BOX, async () => { throw new Error('The picture could not be read.') })
    expect(shown).toEqual({ kind: 'error', message: 'The picture could not be read.' })
  })
})

describe('MediaLoader', () => {
  it('downloads one at a time and skips the ones requested in between', async () => {
    const releases: Array<() => void> = []
    const fetch = vi.fn((_m: Media) => new Promise<ReturnType<typeof png>>(resolve => releases.push(() => resolve(png()))))
    const loader = new MediaLoader(fetch, BOX, decode)
    const done = vi.fn()
    loader.request(image('a'), shown => done('a', shown.kind))
    loader.request(image('b'), shown => done('b', shown.kind))
    loader.request(image('c'), shown => done('c', shown.kind))
    expect(fetch).toHaveBeenCalledTimes(1)
    releases[0]()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(fetch.mock.calls[1][0].key).toBe('c')
    releases[1]()
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith('c', 'image'))
    // "a" was superseded before it finished, "b" never started.
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('keeps the last picture: asking again costs nothing', async () => {
    const fetch = vi.fn(async () => png())
    const loader = new MediaLoader(fetch, BOX, decode)
    await new Promise(resolve => loader.request(image('a'), resolve))
    expect(loader.cached(image('a'))?.kind).toBe('image')
    await new Promise(resolve => loader.request(image('a'), resolve))
    expect(fetch).toHaveBeenCalledTimes(1)
    // Only the last one is kept.
    await new Promise(resolve => loader.request(image('b'), resolve))
    expect(loader.cached(image('a'))).toBeNull()
  })

  it('does not cache failures, so trying again downloads again', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(png())
    const loader = new MediaLoader(fetch, BOX, decode)
    expect(await new Promise(resolve => loader.request(image('a'), resolve))).toEqual({ kind: 'error', message: 'offline' })
    expect(await new Promise(resolve => loader.request(image('a'), s => resolve(s.kind)))).toBe('image')
  })

  it('never fetches a picture on another site', async () => {
    const fetch = vi.fn(async () => png())
    const loader = new MediaLoader(fetch, BOX, decode)
    const shown = await new Promise(resolve => loader.request({ key: 'x', kind: 'external', name: 'x', source: { type: 'external' } }, resolve))
    expect(shown).toMatchObject({ kind: 'error' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('an HTML file that fails to load still says to open it on the phone', async () => {
    const loader = new MediaLoader(async () => { throw new Error('T3 server returned 500.') }, BOX, decode)
    const shown = await new Promise<{ kind: string; message?: string }>(resolve => loader.request({ ...image('h'), kind: 'html' }, resolve))
    expect(shown.message).toContain(OPEN_ON_PHONE)
  })
})

describe('MediaLoader aborts', () => {
  afterEach(() => vi.useRealTimers())

  it('a newer request aborts the download in flight', async () => {
    const signals: AbortSignal[] = []
    const fetch = vi.fn((_m: Media, signal: AbortSignal) => { signals.push(signal); return new Promise<ReturnType<typeof png>>(() => {}) })
    const loader = new MediaLoader(fetch, BOX, decode)
    const done = vi.fn()
    loader.request(image('a'), done)
    loader.request(image('b'), shown => done('b', shown.kind))
    expect(signals[0].aborted).toBe(true)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2), { timeout: SETTLE_MS * 4 })
    expect(fetch.mock.calls[1][0].key).toBe('b')
    expect(done).not.toHaveBeenCalled()
  })

  it('closing aborts the download, and a stalled one gives up at the deadline so the next can load', async () => {
    vi.useFakeTimers()
    let stalled: AbortSignal | undefined
    const fetch = vi.fn()
      .mockImplementationOnce((_m: Media, signal: AbortSignal) => { stalled = signal; return new Promise(() => {}) }) // ignores the signal
      .mockImplementation(async () => png())
    const loader = new MediaLoader(fetch, BOX, decode)
    const done = vi.fn()
    loader.request(image('a'), shown => done(shown))
    await vi.advanceTimersByTimeAsync(MEDIA_DEADLINE_MS)
    expect(stalled?.aborted).toBe(true)
    expect(done).toHaveBeenCalledWith({ kind: 'error', message: TOO_SLOW })
    loader.request(image('b'), shown => done(shown.kind))
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toHaveBeenLastCalledWith('image')

    const closing = vi.fn((_m: Media, signal: AbortSignal) => new Promise<ReturnType<typeof png>>(() => { stalled = signal }))
    const other = new MediaLoader(closing, BOX, decode)
    other.request(image('c'), done)
    other.cancel()
    expect(stalled?.aborted).toBe(true)
  })

  it('clear forgets the cached picture', async () => {
    const fetch = vi.fn(async () => png())
    const loader = new MediaLoader(fetch, BOX, decode)
    await new Promise(resolve => loader.request(image('a'), resolve))
    loader.clear()
    expect(loader.cached(image('a'))).toBeNull()
  })

  it('a download that finishes after it was superseded is never decoded', async () => {
    let release: (() => void) | undefined
    const fetch = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(png()) })) // ignores the signal
      .mockImplementation(async () => png())
    const decoded: string[] = []
    const spy = vi.fn(async (bytes: Uint8Array, mime: string, box: { w: number; h: number }) => { decoded.push(String(fetch.mock.calls.length)); return decode(bytes, mime, box) })
    const loader = new MediaLoader(fetch, BOX, spy)
    const done = vi.fn()
    loader.request(image('a'), done)
    loader.request(image('b'), shown => done('b', shown.kind))
    release?.()
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith('b', 'image'), { timeout: SETTLE_MS * 4 })
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('never decodes two pictures at once: a superseded decode is aborted and finishes first', async () => {
    let running = 0
    let most = 0
    const signals: AbortSignal[] = []
    const slow = vi.fn((_b: Uint8Array, _m: string, _box: { w: number; h: number }, signal?: AbortSignal) => {
      running++
      most = Math.max(most, running)
      if (signal) signals.push(signal)
      // Winds down well after its abort (longer than the post-abort settle delay), so the next decode
      // only avoids overlapping because the loader waits for this one to finish.
      return new Promise<never>((_, reject) => signal?.addEventListener('abort', () => setTimeout(() => { running--; reject(signal.reason) }, SETTLE_MS * 2), { once: true }))
    })
    const fast = vi.fn(async (bytes: Uint8Array, mime: string, box: { w: number; h: number }) => { running++; most = Math.max(most, running); running--; return decode(bytes, mime, box) })
    const decoder = vi.fn((b: Uint8Array, m: string, box: { w: number; h: number }, signal?: AbortSignal) => decoder.mock.calls.length === 1 ? slow(b, m, box, signal) : fast(b, m, box))
    const loader = new MediaLoader(async () => png(), BOX, decoder)
    const done = vi.fn()
    loader.request(image('a'), done)
    await vi.waitFor(() => expect(slow).toHaveBeenCalled())
    loader.request(image('b'), shown => done('b', shown.kind))
    expect(signals[0].aborted).toBe(true)
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith('b', 'image'), { timeout: SETTLE_MS * 4 })
    expect(most).toBe(1)
  })
})
