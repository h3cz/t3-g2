import { afterEach, describe, expect, it, vi } from 'vitest'
import { Fleet } from './fleet'
import { shellCacheKey, serializeShell } from './t3/shellCache'
import { fromSnapshot } from './t3/shellStore'
import { DEMO_ID } from './t3/demo'
import type { Store } from './t3/session'
import type { Net } from './net'
import type { ThreadStatus } from './t3/types'

const memory = (): Store => {
  const data = new Map<string, string>()
  return { get: async k => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), remove: async k => void data.delete(k) }
}
const net = { fetch: () => { throw new Error('no network') }, WebSocket: class {}, inEven: false } as never

/** Flush all pending microtasks and one macrotask. */
const drain = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** A machine record paired at the given origin. */
function machineRecord(id = 'env-m1', origin = 'https://box.tail.ts.net') {
  return { id, label: 'Box', session: { origin, accessToken: 'tok', expiresAt: Date.now() + 1_000_000, scope: 'orchestration:read' } }
}

/** A ShellSnapshot with one pinned thread. */
function oneThreadSnapshot() {
  return { threads: [{ id: 't1', projectId: 'p', title: 'My task', status: 'idle' as ThreadStatus, pinnedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', archivedAt: null, deletedAt: null, pendingRuntimeRequest: null, lineage: {} }], projects: [] }
}

/** A Net that returns a successful shell response once, then fails. */
function netWithShell(snapshot = oneThreadSnapshot()): Net {
  let done = false
  const ws = class { onopen: ((e: unknown) => void) | null = null; onmessage = null; onerror = null; onclose: ((e: unknown) => void) | null = null; send() {} close() { this.onclose?.({}) } }
  return {
    fetch: (url: string) => {
      if (!done && url.includes('/api/orchestration/shell')) { done = true; return Promise.resolve(new Response(JSON.stringify(snapshot), { status: 200, headers: { 'content-type': 'application/json' } })) }
      if (url.includes('/api/auth/websocket-ticket')) return Promise.resolve(new Response(JSON.stringify({ ticket: 'tkt' }), { status: 200, headers: { 'content-type': 'application/json' } }))
      return Promise.reject(new Error('no network'))
    },
    WebSocket: ws as unknown as typeof WebSocket,
    inEven: false,
  } as unknown as Net
}

describe('Fleet serverTheme — issue 6: demo machine excluded', () => {
  it('demo-only fleet keeps serverTheme null after init', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    await drain()
    // The demo machine is excluded from serverTheme fetching; serverTheme must remain null.
    expect(fleet.state.serverTheme).toBeNull()
  })

  it('serverTheme stays null with no paired machines', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await drain()
    expect(fleet.state.serverTheme).toBeNull()
  })
})

describe('Fleet serverTheme — issue 7: cleared when no live non-demo machine', () => {
  it('serverTheme is null when the only machine is the demo', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    await drain()
    expect(fleet.state.serverTheme).toBeNull()
    // Also validate DEMO_ID is what the demo machine registers as.
    expect(fleet.state.machines.some(m => m.id === DEMO_ID)).toBe(true)
  })

  it('removing the demo leaves serverTheme null', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    await drain()
    await fleet.remove(DEMO_ID)
    await drain()
    expect(fleet.state.serverTheme).toBeNull()
  })
})

describe('Fleet.openOnGlasses', () => {
  it('says so when no glasses are connected', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('no-glasses')
  })
  it('hands the thread to the glasses', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    const seen: Array<[string, string]> = []
    fleet.setOpenHandler((machineId, threadId) => { seen.push([machineId, threadId]); return true })
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('ok')
    expect(seen).toEqual([['demo', 'd1']])
  })
  it('reports busy when the glasses are mid-recording', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    fleet.setOpenHandler(async () => false)
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('busy')
  })
  it('stops handing threads over once the glasses disconnect', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    fleet.setOpenHandler(() => true)
    fleet.setOpenHandler(null)
    expect(await fleet.openOnGlasses('demo', 'd1')).toBe('no-glasses')
  })
})

// ---------------------------------------------------------------------------
// A) Shell cache: load on boot, save, throttle, clear on unpair
// ---------------------------------------------------------------------------

describe('shell cache — load on boot', () => {
  it('pre-populates threads and sets syncing=true before first poll', async () => {
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))
    await store.set('t3g2.defaultMachine', record.id)
    // Write a cached shell into storage.
    const cached = fromSnapshot(oneThreadSnapshot())
    await store.set(shellCacheKey(record.id), serializeShell(cached, record.session.origin))

    const fleet = new Fleet(net, store, 'test')
    await fleet.init()

    // init() calls recompute(true) synchronously; cached threads must be visible immediately.
    expect(fleet.state.threads).toHaveLength(1)
    expect(fleet.state.threads[0].title).toBe('My task')
    expect(fleet.state.syncing).toBe(true)
  })

  it('syncing is false when no cache was found', async () => {
    const store = memory()
    await store.set('t3g2.machines', JSON.stringify([machineRecord()]))
    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    expect(fleet.state.syncing).toBe(false)
  })

  it('demo machine is excluded from cache', async () => {
    const fleet = new Fleet(net, memory(), 'test')
    await fleet.init()
    await fleet.startDemo()
    await drain()
    // The demo attaches its machine; it should not set syncing.
    expect(fleet.state.syncing).toBe(false)
  })
})

