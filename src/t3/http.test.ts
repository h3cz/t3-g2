import { describe, expect, it, vi } from 'vitest'
import { fetchDescriptor, fetchShell, fetchThread, mintSocketTicket, uploadAttachment, uploadUrl } from './http'
import type { Net } from '../net'

const SESSION = { origin: 'https://mac.tail.ts.net', accessToken: 'tok', expiresAt: Date.now() + 1_000_000, scope: '' }

// ---------------------------------------------------------------------------
// C) Timeout: fetchShell / fetchThread / mintSocketTicket all carry a signal
// ---------------------------------------------------------------------------

describe('fetch timeout signals', () => {
  const makeNet = (captureInit: (init: RequestInit | undefined) => void): Net => ({
    fetch: async (_url: string, init?: RequestInit) => { captureInit(init); return new Response(JSON.stringify({ threads: [], projects: [] }), { status: 200, headers: { 'content-type': 'application/json' } }) },
  } as unknown as Net)

  it('fetchShell passes an AbortSignal to net.fetch', async () => {
    let captured: RequestInit | undefined
    const net = makeNet(init => { captured = init })
    await fetchShell(net, SESSION)
    expect(captured?.signal).toBeDefined()
    expect(captured?.signal).toBeInstanceOf(AbortSignal)
  })

  it('fetchThread passes an AbortSignal to net.fetch', async () => {
    let captured: RequestInit | undefined
    const threadNet: Net = {
      fetch: async (_url: string, init?: RequestInit) => { captured = init; return new Response(JSON.stringify({ snapshotSequence: 1, projection: { messages: [], visibleTurnItems: [] } }), { status: 200, headers: { 'content-type': 'application/json' } }) },
    } as unknown as Net
    await fetchThread(threadNet, SESSION, 'thread-1')
    expect(captured?.signal).toBeDefined()
    expect(captured?.signal).toBeInstanceOf(AbortSignal)
  })

  it('mintSocketTicket passes an AbortSignal to net.fetch', async () => {
    let captured: RequestInit | undefined
    const ticketNet: Net = {
      fetch: async (_url: string, init?: RequestInit) => { captured = init; return new Response(JSON.stringify({ ticket: 'tkt' }), { status: 200, headers: { 'content-type': 'application/json' } }) },
    } as unknown as Net
    await mintSocketTicket(ticketNet, SESSION)
    expect(captured?.signal).toBeDefined()
    expect(captured?.signal).toBeInstanceOf(AbortSignal)
  })

  it('falls back gracefully when AbortSignal.timeout is unavailable', async () => {
    // Temporarily remove AbortSignal.timeout to simulate an older WebView.
    const original = AbortSignal.timeout
    // @ts-expect-error intentionally removing for test
    delete AbortSignal.timeout
    try {
      let captured: RequestInit | undefined
      const net = makeNet(init => { captured = init })
      await fetchShell(net, SESSION)
      expect(captured?.signal).toBeDefined()
      expect(captured?.signal).toBeInstanceOf(AbortSignal)
    } finally {
      AbortSignal.timeout = original
    }
  })
})

describe('uploadUrl', () => {
  const origin = 'https://mac.tail.ts.net'

  it('keeps a path on the paired origin', () => {
    expect(uploadUrl(origin, '/api/attachments/voice.wav')).toBe('https://mac.tail.ts.net/api/attachments/voice.wav')
    expect(uploadUrl(origin, '/api/attachments/voice.wav?sig=abc')).toBe('https://mac.tail.ts.net/api/attachments/voice.wav?sig=abc')
  })

  it('rejects anything that would leave the paired origin', () => {
    for (const bad of [
      '@other.ts.net/voice.wav',
      'https://other.ts.net/voice.wav',
      '//other.ts.net/voice.wav',
      '/voice.wav@other.ts.net',
      'voice.wav',
      '',
      '/voice.wav\nHost: other.ts.net',
    ]) {
      expect(() => uploadUrl(origin, bad)).toThrow(/rejected/)
    }
  })
})

