import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Net } from '../net'
import type { Session } from './session'

const rpc = vi.fn()
vi.mock('./rpc', () => ({ rpc: (...args: unknown[]) => rpc(...args) }))
const { assetResource, fetchMedia } = await import('./assets')

const session: Session = { origin: 'https://mac.tail.ts.net', accessToken: 'secret', expiresAt: Number.MAX_SAFE_INTEGER, scope: '' }
const attachment = { type: 'attachment' as const, id: 'att-1', mimeType: 'image/png', name: 'chart.png', sizeBytes: 10 }

function netWith(respond: (url: string, init?: RequestInit) => Response) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => respond(url, init))
  return { net: { fetch, WebSocket: class {}, inEven: false } as unknown as Net, fetch }
}

afterEach(() => rpc.mockReset())

describe('asking T3 for a picture', () => {
  it('signs an attachment inline, a server path as a media file, a relative path as a workspace file', () => {
    expect(assetResource('t1', attachment)).toEqual({ _tag: 'attachment', attachmentId: 'att-1', fileName: 'chart.png', mimeType: 'image/png', disposition: 'inline' })
    expect(assetResource('t1', { type: 'path', path: '/Users/me/shot.png' })).toEqual({ _tag: 'media-file', threadId: 't1', path: '/Users/me/shot.png' })
    expect(assetResource('t1', { type: 'path', path: 'C:\\shots\\a.png' })).toMatchObject({ _tag: 'media-file' })
    expect(assetResource('t1', { type: 'path', path: 'docs/a.png' })).toEqual({ _tag: 'workspace-file', threadId: 't1', path: 'docs/a.png' })
    expect(assetResource('t1', { type: 'external' })).toBeNull()
  })

  it('mints a signed URL over RPC, then downloads it from the paired server only, without the bearer token', async () => {
    rpc.mockResolvedValue({ relativeUrl: '/api/assets/tok.sig/chart.png', expiresAt: 0 })
    const { net, fetch } = netWith(() => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } }))
    const got = await fetchMedia(net, session, 't1', attachment)
    expect(rpc).toHaveBeenCalledWith(net, session, 'assets.createUrl', { resource: expect.objectContaining({ _tag: 'attachment' }) })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toBe('https://mac.tail.ts.net/api/assets/tok.sig/chart.png')
    expect(JSON.stringify(fetch.mock.calls[0][1] ?? {})).not.toContain('secret')
    expect(got).toEqual({ bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' })
  })

  it('refuses a minted URL that points anywhere but the paired server', async () => {
    const { net, fetch } = netWith(() => new Response('x'))
    for (const relativeUrl of ['//evil.example/api/assets/a/b', '/api/assets/a/b@evil', 'https://evil.example/api/assets/a/b', '/api/other']) {
      rpc.mockResolvedValueOnce({ relativeUrl })
      await expect(fetchMedia(net, session, 't1', attachment)).rejects.toThrow()
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('decodes a data URI on the phone, with no network at all', async () => {
    const { net, fetch } = netWith(() => new Response('x'))
    const got = await fetchMedia(net, session, 't1', { type: 'data', mimeType: 'image/png', base64: 'AQID' })
    expect(got.bytes).toEqual(new Uint8Array([1, 2, 3]))
    expect(fetch).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('never touches the network for an external link', async () => {
    const { net, fetch } = netWith(() => new Response('x'))
    await expect(fetchMedia(net, session, 't1', { type: 'external' })).rejects.toThrow('phone')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses files too big for the phone, before and during the download', async () => {
    const { net, fetch } = netWith(() => new Response(new Uint8Array(50)))
    await expect(fetchMedia(net, session, 't1', { ...attachment, sizeBytes: 100 }, 20)).rejects.toThrow('Too big')
    expect(rpc).not.toHaveBeenCalled()
    rpc.mockResolvedValue({ relativeUrl: '/api/assets/t/x.png' })
    await expect(fetchMedia(net, session, 't1', { type: 'path', path: '/x.png' }, 20)).rejects.toThrow('Too big')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('an expired link says so', async () => {
    rpc.mockResolvedValue({ relativeUrl: '/api/assets/t/x.png' })
    const { net } = netWith(() => new Response('Not Found', { status: 404 }))
    await expect(fetchMedia(net, session, 't1', attachment)).rejects.toThrow('expired')
  })
})
