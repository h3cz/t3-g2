import { describe, expect, it } from 'vitest'
import type { Net } from '../net'
import { exchangePairing, fetchDescriptor, fetchShell } from './http'
import { parsePairing } from './pairing'
import { rpc } from './rpc'
import { parseServerConfig } from './serverConfig'
import { canOperate } from './launch'

/**
 * Read-only smoke test against a real T3 server. Skipped unless both are set:
 *
 *   T3_SMOKE_ORIGIN=http://127.0.0.1:3773
 *   T3_SMOKE_CODE=$(t3 auth pairing create --scope orchestration:read --ttl 5m --json | jq -r .credential)
 *
 * Pair with orchestration:read only: the session it makes cannot change any thread even by mistake.
 * It pairs, reads the shell (threads and projects) and the server config (models). Nothing is written.
 */
const origin = process.env.T3_SMOKE_ORIGIN
const code = process.env.T3_SMOKE_CODE

describe.skipIf(!origin || !code)('a real T3 server (read-only)', () => {
  const net: Net = { fetch: globalThis.fetch.bind(globalThis), WebSocket: globalThis.WebSocket, inEven: false }

  it('pairs with a one-time code, then lists projects and models without writing anything', async () => {
    const target = parsePairing(origin!, code!)
    const descriptor = await fetchDescriptor(net, target.origin)
    expect(descriptor.environmentId).toBeTruthy()

    const session = await exchangePairing(net, target, 'T3 Code G2 smoke test')
    expect(session.accessToken).toBeTruthy()
    expect(session.expiresAt).toBeGreaterThan(Date.now())
    expect(canOperate(session)).toBe(false) // read-only pairing, as asked for

    // The code is single-use.
    await expect(exchangePairing(net, target, 'T3 Code G2 smoke test')).rejects.toThrow(/rejected/)

    const shell = await fetchShell(net, session)
    expect(Array.isArray(shell.projects)).toBe(true)
    expect(Array.isArray(shell.threads)).toBe(true)

    const config = parseServerConfig(await rpc(net, session, 'server.getConfig', {}))
    expect(config.models.length).toBeGreaterThan(0)

    console.info(`[smoke] ${descriptor.label}: ${shell.projects.length} projects, ${shell.threads.length} threads, ${config.models.length} models, default ${config.defaultModel?.model ?? 'none'}`)
  }, 60_000)
})
