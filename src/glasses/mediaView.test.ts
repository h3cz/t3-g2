import { describe, expect, it, vi } from 'vitest'
import { encodePng, type Gray } from './raster'
import type { Media } from './media'
import { headerSize, MediaLoader, OPEN_ON_PHONE, present, sniffMime } from './mediaView'

const BOX = { w: 576, h: 257 }
const decode = vi.fn(async (_bytes: Uint8Array, _mime: string, box: { w: number; h: number }): Promise<Gray> =>
  ({ w: box.w, h: 100, data: new Uint8Array(box.w * 100).fill(128) }))
const image = (key: string): Media => ({ key, kind: 'image', name: key, source: { type: 'attachment', id: key, mimeType: 'image/png', name: key } })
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
  it('a picture becomes dithered tiles; HTML becomes an outline, or the open-on-phone note', async () => {
    const shown = await present(png(), BOX, decode)
    expect(shown.kind).toBe('image')
    const html = await present({ bytes: new TextEncoder().encode('<h1>Hi</h1>'), mimeType: 'text/html' }, BOX, decode)
    expect(html).toEqual({ kind: 'text', lines: ['# Hi'] })
    expect(await present({ bytes: new TextEncoder().encode('<html><canvas></canvas></html>'), mimeType: 'text/html' }, BOX, decode)).toEqual({ kind: 'error', message: OPEN_ON_PHONE })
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
