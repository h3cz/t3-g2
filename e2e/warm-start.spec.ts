/**
 * Warm-start test: verifies that cached threads appear on the glasses before the fake server
 * responds, so the user sees something immediately on second launch.
 *
 * Strategy:
 *   1. Pre-populate the Even bridge's in-memory storage with a machine record and a cached shell
 *      (the same JSON format shellCache.ts writes).
 *   2. Install a fake server whose /api/orchestration/shell response is held back by 2 s.
 *   3. After boot, assert the cached threads are visible before the delay elapses.
 *   4. Release the hold, assert the live data eventually replaces it.
 */
import { expect, test } from '@playwright/test'
import type { FakeMachine } from './fake-t3'
import { installFakeBridge } from './fake-bridge'

const MACHINE_ID = 'env-warm'
const ORIGIN = 'http://localhost:7742'
const ISO = '2026-11-01T10:00:00.000Z'

/** The cached shell JSON that the app writes after the first successful poll. */
function cachedShellJson() {
  return JSON.stringify({
    origin: ORIGIN,
    threads: [
      {
        id: 'thr-cached', projectId: 'proj-1', title: 'Cached task from last session',
        status: 'idle', pinnedAt: ISO, pinOrderKey: null,
        createdAt: ISO, updatedAt: ISO, archivedAt: null, deletedAt: null, lineage: {},
      },
    ],
    projects: [],
  })
}

/** The machine record as stored in t3g2.machines. */
function machineRecord() {
  return JSON.stringify([{
    id: MACHINE_ID,
    label: 'Warm Box',
    session: { origin: ORIGIN, accessToken: 'warm-tok', expiresAt: Date.now() + 3_600_000, scope: 'orchestration:read orchestration:operate' },
  }])
}

const machine: FakeMachine = {
  origin: ORIGIN,
  environmentId: MACHINE_ID,
  label: 'Warm Box',
  projects: [{ id: 'proj-1', title: 'App' }],
  threads: [{ id: 'thr-live', title: 'Live task from server', projectId: 'proj-1', status: 'idle' }],
  models: ['gpt-4o/gpt-4o'],
}

test('warm start: cached threads appear before the server responds', async ({ page }) => {
  // Route the fake server but delay the shell response by 2 s.
  const shellDelayMs = 2_000
  await page.route(`${ORIGIN}/**`, async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/.well-known/t3/environment') {
      return route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: JSON.stringify({ environmentId: MACHINE_ID, label: 'Warm Box' }) })
    }
    if (url.pathname === '/api/auth/websocket-ticket') {
      return route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: JSON.stringify({ ticket: 'warm-tkt' }) })
    }
    if (url.pathname === '/api/orchestration/shell') {
      // Delay by shellDelayMs so the cached threads win the race.
      await new Promise(resolve => setTimeout(resolve, shellDelayMs))
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify({ threads: machine.threads.map(t => ({ id: t.id, projectId: t.projectId, title: t.title, status: t.status ?? 'idle', pinnedAt: ISO, pinOrderKey: null, createdAt: ISO, updatedAt: ISO, archivedAt: null, deletedAt: null, pendingRuntimeRequest: null, lineage: {} })), projects: machine.projects }),
      })
    }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' } })
    return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' })
  })

  await page.addInitScript(installFakeBridge)

  // Pre-populate storage to simulate a returning user.
  await page.addInitScript(([machines, defaultMachine, cachedShell, cacheKey]: string[]) => {
    // Wait for installFakeBridge to run first; it sets window.__glasses.
    // addInitScript scripts run in order, so this is safe.
    const orig = window.flutter_inappwebview
    Object.defineProperty(window, 'flutter_inappwebview', {
      get() { return orig },
      set(bridge) {
        // Intercept the bridge and seed storage before the app reads it.
        const wrapped = {
          ...bridge,
          callHandler: async (name: string, message: string) => {
            const { method, data } = JSON.parse(message) as { method: string; data: { key?: string } }
            if (method === 'getLocalStorage') {
              if (data.key === 't3g2.machines') return machines
              if (data.key === 't3g2.defaultMachine') return defaultMachine
              if (data.key === cacheKey) return cachedShell
            }
            return bridge.callHandler(name, message)
          },
        }
        Object.defineProperty(window, 'flutter_inappwebview', { value: wrapped, writable: true, configurable: true })
      },
      configurable: true,
    })
  }, [machineRecord(), MACHINE_ID, cachedShellJson(), `t3g2.sc.${MACHINE_ID}`] as string[])

  await page.goto('/')

  // The page should show cached threads well before the 2 s server delay.
  await expect(page.getByText('Cached task from last session')).toBeVisible({ timeout: 1_200 })

  // Syncing indicator should be shown while the cache is active.
  await expect(page.getByText('syncing', { exact: false })).toBeVisible({ timeout: 1_200 })

  // After the server responds, the live thread should appear and syncing should clear.
  await expect(page.getByText('Live task from server')).toBeVisible({ timeout: 5_000 })
  await expect(page.getByText('syncing', { exact: false })).not.toBeVisible({ timeout: 5_000 })
})