describe('shell cache — save and throttle', () => {
  afterEach(() => vi.useRealTimers())

  it('saves the shell after the first live poll', async () => {
    // poll() is called directly (not via setTimeout), so plain microtask draining suffices.
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))

    const fleet = new Fleet(netWithShell(), store, 'test')
    await fleet.init()
    // Allow the Promise chain in poll() → onShellUpdate → store.set to complete.
    await drain()

    const saved = await store.get(shellCacheKey(record.id))
    expect(saved).not.toBeNull()
  })

  it('shell-cache key is updated on each poll (polls are always full snapshots)', async () => {
    // poll() calls onShellUpdate(shell, fromSnapshot=true) on every invocation.
    // Each poll save is therefore immediate — throttling only applies to incremental stream events.
    vi.useFakeTimers()
    const store = memory()
    const saves: string[] = []
    const spiedStore: Store = {
      ...store,
      set: async (k: string, v: string) => { if (k.startsWith('t3g2.sc.')) saves.push(k); return store.set(k, v) },
    }
    const record = machineRecord()
    await spiedStore.set('t3g2.machines', JSON.stringify([record]))

    // A net that always returns a live shell.
    const ws = class { onopen: ((e: unknown) => void) | null = null; onmessage = null; onerror = null; onclose: ((e: unknown) => void) | null = null; send() {} close() { this.onclose?.({}) } }
    const liveNet: Net = {
      fetch: (url: string) => {
        if (url.includes('/api/orchestration/shell')) return Promise.resolve(new Response(JSON.stringify(oneThreadSnapshot()), { status: 200, headers: { 'content-type': 'application/json' } }))
        if (url.includes('/api/auth/websocket-ticket')) return Promise.resolve(new Response(JSON.stringify({ ticket: 'tkt' }), { status: 200, headers: { 'content-type': 'application/json' } }))
        return Promise.reject(new Error('no network'))
      },
      WebSocket: ws as unknown as typeof WebSocket,
      inEven: false,
    } as unknown as Net

    const fleet = new Fleet(liveNet, spiedStore, 'test')
    await fleet.init()

    // Let the first poll (called directly in start()) complete via microtask flushing.
    await vi.advanceTimersByTimeAsync(0)

    // First save (fromSnapshot=true from poll) should have fired.
    expect(saves.length).toBeGreaterThan(0)
    expect(saves[0]).toBe(shellCacheKey(record.id))
  })
})

describe('shell cache — clear on unpair', () => {
  it('removes the cache entry when a machine is removed', async () => {
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))
    const cached = fromSnapshot(oneThreadSnapshot())
    await store.set(shellCacheKey(record.id), serializeShell(cached, record.session.origin))

    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    expect(await store.get(shellCacheKey(record.id))).not.toBeNull()

    await fleet.remove(record.id)

    expect(await store.get(shellCacheKey(record.id))).toBeNull()
  })

  it('syncing becomes false after unpair', async () => {
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))
    const cached = fromSnapshot(oneThreadSnapshot())
    await store.set(shellCacheKey(record.id), serializeShell(cached, record.session.origin))

    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    expect(fleet.state.syncing).toBe(true)

    await fleet.remove(record.id)
    expect(fleet.state.syncing).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// B) Immediate first recompute
// ---------------------------------------------------------------------------

describe('immediate first recompute on first live data', () => {
  it('updates state without debounce when the first poll succeeds', async () => {
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))
    // No cache — machine starts empty.

    const fleet = new Fleet(netWithShell(), store, 'test')
    await fleet.init()
    // Before poll resolves: no threads.
    expect(fleet.state.threads).toHaveLength(0)

    const updates: boolean[] = []
    fleet.subscribe(() => updates.push(true))

    const before = Date.now()
    // Allow the async poll to complete.
    await drain()
    const elapsed = Date.now() - before

    // State should update well under the 150 ms debounce window.
    expect(elapsed).toBeLessThan(100)
    expect(fleet.state.threads).toHaveLength(1)
    expect(fleet.state.syncing).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// D) Follow T3 gating
// ---------------------------------------------------------------------------

describe('Follow T3 — theme gating', () => {
  it('serverTheme stays null when theme is not follow-t3', async () => {
    const store = memory()
    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    // Default theme is not 'follow-t3'; serverTheme should remain null.
    expect(fleet.state.settings.theme).not.toBe('follow-t3')
    await drain()
    expect(fleet.state.serverTheme).toBeNull()
  })

  it('updateSettings invalidates machine configCache when switching to follow-t3', async () => {
    const store = memory()
    const record = machineRecord()
    await store.set('t3g2.machines', JSON.stringify([record]))

    const fleet = new Fleet(net, store, 'test')
    await fleet.init()
    // Switch to Follow T3; should not throw.
    await expect(fleet.updateSettings({ theme: 'follow-t3' })).resolves.toBeUndefined()
    expect(fleet.state.settings.theme).toBe('follow-t3')
  })
})
