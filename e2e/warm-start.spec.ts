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
  // installFakeBridge runs first and exposes window.__glasses.storage, which the bridge's
  // getLocalStorage handler reads. Writing here (in a later addInitScript, same order guarantee)
  // is enough — no bridge-setter intercept needed.
  await page.addInitScript(([machines, defaultMachine, cachedShell, cacheKey]: string[]) => {
    window.__glasses.storage['t3g2.machines'] = machines
    window.__glasses.storage['t3g2.defaultMachine'] = defaultMachine
    window.__glasses.storage[cacheKey] = cachedShell
  }, [machineRecord(), MACHINE_ID, cachedShellJson(), `t3g2.sc.${MACHINE_ID}`] as string[])

  await page.goto('/')

  // The page should show cached threads well before the 2 s server delay.
  await expect(page.getByText('Cached task from last session')).toBeVisible({ timeout: 1_200 })

  // Syncing indicator should be shown in the glasses header while the cache is active.
  // The header is sent through the bridge (not the DOM), so we poll window.__glasses.text['head'].
  // fitWidth() may truncate "syncing" to "syn…" on a narrow display; match / syn/ which
  // is present in both the full ("○ syncing") and truncated ("○ syn…") forms.
  await expect.poll(
    () => page.evaluate(() => window.__glasses.text['head'] ?? ''),
    { timeout: 1_200, message: 'glasses header should contain the syncing indicator' },
  ).toMatch(/ syn/)

  // After the server responds, the live thread should appear and syncing should clear.
  await expect(page.getByText('Live task from server')).toBeVisible({ timeout: 5_000 })
  await expect.poll(
    () => page.evaluate(() => window.__glasses.text['head'] ?? ''),
    { timeout: 5_000, message: 'glasses header should no longer contain the syncing indicator' },
  ).not.toMatch(/ syn/)
})
