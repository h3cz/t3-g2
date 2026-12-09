import { describe, expect, it } from 'vitest'
import { Fleet } from './fleet'
import { DEMO_ID } from './t3/demo'
import type { Store } from './t3/session'

const memory = (): Store => {
  const data = new Map<string, string>()
  return { get: async k => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), remove: async k => void data.delete(k) }
}
const net = { fetch: () => { throw new Error('no network') }, WebSocket: class {}, inEven: false } as never

/** Flush all pending microtasks and one macrotask. */
const drain = () => new Promise<void>(resolve => setTimeout(resolve, 0))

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
