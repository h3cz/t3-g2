import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Net } from '../net'
import type { Session } from './session'

const rpc = vi.fn()
vi.mock('./rpc', async original => ({ ...(await original<typeof import('./rpc')>()), rpc: (...args: unknown[]) => rpc(...args) }))
const { assetResource, fetchMedia, MEDIA_ERRORS, signedAssetUrl, signingError } = await import('./assets')
const { RpcError } = await import('./rpc')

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

  it('refuses file: URLs, protocol-relative URLs and network shares before asking T3 to sign anything', async () => {
    const { net, fetch } = netWith(() => new Response('x'))
    for (const path of ['file:///etc/passwd', '//evil.example/a.png', '\\\\server\\share\\a.png', 'https://evil.example/a.png']) {
      expect(assetResource('t1', { type: 'path', path }), path).toBeNull()
      await expect(fetchMedia(net, session, 't1', { type: 'path', path })).rejects.toThrow(MEDIA_ERRORS.openOnPhone)
    }
    expect(rpc).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('accepts only exactly /api/assets/<token>/<name> on the paired origin', () => {
    const origin = session.origin
    expect(signedAssetUrl(origin, '/api/assets/tok.sig_-1/my%20chart.png')).toBe('https://mac.tail.ts.net/api/assets/tok.sig_-1/my%20chart.png')
    for (const bad of [
      '/api/assets/a/../../admin', '/api/assets/../x/y', '/api/assets/a/b/c', '/api/assets/a/b?x=1', '/api/assets/a/b#x',
      '/api/assets/a/%2e%2e', '/api/assets/a/%2Fetc', '/api/assets//b', '/api/assets/a/', '/api/assets/a\\b/c',
      '//evil.example/api/assets/a/b', 'https://evil.example/api/assets/a/b', '/api/assets/a/b@evil', 42, null,
    ]) expect(signedAssetUrl(origin, bad), String(bad)).toBeNull()
  })

  it('checks a data URI\'s encoded length before decoding it', async () => {
    const { net } = netWith(() => new Response('x'))
    const atob = vi.spyOn(globalThis, 'atob')
    await expect(fetchMedia(net, session, 't1', { type: 'data', mimeType: 'image/png', base64: 'A'.repeat(4000) }, 100)).rejects.toThrow(MEDIA_ERRORS.tooBig)
    expect(atob).not.toHaveBeenCalled()
    atob.mockRestore()
  })

  it('download failures use fixed messages that never carry the signed URL', async () => {
    rpc.mockResolvedValue({ relativeUrl: '/api/assets/SECRETTOKEN/x.png' })
    const thrown = netWith(() => { throw new TypeError('Failed to fetch https://mac.tail.ts.net/api/assets/SECRETTOKEN/x.png') })
    const error = await fetchMedia(thrown.net, session, 't1', attachment).catch((e: Error) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(MEDIA_ERRORS.failed)
    const server = netWith(() => new Response('boom at /api/assets/SECRETTOKEN/x.png', { status: 500 }))
    const error2 = await fetchMedia(server.net, session, 't1', attachment).catch((e: Error) => e)
    expect((error2 as Error).message).toBe(MEDIA_ERRORS.failed)
    expect(String(error2)).not.toContain('SECRETTOKEN')
  })

  it('passes the abort signal to the download and stops a stalled body stream', async () => {
    rpc.mockResolvedValue({ relativeUrl: '/api/assets/t/x.png' })
    const controller = new AbortController()
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new Uint8Array([1])) }, // then stalls: never closes
      cancel() { cancelled = true },
    })
    const { net, fetch } = netWith(() => new Response(body))
    const pending = fetchMedia(net, session, 't1', attachment, undefined, controller.signal)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(fetch.mock.calls[0][1]?.signal).toBe(controller.signal)
    controller.abort()
    await expect(pending).rejects.toThrow(MEDIA_ERRORS.failed)
    expect(cancelled).toBe(true)
  })

  it('a signed link the server refuses is a file error, not a lost session', async () => {
    const { AuthError } = await import('./http')
    rpc.mockResolvedValue({ relativeUrl: '/api/assets/t/x.png' })
    for (const status of [401, 403]) {
      const { net } = netWith(() => new Response('no', { status }))
      const error = await fetchMedia(net, session, 't1', attachment).catch((e: Error) => e)
      expect(error).not.toBeInstanceOf(AuthError)
      expect((error as Error).message).toBe(MEDIA_ERRORS.refused)
    }
  })

  it('stops downloading a body it refuses for its declared size', async () => {
    rpc.mockResolvedValue({ relativeUrl: '/api/assets/t/x.png' })
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({ pull() { /* never ends */ }, cancel() { cancelled = true } })
    const { net } = netWith(() => new Response(body, { headers: { 'content-length': '1000' } }))
    await expect(fetchMedia(net, session, 't1', attachment, 20)).rejects.toThrow(MEDIA_ERRORS.tooBig)
    await vi.waitFor(() => expect(cancelled).toBe(true))
  })

  it('a signing failure says a fixed message, but a lost session stays typed', async () => {
    const { AuthError } = await import('./http')
    const { net, fetch } = netWith(() => new Response('x'))
    rpc.mockRejectedValueOnce(new Error('internal: /Users/me/secret/path not allowed'))
    const error = await fetchMedia(net, session, 't1', attachment).catch((e: Error) => e)
    expect((error as Error).message).toBe(MEDIA_ERRORS.sign)
    rpc.mockRejectedValueOnce(new AuthError())
    await expect(fetchMedia(net, session, 't1', attachment)).rejects.toBeInstanceOf(AuthError)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('signs Windows and POSIX paths exactly as written: absolute ones as media files, relative ones as workspace files', () => {
    const win = 'C:\\Users\\jrlop\\.t3\\scratch\\2026-11-13-can-you-check-my-network-6c710709\\homelab-diagram.png'
    expect(assetResource('t1', { type: 'path', path: win })).toEqual({ _tag: 'media-file', threadId: 't1', path: win })
    expect(assetResource('t1', { type: 'path', path: 'C:/Users/jrlop/Pictures/a.png' })).toEqual({ _tag: 'media-file', threadId: 't1', path: 'C:/Users/jrlop/Pictures/a.png' })
    expect(assetResource('t1', { type: 'path', path: 'c:\\a.png' })).toMatchObject({ _tag: 'media-file' })
    expect(assetResource('t1', { type: 'path', path: '/home/me/.t3/scratch/x/a.png' })).toEqual({ _tag: 'media-file', threadId: 't1', path: '/home/me/.t3/scratch/x/a.png' })
    expect(assetResource('t1', { type: 'path', path: 'out\\a.png' })).toEqual({ _tag: 'workspace-file', threadId: 't1', path: 'out\\a.png' })
    expect(assetResource('t1', { type: 'path', path: '\\\\server\\share\\a.png' })).toBeNull()
  })

  it('tells a pairing without filesystem:read, a missing file, a refused type and an old server apart', () => {
    // The exact failures a T3 0.1.13 server sends for assets.createUrl.
    expect(signingError(new RpcError('The authenticated token is missing required scope: filesystem:read.', 'EnvironmentAuthorizationError'))).toBe(MEDIA_ERRORS.needsFiles)
    expect(signingError(new RpcError('Request failed', 'AssetWorkspaceAssetNotFoundError'))).toBe(MEDIA_ERRORS.notFound)
    expect(signingError(new RpcError('Request failed', 'AssetWorkspacePathValidationError'))).toBe(MEDIA_ERRORS.notFound)
    expect(signingError(new RpcError('Request failed', 'AssetAttachmentNotFoundError'))).toBe(MEDIA_ERRORS.notFound)
    expect(signingError(new RpcError('Request failed', 'AssetPreviewTypeValidationError'))).toBe(MEDIA_ERRORS.fileType)
    expect(signingError(new RpcError('Expected { readonly "_tag": "workspace-file", ... } | ...', 'Die'))).toBe(MEDIA_ERRORS.serverTooOld)
    expect(signingError(new RpcError('boom', 'Die'))).toBe(MEDIA_ERRORS.sign)
    expect(signingError(new RpcError('x', 'AssetSigningKeyLoadError'))).toBe(MEDIA_ERRORS.sign)
    expect(signingError(new Error('T3 accepted the request but did not answer in time.'))).toBe(MEDIA_ERRORS.sign)
  })

  it('a pairing without filesystem:read shows the scope fix, never the server wording', async () => {
    const { net, fetch } = netWith(() => new Response('x'))
    rpc.mockRejectedValueOnce(new RpcError('The authenticated token is missing required scope: filesystem:read.', 'EnvironmentAuthorizationError'))
    const error = await fetchMedia(net, session, 't1', { type: 'path', path: 'C:\\Users\\jrlop\\Pictures\\homelab\\homelab-diagram.png' }).catch((e: Error) => e)
    expect((error as Error).message).toBe(MEDIA_ERRORS.needsFiles)
    expect(rpc).toHaveBeenCalledWith(net, session, 'assets.createUrl', { resource: { _tag: 'media-file', threadId: 't1', path: 'C:\\Users\\jrlop\\Pictures\\homelab\\homelab-diagram.png' } })
    rpc.mockRejectedValueOnce(new RpcError('Request failed', 'AssetWorkspaceAssetNotFoundError'))
    await expect(fetchMedia(net, session, 't1', { type: 'path', path: '/Users/me/secret/a.png' })).rejects.toThrow(MEDIA_ERRORS.notFound)
    expect(fetch).not.toHaveBeenCalled()
  })
})