describe('uploadAttachment never follows the upload off the paired origin', () => {
  const session = { origin: 'https://mac.tail.ts.net', accessToken: 't', expiresAt: Number.MAX_SAFE_INTEGER, scope: '' }
  const bytes = new Uint8Array([1, 2, 3])
  /** A transport answering every request with `make()`, recording what it was asked. */
  const netWith = (make: () => Response | Promise<Response>) => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => make())
    return { net: { fetch, WebSocket, inEven: false } as unknown as Net, fetch }
  }
  /** A Response whose read-only fields (url, redirected) are what a transport reported. */
  const reported = (status: number, fields: Partial<Pick<Response, 'url' | 'redirected' | 'type'>>) =>
    Object.defineProperties(new Response(null, { status }), Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { value: v }])))

  it('asks the transport to refuse redirects', async () => {
    const { net, fetch } = netWith(() => new Response(null, { status: 200 }))
    await uploadAttachment(net, session, '/api/attachments/x', bytes)
    expect(fetch.mock.calls[0][1]?.redirect).toBe('error')
  })

  it('fails when the transport followed a redirect anyway (the native shim may ignore the option)', async () => {
    const { net } = netWith(() => reported(200, { redirected: true, url: 'https://mac.tail.ts.net/api/attachments/y' }))
    await expect(uploadAttachment(net, session, '/api/attachments/x', bytes)).rejects.toThrow(/redirected/)
  })

  it('fails when the final URL is on another origin', async () => {
    const { net } = netWith(() => reported(200, { url: 'https://evil.example/collect' }))
    await expect(uploadAttachment(net, session, '/api/attachments/x', bytes)).rejects.toThrow(/redirected/)
  })

  it('fails on an unfollowed 3xx or an opaque redirect', async () => {
    await expect(uploadAttachment(netWith(() => new Response(null, { status: 307, headers: { location: 'https://evil.example' } })).net, session, '/a', bytes)).rejects.toThrow(/redirected/)
    await expect(uploadAttachment(netWith(() => reported(200, { type: 'opaqueredirect' })).net, session, '/a', bytes)).rejects.toThrow(/redirected/)
  })

  it('fails when the transport refused the redirect', async () => {
    const { net } = netWith(() => Promise.reject(new TypeError('Failed to fetch')))
    await expect(uploadAttachment(net, session, '/a', bytes)).rejects.toThrow(/Upload failed/)
  })
})

describe('fetchDescriptor', () => {
  const makeNet = (fetcher: () => Promise<Response>): Net => ({
    fetch: (_url: string, _init?: RequestInit) => fetcher(),
  } as unknown as Net)

  it('gives a Tailscale hint when the server is unreachable', async () => {
    const net = makeNet(() => Promise.reject(new TypeError('Failed to fetch')))
    await expect(fetchDescriptor(net, 'https://machine.ts.net')).rejects.toThrow(/Tailscale/)
  })

  it('preserves the original cause when unreachable', async () => {
    const cause = new TypeError('Failed to fetch')
    const net = makeNet(() => Promise.reject(cause))
    const err = await fetchDescriptor(net, 'https://machine.ts.net').catch(e => e)
    expect(err.cause).toBe(cause)
  })

  it("gives 'not a T3 server' for a non-ok HTTP response", async () => {
    const net = makeNet(() => Promise.resolve(new Response(null, { status: 404 })))
    await expect(fetchDescriptor(net, 'https://machine.ts.net')).rejects.toThrow(/T3 server/)
  })

  it("gives 'not a T3 server' when the response body is not JSON", async () => {
    const net = makeNet(() => Promise.resolve(new Response('not json', { status: 200 })))
    await expect(fetchDescriptor(net, 'https://machine.ts.net')).rejects.toThrow(/T3 server/)
  })

  it("gives 'not a T3 server' when the JSON has no environmentId", async () => {
    const net = makeNet(() => Promise.resolve(new Response(JSON.stringify({ label: 'x' }), { status: 200 })))
    await expect(fetchDescriptor(net, 'https://machine.ts.net')).rejects.toThrow(/T3 server/)
  })

  it('returns the descriptor on a valid response', async () => {
    const net = makeNet(() => Promise.resolve(new Response(JSON.stringify({ environmentId: 'env-1', label: 'My Machine' }), { status: 200 })))
    const result = await fetchDescriptor(net, 'https://machine.ts.net')
    expect(result.environmentId).toBe('env-1')
    expect(result.label).toBe('My Machine')
  })
})
