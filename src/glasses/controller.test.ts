import * as sdk from '@evenrealities/even_hub_sdk'
import type { EvenHubEvent } from '@evenrealities/even_hub_sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WAIT_LIMIT_SECONDS } from '../audio/hold'
import type { Fleet, FleetState, OpenHandler } from '../fleet'
import { DEFAULT_SETTINGS } from '../settings'
import type { ServerConfig } from '../t3/serverConfig'
import type { PinnedThread, ThreadMessage } from '../t3/types'
import { emptyLive, type ThreadLive } from '../t3/activity'
import type { MediaSource } from './media'
import { GlassesController, PHONE_PROMPT_CAMERA, PHONE_PROMPT_READY, SNAP_CAPTURE_MS } from './controller'
import { DestinationChangedError } from '../t3/launch'
import { encodePng } from './raster'
import { SAFETY_PX, SCREEN_W, textWidth } from './font'
import { fetchMedia, MEDIA_ERRORS } from '../t3/assets'
import { CameraUnavailableError } from '../camera/photo'
import { PHOTO_TEXT } from '../t3/send'
import type { Net } from '../net'

/** T3's RPC, for the test that goes through the real download path: only `assets.createUrl` is answered. */
const rpcCall = vi.fn()
vi.mock('../t3/rpc', async original => ({ ...(await original<typeof import('../t3/rpc')>()), rpc: (...args: unknown[]) => rpcCall(...args) }))

/** Snap & Ask's camera: the phone's capture and canvas are not in Node, so the whole step is stubbed. */
const takePhoto = vi.fn()
vi.mock('../camera/photo', async original => ({ ...(await original<typeof import('../camera/photo')>()), takePhoto: (...args: unknown[]) => takePhoto(...args) }))

/**
 * The controller driven end to end through the SDK event handler it registers, as the glasses deliver
 * input: a tap is a text event whose eventType protobuf omits (0), a long press is a sys event, the menu
 * is a menuItemClickEvent. Uploads are counted on the machine's sendVoice.
 */

const T = sdk.OsEventTypeList
const MENU_CANCEL_SEND = 1

/** Any method not given answers with a harmless no-op, so rendering paths need no hand-written stubs. */
const lenient = <O extends object>(base: O): O => new Proxy(base, {
  get(target, prop) {
    if (prop in target) return (target as Record<PropertyKey, unknown>)[prop]
    if (prop === 'then' || typeof prop === 'symbol') return undefined
    return () => undefined
  },
})

const threadOf = (id: string, title: string): PinnedThread => ({
  machineId: 'm1', machineLabel: 'Box', id, title, project: '', status: 'idle', needsInput: false,
  updatedAt: '2026-12-05T10:00:00.000Z', runStartedAt: null,
})

/** One second of a loud tone: audible speech as far as the recorder's checks go. */
const speech = () => {
  const pcm = new Uint8Array(32_000)
  const view = new DataView(pcm.buffer)
  for (let i = 0; i < pcm.length / 2; i++) view.setInt16(i * 2, Math.round(8000 * Math.sin(i / 8)), true)
  return pcm
}

function setup(sendDelay = 3) {
  const threads = new Map<string, PinnedThread>([['a', threadOf('a', 'Thread A')], ['b', threadOf('b', 'Thread B')]])
  /** Messages a thread shows when opened, by thread id (a thread not listed loads nothing). */
  const chats: Record<string, ThreadMessage[]> = {}
  /** Downloads of pictures, through the machine (which only ever talks to its own server). */
  const media = vi.fn(async (_machineId: string, _threadId: string, _source: MediaSource, _signal?: AbortSignal) => ({ bytes: encodePng({ w: 4, h: 4, data: new Uint8Array(16) }), mimeType: 'image/png' }))
  /** Pictures pushed to the glasses, by container. */
  const pushed = vi.fn(async (_update: { containerID?: number; imageData?: unknown }) => 0)
  /** Every page layout the glasses were given. */
  const pages: Array<{ imageObject?: Array<{ width?: number; height?: number; xPosition?: number; yPosition?: number; containerID?: number }>; menuObject?: { menuItems?: Array<{ itemID?: number; itemName?: string }> } }> = []
  const sendVoice = vi.fn(async (_thread: { id: string }, _wav: Uint8Array, _prompt: string, _photo?: { name: string; mimeType: string; bytes: Uint8Array }) => {})
  /** New threads, by the machine that launched them, with the settings each launch was given. */
  const launch = vi.fn(async (_machineId: string, _input: { settings: { projectId: string; model: string; runtimeMode: string }; text?: string; photo?: { mimeType: string } }) => 'new-thread')
  const makeMachine = (id: string, label: string, projects: { id: string; title: string }[]) => lenient({
    id,
    record: { id, label },
    /** The pairing: re-pairing replaces the session, which a test does by assigning a new one. */
    session: { origin: `https://${id}.example`, accessToken: `token-${id}`, expiresAt: Number.MAX_SAFE_INTEGER, scope: '' },
    thread: (threadId: string) => (id === 'm1' ? threads.get(threadId) : undefined),
    openThread: (threadId: string, onLive: (live: ThreadLive) => void) => {
      const messages = id === 'm1' ? chats[threadId] : undefined
      if (messages) queueMicrotask(() => onLive({ ...emptyLive(), sequence: 1, messages }))
      return { close() {} }
    },
    media: (threadId: string, source: MediaSource, signal?: AbortSignal) => media(id, threadId, source, signal),
    projects: () => projects,
    config: () => configs[id] ?? Promise.reject(new Error('offline')),
    sendVoice,
    launch: (input: { settings: { projectId: string; model: string; runtimeMode: string }; text?: string; photo?: { mimeType: string } }) => launch(id, input),
  })
  /** A machine's server config; by default the server will not say (offline). */
  const configs: Record<string, Promise<ServerConfig> | undefined> = {}
  const machine = makeMachine('m1', 'Box', [{ id: 'p1', title: 'Project One' }])
  const machine2 = makeMachine('m2', 'Other box', [{ id: 'p2', title: 'Project Two' }])
  /** A machine whose project list is empty (not loaded yet). */
  const machine3 = makeMachine('m3', 'Fresh box', [])
  const machines: Record<string, typeof machine> = { m1: machine, m2: machine2, m3: machine3 }
  let handler: (event: EvenHubEvent) => void = () => {}
  const bridge = lenient({
    onEvenHubEvent: (fn: (event: EvenHubEvent) => void) => { handler = fn; return () => {} },
    createStartUpPageContainer: async (page: (typeof pages)[number]) => { pages.push(page); return 0 },
    rebuildPageContainer: async (page: (typeof pages)[number]) => { pages.push(page); return true },
    textContainerUpgrade: async () => true,
    updateImageRawData: pushed,
    shutDownPageContainer: async () => true,
    audioControl: async () => true,
  })
  let openHandler: OpenHandler = () => false
  /** What the phone page is asked to show (Snap & Ask's camera prompt). */
  const phone: { prompt: string | null } = { prompt: null }
  let subscriber: (state: FleetState) => void = () => {}
  const state: FleetState = {
    phase: 'ready',
    machines: [{ id: 'm1', label: 'Box', host: 'box', link: 'live', error: null, canOperate: true, threadCount: 2 }],
    defaultMachineId: 'm1',
    threads: [...threads.values()],
    others: [],
    settings: { ...DEFAULT_SETTINGS, sendDelay },
    notice: null,
    serverTheme: null,
    syncing: false,
  }
  const fleet = lenient({
    state,
    machine: (id: string | null | undefined) => (id ? machines[id] : undefined),
    get defaultMachine() { return machines[state.defaultMachineId ?? ''] },
    subscribe: (fn: (state: FleetState) => void) => { subscriber = fn; return () => {} },
    setOpenHandler: (fn: OpenHandler) => { openHandler = fn },
    setPhonePrompt: (text: string | null) => { phone.prompt = text },
    updateSettings: (patch: Partial<FleetState['settings']>) => saveSettings(patch),
    setDefaultMachine: async (id: string) => { state.defaultMachineId = id },
  }) as unknown as Fleet
  /** Saving settings resolves at once unless a test holds it to act during the save. */
  let saveSettings = async (patch: Partial<FleetState['settings']>) => { state.settings = { ...state.settings, ...patch } }
  const store = { get: async () => null, set: async () => {} }
  const controller = new GlassesController(sdk, bridge as never, fleet, store)
  const peek = controller as unknown as {
    notice: string; hold: unknown; current: PinnedThread | null; screen: string; page: string
    statusRow(busy: boolean): { text: string }
    openCompose(kind: 'thread' | 'page'): Promise<void>
    switchPage(page: string): Promise<void>
    refresh(): Promise<void>
    /** What each text slot on the glasses last showed. */
    sent: Map<string, string>
    decodeImage: (bytes: Uint8Array, mime: string, box: { w: number; h: number }) => Promise<{ w: number; h: number; data: Uint8Array }> // RGBA
  }

  const send = async (event: EvenHubEvent) => { handler(event); await vi.advanceTimersByTimeAsync(0) }
  const input = {
    tap: () => send({ textEvent: {} } as EvenHubEvent), // eventType 0 (CLICK) is omitted on the wire
    longPress: () => send({ sysEvent: { eventType: T.LONG_PRESS_EVENT } } as EvenHubEvent),
    release: () => send({ sysEvent: { eventType: T.LONG_PRESS_RELEASE_EVENT } } as EvenHubEvent),
    doubleTap: () => send({ sysEvent: { eventType: T.DOUBLE_CLICK_EVENT } } as EvenHubEvent),
    swipe: () => send({ textEvent: { eventType: T.SCROLL_BOTTOM_EVENT } } as EvenHubEvent),
    swipeUp: () => send({ textEvent: { eventType: T.SCROLL_TOP_EVENT } } as EvenHubEvent),
    foregroundExit: () => send({ sysEvent: { eventType: T.FOREGROUND_EXIT_EVENT } } as EvenHubEvent),
    foregroundEnter: () => send({ sysEvent: { eventType: T.FOREGROUND_ENTER_EVENT } } as EvenHubEvent),
    menu: (itemID: number) => send({ menuItemClickEvent: { itemID } } as EvenHubEvent),
    audio: () => send({ audioEvent: { audioPcm: speech() } } as EvenHubEvent),
  }
  return {
    controller, peek, threads, sendVoice, launch, input, send, state, configs, chats, media, pushed, pages, machines, phone, bridge,
    /** The fleet announces a change (a pairing added, replaced or removed). */
    emit: () => { subscriber(state); return vi.advanceTimersByTimeAsync(0) },
    /** Pairs the second machine too, so the compose screen offers a machine picker. */
    pairSecond() {
      state.machines = [...state.machines, { id: 'm2', label: 'Other box', host: 'other', link: 'live', error: null, canOperate: true, threadCount: 0 }]
    },
    holdSettingsSave(during: () => Promise<void>) {
      const save = saveSettings
      saveSettings = async patch => { await during(); await save(patch) }
    },
    start: () => controller.start(),
    openFromPhone: (threadId: string) => openHandler('m1', threadId),
    /** Hold, speak, release: the grace period starts. */
    async record() {
      await input.longPress()
      await input.audio()
      await input.release()
    },
  }
}

describe('voice send grace period, through the controller', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('without any input, the countdown sends once to the thread it was recorded in', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await g.record()
    expect(g.peek.hold).not.toBeNull()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][0].id).toBe('a')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
  })

  it('tap, then hold, cancels even when the hold lands after the 3 s deadline: nothing is uploaded', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await g.record()
    await vi.advanceTimersByTimeAsync(800)
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(4000) // past where the 3 s countdown would have ended
    expect(g.sendVoice).not.toHaveBeenCalled()
    await g.input.longPress()
    expect(g.peek.hold).toBeNull()
    expect(g.peek.notice).toBe('Cancelled. Nothing was sent.')
    await vi.advanceTimersByTimeAsync(WAIT_LIMIT_SECONDS * 2000)
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('Cancel voice send in the menu works however long the menu takes, after the tap that opened it', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await g.record()
    await vi.advanceTimersByTimeAsync(500)
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(3000) // the hold, and the menu appearing, outlast the 3 s countdown
    await g.input.foregroundExit() // the Even menu opens
    await vi.advanceTimersByTimeAsync(20_000)
    await g.input.foregroundEnter()
    await g.input.menu(MENU_CANCEL_SEND)
    expect(g.peek.notice).toBe('Cancelled. Nothing was sent.')
    await vi.advanceTimersByTimeAsync(WAIT_LIMIT_SECONDS * 2000)
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('while waiting, the hint offers a plain hold to cancel, and a swipe sends', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await g.record()
    await g.input.tap()
    expect(g.peek.statusRow(false).text).toBe('● waiting · swipe: send · hold: cancel')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(g.sendVoice).not.toHaveBeenCalled()
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
  })

  it('a stray tap with nothing after it discards the message at the wait limit, once, and frees the touchpad', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await g.record()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(WAIT_LIMIT_SECONDS * 1000 - 500)
    expect(g.peek.hold).not.toBeNull()
    await vi.advanceTimersByTimeAsync(1000)
    expect(g.peek.hold).toBeNull()
    expect(g.peek.notice).toBe('Voice message discarded (no action).')
    // The menu's Cancel arriving just after stays quiet rather than saying "Nothing to cancel."
    await g.input.menu(MENU_CANCEL_SEND)
    expect(g.peek.notice).toBe('Voice message discarded (no action).')
    // The swipe after expiry is an ordinary scroll, not a late send.
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(WAIT_LIMIT_SECONDS * 2000)
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('opening another thread from the phone while the message waits does not redirect it', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await g.record()
    await g.input.tap()
    expect(await g.openFromPhone('b')).toBe(true)
    expect(g.peek.current?.id).toBe('b')
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][0].id).toBe('a')
    expect(g.peek.notice).toBe('● sent to Thread A')
  })

  it('also when the countdown runs out on its own after switching threads', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await g.record()
    await g.openFromPhone('b')
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][0].id).toBe('a')
  })

  it('a thread missing from the thread list (filtered, not deleted) still gets the message', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await g.record()
    await g.input.tap()
    await g.openFromPhone('b')
    g.threads.delete('a') // e.g. a reconnect brought back a filtered list
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][0].id).toBe('a')
    expect(g.peek.notice).toBe('● sent to Thread A')
  })

  it('if the server rejects the send because the thread is gone, that is shown', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await g.record()
    g.threads.delete('a')
    g.sendVoice.mockRejectedValueOnce(new Error('Thread not found.'))
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.peek.notice).toBe('Thread not found.')
  })
})

describe('a voice message to a page', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const page = { id: 'thread:m1:a' as const, machineId: 'm1', threadId: 'a', title: 'Page A', updates: 'timer' as const }
  const onPage = async () => {
    const g = setup()
    g.state.settings = { ...g.state.settings, threadPages: [page], pages: [...g.state.settings.pages, page.id] }
    await g.start()
    await g.peek.switchPage(page.id)
    return g
  }

  it('is discarded with a notice if the page is removed while it waits', async () => {
    const g = await onPage()
    await g.record()
    await g.input.tap()
    g.state.settings = { ...g.state.settings, threadPages: [], pages: g.state.settings.pages.filter(p => p !== page.id) }
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.sendVoice).not.toHaveBeenCalled()
    expect(g.peek.notice).toBe('Voice message discarded: its page was removed.')
  })

  it('the discard notice is visible on Pinned after the fleet drops the page', async () => {
    const g = await onPage()
    await g.record()
    await g.input.tap()
    g.state.settings = { ...g.state.settings, threadPages: [], pages: g.state.settings.pages.filter(p => p !== page.id) }
    await g.peek.switchPage(g.state.settings.pages[0])
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    await g.peek.refresh()
    expect(g.sendVoice).not.toHaveBeenCalled()
    expect([...g.peek.sent.values()].join(' | ')).toContain('Voice message discarded: its page was removed.')
  })

  it('still goes to the page\'s thread when that thread is missing from the thread list', async () => {
    const g = await onPage()
    await g.record()
    g.threads.delete('a')
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][0].id).toBe('a')
    expect(g.peek.notice).toBe('● sent, the page will update')
  })
})

describe('a new thread from the compose screen keeps what was set when the recording stopped', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const launchSettings = { projectId: 'p1', model: 'model-one', runtimeMode: 'approval-required' as const }

  it('changing project and machine during the grace period still launches on the captured machine and project', async () => {
    const g = setup()
    g.state.settings = { ...g.state.settings, ...launchSettings }
    await g.start()
    await g.peek.openCompose('thread')
    await g.record()
    // On the phone, mid-countdown: another machine, its project, another model and runtime mode.
    g.state.defaultMachineId = 'm2'
    g.state.settings = { ...g.state.settings, projectId: 'p2', model: 'model-two', runtimeMode: 'full-access' }
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.launch).toHaveBeenCalledTimes(1)
    const [machineId, input] = g.launch.mock.calls[0]
    expect(machineId).toBe('m1')
    expect(input.settings).toMatchObject(launchSettings)
    expect(g.peek.current).toMatchObject({ machineId: 'm1', id: 'new-thread', project: 'Project One' })
  })

  it('the compose screen shows the captured machine, project and model until the send settles', async () => {
    const g = setup()
    g.state.settings = { ...g.state.settings, ...launchSettings }
    await g.start()
    await g.peek.openCompose('thread')
    expect(g.peek.sent.get('body')).toContain('Project < Project One >')
    await g.record()
    await g.input.tap()
    g.state.defaultMachineId = 'm2'
    g.state.settings = { ...g.state.settings, projectId: 'p2', model: 'model-two' }
    await g.peek.refresh()
    expect(g.peek.sent.get('body')).toContain('Project One')
    expect(g.peek.sent.get('body')).toContain('model-one')
    // Cancelled: the screen follows the phone again.
    await g.input.longPress()
    await vi.advanceTimersByTimeAsync(0)
    await g.peek.refresh()
    expect(g.peek.sent.get('body')).toContain('Project Two')
    expect(g.peek.sent.get('body')).toContain('model-two')
    expect(g.launch).not.toHaveBeenCalled()
  })

  it('also after a tap stops the countdown and the message waits for a swipe', async () => {
    const g = setup()
    g.state.settings = { ...g.state.settings, ...launchSettings }
    await g.start()
    await g.peek.openCompose('page')
    await g.record()
    await g.input.tap()
    g.state.settings = { ...g.state.settings, projectId: 'p2', model: 'model-two' }
    await vi.advanceTimersByTimeAsync(20_000)
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.launch).toHaveBeenCalledTimes(1)
    expect(g.launch.mock.calls[0][0]).toBe('m1')
    expect(g.launch.mock.calls[0][1].settings).toMatchObject(launchSettings)
  })

  it('a thread opened from the phone while the new page is being saved is not replaced by the page', async () => {
    const g = setup()
    await g.start()
    await g.peek.openCompose('page')
    let opened: boolean | undefined
    g.holdSettingsSave(async () => {
      opened = await g.openFromPhone('b')
    })
    await g.record()
    await vi.advanceTimersByTimeAsync(3000)
    await vi.advanceTimersByTimeAsync(0)
    expect(g.launch).toHaveBeenCalledTimes(1)
    expect(g.state.settings.pages).toContain('thread:m1:new-thread')
    // The send still owns the glasses: the phone is told they are busy rather than having its thread
    // opened and then swapped for the page.
    expect(opened).toBe(false)
    expect(g.peek.screen).toBe('list')
    expect(g.peek.page).toBe('thread:m1:new-thread')
  })

  it('leaving the compose screen on the glasses during the page save is not overridden either', async () => {
    const g = setup()
    await g.start()
    await g.peek.openCompose('page')
    const before = g.peek.page
    g.holdSettingsSave(async () => {
      void g.input.doubleTap() // back to the list (the event handler acts synchronously)
      await g.peek.openCompose('thread') // and into a fresh compose screen
    })
    await g.record()
    await vi.advanceTimersByTimeAsync(3000)
    await vi.advanceTimersByTimeAsync(0)
    expect(g.launch).toHaveBeenCalledTimes(1)
    expect(g.peek.screen).toBe('compose')
    expect(g.peek.page).toBe(before)
    expect(g.peek.notice).toBe('● page started')
  })
})

describe('picking the machine and project on the compose screen, with a held voice send', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const config = (instanceId: string, slugs: string[], fallback: string): Promise<ServerConfig> => Promise.resolve({
    models: slugs.map(slug => ({ instanceId, provider: instanceId, slug, name: slug })),
    defaultModel: { instanceId, model: fallback },
    defaultRuntimeMode: null, defaultTheme: '', defaultAppearance: '',
  })

  it('a swipe while the send is held sends it, and does not change the machine first', async () => {
    const g = setup()
    g.pairSecond()
    g.state.settings = { ...g.state.settings, projectId: 'p1' }
    await g.start()
    await g.peek.openCompose('thread')
    await g.record()
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.state.defaultMachineId).toBe('m1')
    expect(g.launch).toHaveBeenCalledTimes(1)
    expect(g.launch.mock.calls[0][0]).toBe('m1')
    expect(g.launch.mock.calls[0][1].settings.projectId).toBe('p1')
  })

  it('a tap that stops the countdown does not switch the Machine/Project row, and a later swipe sends', async () => {
    const g = setup()
    g.pairSecond()
    await g.start()
    await g.peek.openCompose('thread')
    expect(g.peek.sent.get('body')).toContain('Machine < Box >')
    await g.record()
    await g.input.tap() // stops the clock; must not move the swipe to the Project row
    await g.peek.refresh()
    expect(g.peek.sent.get('body')).toContain('Machine < Box >')
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.launch).toHaveBeenCalledTimes(1)
    expect(g.state.defaultMachineId).toBe('m1')
  })

  it('while the send is in flight, swipes and taps on the compose screen change nothing', async () => {
    const g = setup(0) // no grace period: straight to sending
    g.pairSecond()
    let finish: () => void = () => {}
    g.launch.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve('new-thread') }))
    await g.start()
    await g.peek.openCompose('thread')
    await g.record()
    expect(g.launch).toHaveBeenCalledTimes(1)
    await g.input.tap()
    await g.input.swipe()
    expect(g.state.defaultMachineId).toBe('m1')
    expect(g.state.settings.projectId).toBe(DEFAULT_SETTINGS.projectId)
    finish()
    await vi.advanceTimersByTimeAsync(0)
  })

  it('a swipe picks the machine, and the new thread launches there with no project if the saved one is elsewhere', async () => {
    const g = setup()
    g.pairSecond()
    g.state.settings = { ...g.state.settings, projectId: 'p1' }
    await g.start()
    await g.peek.openCompose('thread')
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.state.defaultMachineId).toBe('m2')
    expect(g.peek.sent.get('body')).toContain('Machine < Other box >')
    expect(g.peek.sent.get('body')).toContain('No project')
    await g.record()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.launch).toHaveBeenCalledTimes(1)
    expect(g.launch.mock.calls[0][0]).toBe('m2')
    expect(g.launch.mock.calls[0][1].settings.projectId).toBe('scratch')
  })

  it('a machine with an empty project list still uses the saved project (its list may not be loaded yet)', async () => {
    const g = setup()
    g.state.settings = { ...g.state.settings, projectId: 'p-unlisted' }
    g.state.defaultMachineId = 'm3'
    await g.start()
    await g.peek.openCompose('thread')
    expect(g.peek.sent.get('body')).toContain('Project < Project >') // the fallback label, not "No project"
    await g.record()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.launch).toHaveBeenCalledTimes(1)
    expect(g.launch.mock.calls[0][0]).toBe('m3')
    expect(g.launch.mock.calls[0][1].settings.projectId).toBe('p-unlisted')
  })

  it('a machine that lists its projects but not the saved one launches with no project, normalized before the hold', async () => {
    const g = setup()
    g.state.settings = { ...g.state.settings, projectId: 'p-unlisted' }
    await g.start()
    await g.peek.openCompose('thread')
    expect(g.peek.sent.get('body')).toContain('No project')
    await g.record()
    // The phone picking a listed project mid-countdown does not change the captured destination.
    g.state.settings = { ...g.state.settings, projectId: 'p1' }
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.launch.mock.calls[0][1].settings.projectId).toBe('scratch')
  })

  it('a saved model from the first machine does not leak to a machine that does not offer it', async () => {
    const g = setup()
    g.pairSecond()
    g.configs.m1 = config('codex', ['model-one'], 'model-one')
    g.configs.m2 = config('claude', ['model-two'], 'model-two-default')
    g.state.settings = { ...g.state.settings, instanceId: 'codex', model: 'model-one' }
    await g.start()
    await g.peek.openCompose('thread')
    await vi.advanceTimersByTimeAsync(0)
    expect(g.peek.sent.get('body')).toContain('model-one')
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.peek.sent.get('body')).toContain('model-two-default')
    await g.record()
    // The phone changing the saved model during the countdown does not reach the captured send either.
    g.state.settings = { ...g.state.settings, instanceId: 'claude', model: 'model-two' }
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.launch).toHaveBeenCalledTimes(1)
    expect(g.launch.mock.calls[0][0]).toBe('m2')
    expect(g.launch.mock.calls[0][1].settings).toMatchObject({ model: '' })
  })

  it('a saved model the chosen machine does offer is kept', async () => {
    const g = setup()
    g.pairSecond()
    g.configs.m2 = config('codex', ['model-one'], 'other')
    g.state.settings = { ...g.state.settings, instanceId: 'codex', model: 'model-one' }
    await g.start()
    await g.peek.openCompose('thread')
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    await g.record()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.launch.mock.calls[0][0]).toBe('m2')
    expect(g.launch.mock.calls[0][1].settings).toMatchObject({ model: 'model-one' })
  })

  it('after switching machines, a saved model is dropped when that machine will not list its models', async () => {
    const g = setup()
    g.pairSecond()
    g.state.settings = { ...g.state.settings, instanceId: 'codex', model: 'model-one' }
    await g.start()
    await g.peek.openCompose('thread')
    await g.input.swipe() // to m2, whose config is offline
    await vi.advanceTimersByTimeAsync(0)
    await g.record()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.launch.mock.calls[0][0]).toBe('m2')
    expect(g.launch.mock.calls[0][1].settings).toMatchObject({ model: '' })
  })

  it('a tap switches to the Project row, and a swipe there steps through No project and the projects', async () => {
    const g = setup()
    g.pairSecond()
    g.state.settings = { ...g.state.settings, projectId: 'scratch' }
    await g.start()
    await g.peek.openCompose('thread')
    await g.input.tap()
    expect(g.peek.sent.get('body')).toContain('Project < No project >')
    await g.input.swipe()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.state.settings.projectId).toBe('p1')
    expect(g.state.defaultMachineId).toBe('m1')
  })
})

describe('pictures in a thread', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const at = '2026-12-05T10:00:00.000Z'
  const reply = (text: string, attachments?: ThreadMessage['attachments']): ThreadMessage => ({ id: `m-${text.length}`, role: 'assistant', text, streaming: false, createdAt: at, attachments })
  /** Stands in for the WebView's image decoder: an opaque grey ramp (a "photo") the size the picture would be drawn at. */
  const fakeDecode = async (_bytes: Uint8Array, _mime: string, box: { w: number; h: number }) => {
    const w = Math.min(box.w, 400)
    const h = Math.min(box.h, 200)
    return { w, h, data: Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : (Math.floor(i / 4) % w) * 255 / w)) }
  }

  async function openWithPicture(messages: ThreadMessage[]) {
    const g = setup()
    g.chats.a = messages
    g.peek.decodeImage = fakeDecode
    await g.start()
    await g.openFromPhone('a')
    await vi.advanceTimersByTimeAsync(400)
    return g
  }

  it('shows an ▣ image line, and a tap fetches it on demand and pushes the tiles', async () => {
    const g = await openWithPicture([reply('Here is the chart.', [{ type: 'image', id: 'att-1', name: 'chart.png', mimeType: 'image/png', sizeBytes: 900 }])])
    expect(g.peek.sent.get('body')).toContain('▣ image: chart.png')
    expect(g.peek.statusRow(false).text).toContain('tap: view image')
    expect(g.media).not.toHaveBeenCalled() // nothing is downloaded until asked

    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.screen).toBe('media')
    expect(g.media).toHaveBeenCalledTimes(1)
    expect(g.media.mock.calls[0][2]).toMatchObject({ type: 'attachment', id: 'att-1' })
    // A 400 x 200 picture fits the 576 x 257 area as 2 x 2 tiles, each within one 288 x 144 container.
    const page = g.pages.at(-1)!
    expect(page.imageObject?.length).toBe(4)
    for (const tile of page.imageObject!) {
      expect(tile.width).toBeLessThanOrEqual(288)
      expect(tile.height).toBeLessThanOrEqual(144)
      expect(tile.width).toBeGreaterThanOrEqual(20)
    }
    expect(g.pushed).toHaveBeenCalledTimes(4)
    expect(new Set(g.pushed.mock.calls.map(c => c[0].containerID)).size).toBe(4)
    expect(g.peek.sent.get('head')).toContain('chart.png')

    await g.input.doubleTap()
    expect(g.peek.screen).toBe('thread')
    expect(g.peek.sent.get('body')).toContain('▣ image: chart.png')
  })

  it('the menu on a picture redraws it as another kind or inverted, from the kept pixels', async () => {
    const g = await openWithPicture([reply('Chart', [{ type: 'image', id: 'att-1', name: 'chart.png', mimeType: 'image/png' }])])
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    const menuOf = () => (g.pages.at(-1)?.menuObject?.menuItems ?? []).map(i => [i.itemID, i.itemName] as const)
    // The fake decoder's ramp is detected as a photo.
    expect(menuOf().map(([, name]) => name)).toEqual(['● Auto (photo)', 'Diagram', 'Screenshot', 'Photo', 'Invert: off', 'Regions', 'Ask about it', 'Read text', 'Generate picture'])
    expect(g.peek.sent.get('side')).toContain('photo')
    expect(g.pushed).toHaveBeenCalledTimes(4)
    const id = (name: string) => menuOf().find(([, n]) => n?.endsWith(name))![0]!

    await g.input.menu(id('Diagram'))
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.sent.get('side')).toContain('diagram')
    expect(menuOf().map(([, name]) => name)).toContain('● Diagram')
    expect(g.pushed).toHaveBeenCalledTimes(8) // the new drawing's four tiles
    await g.input.menu(id('Invert: off'))
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.sent.get('side')).toContain('diagram inv')
    expect(menuOf().map(([, name]) => name)).toContain('Invert: on')
    expect(g.pushed).toHaveBeenCalledTimes(12)
    expect(g.media).toHaveBeenCalledTimes(1) // never downloaded again

    // Going back and reopening keeps the automatic drawing in the cache; the choice was for that viewing.
    await g.input.doubleTap()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.sent.get('side')).toContain('photo')
    expect(g.media).toHaveBeenCalledTimes(1)
  })

  it('picture menu items do nothing away from a picture', async () => {
    const g = await openWithPicture([reply('Chart', [{ type: 'image', id: 'att-1', name: 'chart.png', mimeType: 'image/png' }])])
    await g.input.menu(61)
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.screen).toBe('thread')
    expect(g.pushed).not.toHaveBeenCalled()
  })

  it('reopening the same picture uses the cached copy: no second download', async () => {
    const g = await openWithPicture([reply('Chart', [{ type: 'image', id: 'att-1', name: 'chart.png', mimeType: 'image/png' }])])
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    await g.input.doubleTap()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.screen).toBe('media')
    expect(g.media).toHaveBeenCalledTimes(1)
  })

  it('swiping through pictures only downloads the one you stop on', async () => {
    const g = await openWithPicture([
      reply('three charts ![one](/tmp/one.png) ![two](/tmp/two.png)', [{ type: 'image', id: 'att-3', name: 'three.png', mimeType: 'image/png' }]),
    ])
    let release: () => void = () => {}
    g.media.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ bytes: new Uint8Array(4), mimeType: 'image/png' }) }))
    await g.input.menu(15) // View newest image: the attachment, 3/3
    expect(g.peek.sent.get('side')).toContain('3/3')
    await g.input.swipe() // already the newest: stays
    // Swipe back twice while the first download is still running.
    await g.input.swipeUp()
    await g.input.swipeUp()
    release()
    await vi.advanceTimersByTimeAsync(400)
    // att-3 (in flight, aborted by the swipe) and then only the one landed on, "one"; "two" was swiped past.
    expect(g.media).toHaveBeenCalledTimes(2)
    expect(g.media.mock.calls[1][2]).toEqual({ type: 'path', path: '/tmp/one.png' })
    expect(g.peek.sent.get('side')).toContain('1/3')
  })

  it('a long hint gives way, so a notice on a picture keeps half the header', async () => {
    const g = await openWithPicture([
      reply('three charts ![one](/tmp/one.png) ![two](/tmp/two.png)', [{ type: 'image', id: 'att-3', name: 'three.png', mimeType: 'image/png' }]),
    ])
    await g.input.menu(15) // View newest image
    await vi.advanceTimersByTimeAsync(400)
    const side = g.peek.sent.get('side') ?? ''
    expect(side).toContain('3/3')
    expect(textWidth(side.trim())).toBeLessThanOrEqual(288)
    await (g.controller as unknown as { showNotice(message: string, ms: number): Promise<void> }).showNotice('Stopped waiting. Anything already asked keeps going in T3.', 3500)
    expect(g.peek.sent.get('head')).toContain('Stopped waiting. Anything')
  })

  it('a link to another site is listed but never fetched', async () => {
    const g = await openWithPicture([reply('see ![logo](https://cdn.example/logo.png)')])
    expect(g.peek.sent.get('body')).toContain('▣ image (link, open on phone): logo')
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.media).not.toHaveBeenCalled()
    expect(g.peek.sent.get('body')).toContain('another site')
  })

  it('an HTML render shows as a text outline', async () => {
    const g = await openWithPicture([reply('Rendered the report.', [{ type: 'file', id: 'att-h', name: 'report.html', mimeType: 'text/html' }])])
    g.media.mockResolvedValueOnce({ bytes: new TextEncoder().encode('<!doctype html><title>Q3</title><h2>Revenue</h2><p>Up 12%</p><script>evil()</script>'), mimeType: 'text/html' })
    expect(g.peek.sent.get('body')).toContain('▣ HTML: report.html')
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.sent.get('body')).toContain('# Revenue')
    expect(g.peek.sent.get('body')).toContain('Up 12%')
    expect(g.peek.sent.get('body')).not.toContain('evil')
    expect(g.pushed).not.toHaveBeenCalled()
  })

  it('an HTML page with no readable text says to open it on the phone', async () => {
    const g = await openWithPicture([reply('Canvas app', [{ type: 'file', id: 'att-c', name: 'app.html', mimeType: 'text/html' }])])
    g.media.mockResolvedValueOnce({ bytes: new TextEncoder().encode('<html><body><canvas></canvas><script>draw()</script></body></html>'), mimeType: 'text/html' })
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.sent.get('body')).toContain('HTML embed — open on phone')
  })

  it('a failed download says why, and a tap tries again', async () => {
    const g = await openWithPicture([reply('Chart', [{ type: 'image', id: 'att-1', name: 'chart.png', mimeType: 'image/png' }])])
    g.media.mockRejectedValueOnce(new Error('The file is gone or the link expired.'))
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.sent.get('body')).toContain('link expired')
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.media).toHaveBeenCalledTimes(2)
    expect(g.pushed).toHaveBeenCalled()
  })

  const chart = () => [reply('Chart', [{ type: 'image', id: 'att-1', name: 'chart.png', mimeType: 'image/png' }])]
  const lastPage = (g: ReturnType<typeof setup>) => g.pages.at(-1)!

  it('during a send countdown the picture does not open, so a swipe cannot become "send now"', async () => {
    const g = await openWithPicture(chart())
    await g.record()
    expect(g.peek.hold).not.toBeNull()
    await g.input.menu(15) // View newest image
    expect(g.peek.screen).toBe('thread')
    expect(g.media).not.toHaveBeenCalled()
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('a swipe on a picture is never taken as "send now", however the countdown started', async () => {
    const g = await openWithPicture(chart())
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.screen).toBe('media')
    // Force the state the guard protects against: a countdown running while a picture is up.
    const sendNow = vi.fn()
    ;(g.peek as unknown as { hold: unknown }).hold = { sendNow, wait() {}, cancel() {}, pause() {}, resume() {} }
    await g.input.swipe()
    await g.input.swipeUp()
    expect(sendNow).not.toHaveBeenCalled()
    expect(g.peek.screen).toBe('media')
    ;(g.peek as unknown as { hold: unknown }).hold = null
  })

  it('the same attachment id in another thread is downloaded for that thread, not served from the cache', async () => {
    const g = setup()
    g.chats.a = chart()
    g.chats.b = chart() // same message id and attachment id, different thread
    g.peek.decodeImage = fakeDecode
    await g.start()
    await g.openFromPhone('a')
    await vi.advanceTimersByTimeAsync(400)
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    await g.input.doubleTap()
    await g.openFromPhone('b')
    await vi.advanceTimersByTimeAsync(400)
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.media).toHaveBeenCalledTimes(2)
    expect(g.media.mock.calls.map(c => c[1])).toEqual(['a', 'b'])
  })

  it('re-pairing the machine empties the cache: the picture is downloaded again', async () => {
    const g = await openWithPicture(chart())
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    await g.input.doubleTap()
    const m1 = g.machines.m1 as unknown as { session: { accessToken: string } }
    m1.session = { ...m1.session, accessToken: 'a-new-pairing' }
    await g.emit()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.screen).toBe('media')
    expect(g.media).toHaveBeenCalledTimes(2)
  })

  it('unpairing while a picture is up closes it', async () => {
    const g = await openWithPicture(chart())
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    const machines = g.machines as Record<string, unknown>
    delete machines.m1
    await g.emit()
    expect(g.peek.screen).not.toBe('media')
  })

  it('pairing or unpairing another machine leaves the picture loading', async () => {
    const g = await openWithPicture(chart())
    let signal: AbortSignal | undefined
    let release: (() => void) | undefined
    g.media.mockImplementationOnce((_m, _t, _s, s) => { signal = s; return new Promise(resolve => { release = () => resolve({ bytes: encodePng({ w: 4, h: 4, data: new Uint8Array(16) }), mimeType: 'image/png' }) }) })
    await g.input.tap()
    g.pairSecond()
    await g.emit()
    g.state.machines = g.state.machines.filter(m => m.id !== 'm2')
    await g.emit()
    expect(signal?.aborted).toBe(false)
    expect(g.peek.screen).toBe('media')
    release?.()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.pushed).toHaveBeenCalled()
  })

  it('unpairing the machine a picture is from closes it with a notice', async () => {
    const g = await openWithPicture(chart())
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    const machines = g.machines as Record<string, unknown>
    delete machines.m1
    await g.emit()
    expect(g.peek.screen).not.toBe('media')
    expect(g.peek.notice).toMatch(/unpaired/i)
  })

  it('a stalled download gives up at the deadline, and a tap tries again', async () => {
    const g = await openWithPicture(chart())
    g.media.mockImplementationOnce(() => new Promise(() => {}))
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(g.peek.sent.get('body')).toContain('took too long')
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.media).toHaveBeenCalledTimes(2)
    expect(g.pushed).toHaveBeenCalled()
  })

  it('going back aborts the download in flight', async () => {
    const g = await openWithPicture(chart())
    let signal: AbortSignal | undefined
    g.media.mockImplementationOnce((_m, _t, _s, s) => { signal = s; return new Promise(() => {}) })
    await g.input.tap()
    expect(signal?.aborted).toBe(false)
    await g.input.doubleTap()
    expect(signal?.aborted).toBe(true)
  })

  it('tiles for a picture that is no longer showing stop going out', async () => {
    const g = await openWithPicture(chart())
    g.pushed.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(0), 1000)))
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.pushed).toHaveBeenCalledTimes(1) // the first of four tiles is going out
    await g.input.doubleTap()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(g.peek.screen).toBe('thread')
    expect(g.pushed).toHaveBeenCalledTimes(1)
  })

  it('a tile the glasses refuse clears the partial picture and shows an error; a tap redraws it', async () => {
    const g = await openWithPicture(chart())
    g.pushed.mockResolvedValueOnce(0).mockResolvedValueOnce(3) // 3 = sendFailed
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.pushed).toHaveBeenCalledTimes(2) // stops at the failure
    expect(g.peek.sent.get('body')).toContain('did not take the picture')
    expect(lastPage(g).imageObject).toBeUndefined() // the error page has no picture containers
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.media).toHaveBeenCalledTimes(1) // redrawn from the cached copy
    expect(lastPage(g).imageObject?.length).toBe(4)
    expect(g.pushed).toHaveBeenCalledTimes(6)
  })

  it('downloads from the paired server: signs with assets.createUrl, fetches that path on its origin only', async () => {
    const g = await openWithPicture(chart())
    const session = { origin: 'https://mac.tail.ts.net', accessToken: 'secret', expiresAt: Number.MAX_SAFE_INTEGER, scope: '' }
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(encodePng({ w: 4, h: 4, data: new Uint8Array(16) }) as BodyInit, { headers: { 'content-type': 'image/png' } }))
    const net = { fetch, WebSocket: class {}, inEven: false } as unknown as Net
    const m1 = g.machines.m1 as unknown as { media: (threadId: string, source: MediaSource, signal?: AbortSignal) => unknown }
    m1.media = (threadId, source, signal) => fetchMedia(net, session, threadId, source, undefined, signal)
    rpcCall.mockReset()
    rpcCall.mockResolvedValueOnce({ relativeUrl: '/api/assets/tok.sig/chart.png' })
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(rpcCall).toHaveBeenCalledWith(net, session, 'assets.createUrl', { resource: expect.objectContaining({ _tag: 'attachment', attachmentId: 'att-1' }) })
    expect(fetch.mock.calls.map(c => c[0])).toEqual(['https://mac.tail.ts.net/api/assets/tok.sig/chart.png'])
    expect(JSON.stringify(fetch.mock.calls[0][1])).not.toContain('secret')
    expect(lastPage(g).imageObject?.length).toBe(4)

    // A signed link to anywhere else is not fetched, and the message never shows the link.
    await g.input.doubleTap()
    const g2 = await openWithPicture([reply('Other', [{ type: 'image', id: 'att-2', name: 'x.png', mimeType: 'image/png' }])])
    const m2 = g2.machines.m1 as unknown as typeof m1
    m2.media = (threadId, source, signal) => fetchMedia(net, session, threadId, source, undefined, signal)
    rpcCall.mockResolvedValueOnce({ relativeUrl: '//evil.example/api/assets/LEAK/x.png' })
    await g2.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(g2.peek.sent.get('body')).toContain(MEDIA_ERRORS.noLink)
    expect(g2.peek.sent.get('body')).not.toContain('LEAK')
  })

  it('holding while looking at a picture does not start a recording', async () => {
    const g = await openWithPicture([reply('Chart', [{ type: 'image', id: 'att-1', name: 'chart.png', mimeType: 'image/png' }])])
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    await g.input.longPress()
    expect(g.peek.screen).toBe('media')
    expect(g.peek.statusRow(false).text).not.toContain('REC')
  })

  describe('zoom and regions', () => {
    /** The picture containers of the last page, as [x, y, w, h]. */
    const containers = (g: ReturnType<typeof setup>) => (lastPage(g).imageObject ?? []).map(c => [c.xPosition, c.yPosition, c.width, c.height])
    const zoomPeek = (g: ReturnType<typeof setup>) => (g.controller as unknown as { viewer: { zoom: { kind: string; mode?: string; view?: { step: number; cx: number; cy: number }; index?: number } | null } | null }).viewer?.zoom ?? null
    async function opened() {
      const g = await openWithPicture(chart())
      await g.input.tap()
      await vi.advanceTimersByTimeAsync(50)
      expect(g.peek.sent.get('side')).toContain('tap: zoom')
      return g
    }

    it('a tap zooms to 2x on the whole screen; taps cycle Zoom, Pan across, Pan down; swipes zoom and pan; double tap goes back to Fit, then closes', async () => {
      const g = await opened()
      const pages = g.pages.length
      expect(g.pushed).toHaveBeenCalledTimes(4)

      await g.input.tap()
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toMatchObject({ kind: 'zoom', mode: 'zoom', view: { step: 1 } })
      // No header: four containers over the whole 576 x 288 screen.
      expect(g.peek.sent.has('head')).toBe(false)
      expect(containers(g)).toEqual([[0, 0, 288, 144], [288, 0, 288, 144], [0, 144, 288, 144], [288, 144, 288, 144]])
      expect(g.pages.length).toBe(pages + 1)
      expect(g.pushed).toHaveBeenCalledTimes(8)

      // 2x is the last level the fake 400 x 200 picture offers: zooming further in changes nothing.
      await g.input.swipe()
      await vi.advanceTimersByTimeAsync(50)
      expect(g.pushed).toHaveBeenCalledTimes(8)

      // Pan across: only the tiles whose marks changed go out, and the page is not rebuilt.
      await g.input.tap()
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toMatchObject({ mode: 'panX' })
      expect(g.pages.length).toBe(pages + 1)
      const afterMode = g.pushed.mock.calls.length
      expect(afterMode).toBeGreaterThan(8)
      expect(afterMode).toBeLessThan(12)

      const centre = zoomPeek(g)!.view!.cx
      await g.input.swipe() // right, half a screen
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)!.view!.cx).toBeCloseTo(centre + 100)
      expect(g.pages.length).toBe(pages + 1)
      expect(g.pushed.mock.calls.length).toBeGreaterThan(afterMode)

      await g.input.tap()
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toMatchObject({ mode: 'panY' })
      await g.input.tap()
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toMatchObject({ mode: 'zoom' })

      // Zooming out past 2x is Fit again, with its header; a swipe there goes to the next picture again.
      await g.input.swipeUp()
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toBeNull()
      expect(g.peek.sent.get('head')).toContain('chart.png')

      await g.input.tap()
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).not.toBeNull()
      await g.input.doubleTap()
      expect(g.peek.screen).toBe('media')
      expect(zoomPeek(g)).toBeNull()
      expect(g.peek.sent.get('head')).toContain('chart.png')
      await g.input.doubleTap()
      expect(g.peek.screen).toBe('thread')
      expect(g.media).toHaveBeenCalledTimes(1) // zooming never downloads again
    })

    it('the tap of "tap, then hold" (opening the menu) does not leave the picture zoomed or change the mode', async () => {
      const g = await opened()
      await g.input.tap()
      await g.input.longPress()
      expect(zoomPeek(g)).toBeNull()

      // Zoomed: the mode change of the menu's tap is undone too.
      await g.input.tap()
      await vi.advanceTimersByTimeAsync(5000)
      await g.input.tap()
      expect(zoomPeek(g)).toMatchObject({ mode: 'panX' })
      await g.input.longPress()
      expect(zoomPeek(g)).toMatchObject({ mode: 'zoom' })

      // When no hold arrives, picking from the menu undoes that tap instead.
      await g.input.tap()
      expect(zoomPeek(g)).toMatchObject({ mode: 'panX' })
      const invert = (lastPage(g).menuObject?.menuItems ?? []).find(i => i.itemName?.startsWith('Invert'))!.itemID!
      await g.input.menu(invert)
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toMatchObject({ kind: 'zoom', mode: 'zoom' })
      expect(g.peek.sent.has('head')).toBe(false) // still zoomed, now drawn inverted
    })

    it('when the menu opens with no hold reported (the glasses leave the foreground), the tap is undone and drawn once back', async () => {
      const g = await opened()
      await g.input.tap()
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).not.toBeNull()
      const pages = g.pages.length
      await g.input.foregroundExit() // the Even menu opens
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toBeNull()
      expect(g.pages.length).toBe(pages) // nothing drawn under the menu
      await g.input.foregroundEnter() // closed without a pick
      await vi.advanceTimersByTimeAsync(50)
      expect(g.peek.sent.get('head')).toContain('chart.png')
      expect(g.pages.length).toBe(pages + 1)
    })

    /** Zoomed in, in Pan across, with every tile up. */
    async function panning() {
      const g = await opened()
      await g.input.tap()
      await vi.advanceTimersByTimeAsync(50)
      await g.input.tap()
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toMatchObject({ mode: 'panX' })
      return g
    }
    /** Each tile takes a second to reach the glasses, as over BLE. */
    const slowUploads = (g: ReturnType<typeof setup>) => g.pushed.mockImplementation(() => new Promise<number>(resolve => setTimeout(() => resolve(0), 1000)))

    it('swipes made while tiles are still going out coalesce: only the newest view is sent, without a rebuild', async () => {
      const g = await panning()
      const pages = g.pages.length
      slowUploads(g)
      const before = g.pushed.mock.calls.length
      // Right, back, and right again, all while the first tile of the first pan is on its way.
      await g.input.swipe()
      await g.input.swipeUp()
      await g.input.swipe()
      await vi.advanceTimersByTimeAsync(10_000)
      const burst = g.pushed.mock.calls.length - before
      expect(burst).toBeGreaterThan(0)
      // At most the four tiles of one view, not one view's worth per swipe.
      expect(burst).toBeLessThanOrEqual(4)
      expect(g.pages.length).toBe(pages)

      // Back, and right again once only the first tile of the move back went out: the rest of the move
      // back is dropped, and only that one tile needs to be put right.
      const settled = g.pushed.mock.calls.length
      await g.input.swipeUp()
      await vi.advanceTimersByTimeAsync(500)
      await g.input.swipe()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(g.pushed.mock.calls.length - settled).toBe(2)
      const [first, second] = g.pushed.mock.calls.slice(settled).map(([update]) => update.containerID)
      expect(second).toBe(first)
      expect(g.pages.length).toBe(pages)
    })

    it('after a pan, the tiles on the side the new part came in from go out first', async () => {
      const g = await panning()
      const before = g.pushed.mock.calls.length
      await g.input.swipe() // right: the right-hand containers (12 and 14) first
      await vi.advanceTimersByTimeAsync(50)
      const sent = g.pushed.mock.calls.slice(before).map(([update]) => update.containerID)
      expect(sent.length).toBeGreaterThanOrEqual(2)
      const right = [12, 14].filter(id => sent.includes(id))
      expect(sent.slice(0, right.length).sort()).toEqual(right)
    })

    it('if the glasses refuse a tile swapped into a container, the page is rebuilt instead, for the rest of the session', async () => {
      const g = await opened()
      await g.input.tap() // zoomed: a new page, four tiles
      await vi.advanceTimersByTimeAsync(50)
      const pages = g.pages.length
      const before = g.pushed.mock.calls.length
      g.pushed.mockResolvedValueOnce(3) // sendFailed
      await g.input.tap() // Pan across: changed tiles swapped, the first refused
      await vi.advanceTimersByTimeAsync(50)
      expect(g.pages.length).toBe(pages + 1)
      expect(g.pushed.mock.calls.length - before).toBe(1 + 4)
      // Still zoomed in, not the error screen.
      expect(zoomPeek(g)).toMatchObject({ kind: 'zoom', mode: 'panX' })
      expect(g.peek.sent.has('head')).toBe(false)

      // From now on every new view is a rebuild and all its tiles.
      const after = g.pushed.mock.calls.length
      await g.input.swipe()
      await vi.advanceTimersByTimeAsync(50)
      expect(g.pages.length).toBe(pages + 2)
      expect(g.pushed.mock.calls.length - after).toBe(4)
    })

    it('Regions in the menu steps through the picture with swipes; double tap goes back to Fit', async () => {
      const g = await opened()
      const regions = () => (lastPage(g).menuObject?.menuItems ?? []).find(i => i.itemName?.endsWith('Regions'))!
      expect(regions().itemName).toBe('Regions')
      await g.input.menu(regions().itemID!)
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toMatchObject({ kind: 'regions', index: 0 })
      expect(regions().itemName).toBe('● Regions')
      expect(g.peek.sent.has('head')).toBe(false)

      await g.input.swipe()
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toMatchObject({ index: 1 })
      await g.input.swipeUp()
      await g.input.swipeUp() // stops at the first
      await vi.advanceTimersByTimeAsync(50)
      expect(zoomPeek(g)).toMatchObject({ index: 0 })

      await g.input.doubleTap()
      expect(zoomPeek(g)).toBeNull()
      expect(g.peek.screen).toBe('media')
      expect(g.peek.sent.get('head')).toContain('chart.png')
    })
  })

  describe('asking about a picture', () => {
    const menuOf = (g: ReturnType<typeof setup>) => (lastPage(g).menuObject?.menuItems ?? []).map(i => [i.itemID!, i.itemName!] as const)
    const pick = (g: ReturnType<typeof setup>, label: string) => {
      const item = menuOf(g).find(([, name]) => name === label)
      if (!item) throw new Error(`no "${label}" in ${JSON.stringify(menuOf(g))}`)
      return g.input.menu(item[0])
    }
    const viewerPeek = (g: ReturnType<typeof setup>) => (g.controller as unknown as { viewer: { zoom: { kind: string; index?: number; regions?: unknown[] } | null } | null; ask: { phase: string; hidden: boolean } | null })
    const answer = (text: string): ThreadMessage[] => [
      { id: 'q', role: 'user', text: 'question', streaming: false, createdAt: at },
      { id: 'r', role: 'assistant', text, streaming: false, createdAt: at },
    ]
    /** The picture is open full screen; the threads asks start are followed through `live` (by thread id). */
    async function onPicture(config?: Promise<ServerConfig>) {
      const g = await openWithPicture(chart())
      if (config) g.configs.m1 = config
      const live: Record<string, (live: ThreadLive) => void> = {}
      const closed: string[] = []
      g.machines.m1.openThread = (threadId: string, onLive: (live: ThreadLive) => void) => {
        live[threadId] = onLive
        return { close() { closed.push(threadId) } }
      }
      let n = 0
      g.launch.mockImplementation(async () => `ask-${++n}`)
      await g.input.tap()
      await vi.advanceTimersByTimeAsync(50)
      expect(g.peek.screen).toBe('media')
      // The asked threads are not in the feed here, so a reply counts once it has stayed the same for a moment.
      const reply = (threadId: string, text: string) => { live[threadId]({ ...emptyLive(), sequence: 2, messages: answer(text) }); return vi.advanceTimersByTimeAsync(3_500) }
      return { g, live, closed, reply }
    }
    const TRAILER = '```glasses-json\n{"regions":[{"label":"May spike","box":[0.5,0.1,0.25,0.5]},{"label":"legend","box":[0,0.75,0.3,0.25]}]}\n```'

    it('Ask about it records the question hands-free, sends it with the picture to a new thread, and shows the answer with Zoom to', async () => {
      const { g, reply } = await onPicture()
      await pick(g, 'Ask about it')
      await g.input.audio()
      expect(g.peek.sent.get('head')).toContain('Ask: chart.png')
      expect(g.peek.sent.get('status')).toContain('● REC')
      // A swipe while recording neither changes the picture nor loses the question.
      await g.input.swipe()
      expect(g.peek.sent.get('status')).toContain('● REC')

      await g.input.tap() // send, then the usual grace period
      expect(g.peek.sent.get('status')).toContain('sending in')
      await g.input.swipe() // send now: no picture is on screen to swipe through
      await vi.advanceTimersByTimeAsync(50)
      expect(g.launch).toHaveBeenCalledTimes(1)
      const [machineId, input] = g.launch.mock.calls[0] as unknown as [string, { text: string; title: string; attachment?: { mimeType: string }; photo?: { mimeType: string; name: string }; settings: { projectId: string } }]
      expect(machineId).toBe('m1')
      expect(input.text).toContain('My spoken question (the attached WAV) is about a picture')
      expect(input.text).toContain('glasses-json')
      expect(input.attachment?.mimeType).toBe('audio/wav')
      expect(input.photo).toMatchObject({ mimeType: 'image/png', name: 'chart.png' })
      expect(input.settings.projectId).toBe('scratch')
      expect(g.sendVoice).not.toHaveBeenCalled() // the thread the picture is in is left alone
      expect(g.peek.sent.get('status')).toContain('waiting for the answer')

      await vi.advanceTimersByTimeAsync(11_000)
      expect(g.peek.sent.get('status')).toContain('still waiting')
      await reply('ask-1', `Build time doubled in May.\n\n${TRAILER}`)
      expect(g.peek.sent.get('body')).toContain('Build time doubled in May.')
      expect(g.peek.sent.get('body')).toContain('2 regions')
      expect(g.peek.sent.get('body')).not.toContain('glasses-json')
      expect(menuOf(g).map(([, name]) => name)).toEqual(['Zoom to: May spike', 'Zoom to: legend', 'Back to picture'])

      await pick(g, 'Zoom to: legend')
      await vi.advanceTimersByTimeAsync(50)
      expect(viewerPeek(g).viewer?.zoom).toMatchObject({ kind: 'regions', index: 1 })
      expect(viewerPeek(g).viewer?.zoom?.regions).toHaveLength(2)
      expect(g.peek.sent.has('head')).toBe(false) // the zoomed picture, whole screen
      await g.input.swipeUp() // the other region
      await vi.advanceTimersByTimeAsync(50)
      expect(viewerPeek(g).viewer?.zoom).toMatchObject({ index: 0 })

      await pick(g, 'Show answer')
      await vi.advanceTimersByTimeAsync(50)
      expect(g.peek.sent.get('body')).toContain('Build time doubled in May.')
      await g.input.doubleTap() // the answer is put aside: back to the picture
      expect(g.peek.screen).toBe('media')
      expect(g.peek.sent.get('head')).toContain('image: chart.png')
      await g.input.doubleTap()
      expect(g.peek.screen).toBe('thread')
      expect(g.media).toHaveBeenCalledTimes(2) // the picture, and its bytes for the agent
    })

    it('Read text sends at once with a transcription prompt; double tap while waiting stops, and a late answer is ignored', async () => {
      const { g, closed, reply } = await onPicture()
      await pick(g, 'Read text')
      await vi.advanceTimersByTimeAsync(50)
      expect(g.launch).toHaveBeenCalledTimes(1)
      const input = g.launch.mock.calls[0][1] as { text: string; attachment?: unknown; photo?: unknown }
      expect(input.text).toContain('Transcribe the readable text')
      expect(input.attachment).toBeUndefined()
      expect(input.photo).toBeDefined()
      expect(g.peek.sent.get('head')).toContain('Read text: chart.png')
      expect(g.peek.sent.get('status')).toContain('double tap: cancel')

      await g.input.doubleTap()
      expect(closed).toEqual(['ask-1'])
      expect(viewerPeek(g).ask).toBeNull()
      expect(g.peek.screen).toBe('media')
      expect(g.peek.sent.get('head')).toContain('Stopped waiting')
      await reply('ask-1', 'TOO LATE')
      expect(g.peek.sent.get('body') ?? '').not.toContain('TOO LATE')
    })

    it('asked from a zoomed view, stopping the wait shows its notice in the picture header', async () => {
      const { g } = await onPicture()
      await g.input.tap() // zoom in
      await vi.advanceTimersByTimeAsync(50)
      await g.input.swipe() // a gesture after the tap, so the menu pick keeps the zoom
      await vi.advanceTimersByTimeAsync(50)
      expect(viewerPeek(g).viewer?.zoom).not.toBeNull()
      await pick(g, 'Read text')
      await vi.advanceTimersByTimeAsync(50)
      await g.input.doubleTap()
      expect(viewerPeek(g).viewer?.zoom).toBeNull()
      expect(g.peek.sent.get('head')).toContain('Stopped waiting')
    })

    it('Read text does not clear the sending state of another send', async () => {
      const { g } = await onPicture()
      let finish: (id: string) => void = () => {}
      g.launch.mockImplementation(() => new Promise<string>(resolve => { finish = resolve }))
      await pick(g, 'Read text')
      await vi.advanceTimersByTimeAsync(50)
      expect(g.launch).toHaveBeenCalledTimes(1)
      const ctl = g.controller as unknown as { sending: boolean }
      ctl.sending = true // meanwhile a voice reply started uploading
      finish('ask-1')
      await vi.advanceTimersByTimeAsync(50)
      expect(ctl.sending).toBe(true)
    })

    it('a picture named by a relative path goes along as its bytes; an absolute path is named', async () => {
      const g = await openWithPicture([reply('charts ![rel](out/rel.png) ![abs](/srv/abs.png)')])
      g.launch.mockImplementation(async () => 'ask-1')
      g.machines.m1.openThread = () => ({ close() {} })
      await g.input.menu(15) // View newest image: /srv/abs.png
      await vi.advanceTimersByTimeAsync(400)
      await pick(g, 'Read text')
      await vi.advanceTimersByTimeAsync(50)
      const abs = g.launch.mock.calls[0][1] as { text: string; photo?: unknown }
      expect(abs.text).toContain('`/srv/abs.png`')
      expect(abs.photo).toBeUndefined()

      await g.input.doubleTap() // stop waiting
      await g.input.swipeUp() // the relative one
      await vi.advanceTimersByTimeAsync(400)
      await pick(g, 'Read text')
      await vi.advanceTimersByTimeAsync(50)
      const rel = g.launch.mock.calls[1][1] as { text: string; photo?: { name: string } }
      expect(rel.text).not.toContain('out/rel.png')
      expect(rel.text).toContain('attached')
      expect(rel.photo).toBeDefined()
      expect(g.media.mock.lastCall?.[2]).toEqual({ type: 'path', path: 'out/rel.png' })
    })

    it('with no answer in time, the wait ends with a message; the thread keeps going on the machine', async () => {
      const { g, closed } = await onPicture()
      await pick(g, 'Read text')
      await vi.advanceTimersByTimeAsync(60_500)
      expect(viewerPeek(g).ask).toMatchObject({ phase: 'failed' })
      expect(g.peek.sent.get('body')).toContain('No answer after 60 s')
      expect(closed).toEqual(['ask-1'])
      await g.input.doubleTap()
      expect(g.peek.sent.get('head')).toContain('image: chart.png')
    })

    it('an agent stopped on an approval is shown as such while the glasses wait', async () => {
      const { g, live } = await onPicture()
      await pick(g, 'Read text')
      await vi.advanceTimersByTimeAsync(50)
      live['ask-1']({ ...emptyLive(), sequence: 2, messages: [], requests: [{ kind: 'approval', requestId: '1', itemId: 'i', what: 'Read a file?', detail: '', options: [] }] })
      await vi.advanceTimersByTimeAsync(400)
      expect(g.peek.sent.get('body')).toContain('Waiting for an approval in T3')
    })

    it('Ask council is offered when the machine has Claude and Codex, and asks both: answers A and B', async () => {
      const both = Promise.resolve<ServerConfig>({
        models: [{ instanceId: 'claudeAgent', provider: 'Claude', slug: 'opus', name: 'Opus' }, { instanceId: 'codex', provider: 'Codex', slug: 'gpt', name: 'GPT' }],
        defaultModel: { instanceId: 'claudeAgent', model: 'opus' }, defaultRuntimeMode: null, defaultTheme: '', defaultAppearance: '',
      })
      const { g, reply } = await onPicture(both)
      await pick(g, 'Ask council (A/B)')
      await vi.advanceTimersByTimeAsync(0)
      await g.input.audio()
      expect(g.peek.sent.get('body')).toContain('A · Claude and B · Codex')
      await g.input.tap()
      await g.input.swipe()
      await vi.advanceTimersByTimeAsync(50)
      expect(g.launch).toHaveBeenCalledTimes(2)
      const settings = g.launch.mock.calls.map(([, input]) => (input.settings as unknown as { instanceId: string; model: string }))
      expect(settings.map(s => `${s.instanceId}/${s.model}`)).toEqual(['claudeAgent/opus', 'codex/gpt'])

      await reply('ask-1', `A says May.\n\n${TRAILER}`)
      expect(g.peek.sent.get('body')).toContain('Thinking…') // B has not answered yet
      await reply('ask-2', 'B agrees.')
      const body = g.peek.sent.get('body')!
      expect(body).toContain('── A · Claude ──')
      expect(body).toContain('A says May.')
      expect(body).toContain('── B · Codex ──')
      expect(body).toContain('B agrees.')
      expect(menuOf(g).map(([, name]) => name)).toContain('Zoom to: A: May spike')
    })


    it('without both providers there is no council in the menu', async () => {
      const { g } = await onPicture()
      expect(menuOf(g).map(([, name]) => name)).not.toContain('Ask council (A/B)')
      expect(menuOf(g).map(([, name]) => name)).toEqual(expect.arrayContaining(['Ask about it', 'Read text']))
    })

    it('a read-only pairing gets a clear message, and nothing is started', async () => {
      const { g } = await onPicture()
      g.state.machines[0].canOperate = false
      await pick(g, 'Ask about it')
      await vi.advanceTimersByTimeAsync(50)
      expect(g.peek.sent.get('body')).toContain('orchestration:operate')
      expect(g.launch).not.toHaveBeenCalled()
      await g.input.doubleTap()
      expect(g.peek.sent.get('head')).toContain('image: chart.png')
    })

    it('cancelling the question in its grace period (tap, then hold) starts nothing and goes back to the picture', async () => {
      const { g } = await onPicture()
      await pick(g, 'Ask about it')
      await g.input.audio()
      await g.input.tap()
      expect(g.peek.sent.get('status')).toContain('sending in')
      await g.input.tap()
      await g.input.longPress()
      await vi.advanceTimersByTimeAsync(5000)
      expect(g.launch).not.toHaveBeenCalled()
      expect(viewerPeek(g).ask).toBeNull()
      expect(g.peek.screen).toBe('media')
    })

    it('a reply before a tool call is not taken as the answer: one from a thread not in the feed must settle first', async () => {
      const { g, live, reply } = await onPicture()
      await pick(g, 'Read text')
      await vi.advanceTimersByTimeAsync(50)
      live['ask-1']({ ...emptyLive(), sequence: 2, messages: answer('Let me open the file.') })
      await vi.advanceTimersByTimeAsync(1000)
      live['ask-1']({ ...emptyLive(), sequence: 3, messages: answer('Let me open the file.'), steps: [{ id: 's', label: '$ cat chart.png', status: 'running', ordinal: 1 }] })
      await vi.advanceTimersByTimeAsync(5000)
      expect(viewerPeek(g).ask).toMatchObject({ phase: 'waiting' })
      await reply('ask-1', 'TITLE\nQuarterly build times')
      expect(viewerPeek(g).ask).toMatchObject({ phase: 'done' })
      expect(g.peek.sent.get('body')).toContain('Quarterly build times')
      expect(g.peek.sent.get('body')).not.toContain('Let me open the file.')
    })

    it('a paused question resumes with a hold and goes out on release', async () => {
      const { g } = await onPicture()
      await pick(g, 'Ask about it')
      await g.input.audio()
      await g.input.doubleTap()
      expect(g.peek.sent.get('status')).toContain('paused')
      await g.input.longPress()
      await g.input.audio()
      expect(g.peek.sent.get('status')).toContain('● REC')
      await g.input.release()
      expect(g.peek.sent.get('status')).toContain('sending in')
      await vi.advanceTimersByTimeAsync(3500)
      expect(g.launch).toHaveBeenCalledTimes(1)
    })

    it('a question discarded while paused (double tap, then swipe) starts nothing', async () => {
      const { g } = await onPicture()
      await pick(g, 'Ask about it')
      await g.input.audio()
      await g.input.doubleTap() // pause
      expect(g.peek.sent.get('status')).toContain('paused')
      await g.input.swipe() // discard
      await vi.advanceTimersByTimeAsync(5000)
      expect(g.launch).not.toHaveBeenCalled()
      expect(viewerPeek(g).ask).toBeNull()
      expect(g.peek.screen).toBe('media')
    })
  })
})

describe('Generate picture: a spoken brief, a Codex thread, and the picture opens', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const at = '2026-12-05T10:00:00.000Z'
  const MENU_GENERATE = 17
  const fakeDecode = async (_bytes: Uint8Array, _mime: string, box: { w: number; h: number }) => {
    const w = Math.min(box.w, 400)
    const h = Math.min(box.h, 200)
    return { w, h, data: Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : (Math.floor(i / 4) % w) * 255 / w)) }
  }
  const CODEX = Promise.resolve<ServerConfig>({
    models: [{ instanceId: 'claudeAgent', provider: 'Claude', slug: 'opus', name: 'Opus' }, { instanceId: 'codex', provider: 'Codex', slug: 'gpt-img', name: 'GPT' }],
    defaultModel: { instanceId: 'claudeAgent', model: 'opus' }, defaultRuntimeMode: null, defaultTheme: '', defaultAppearance: '',
  })
  const replied = (text: string): ThreadLive => ({
    ...emptyLive(), sequence: 2,
    messages: [{ id: 'q', role: 'user', text: 'brief', streaming: false, createdAt: at }, { id: 'r', role: 'assistant', text, streaming: false, createdAt: at }],
  })
  const menuOf = (g: ReturnType<typeof setup>) => (g.pages.at(-1)?.menuObject?.menuItems ?? []).map(i => [i.itemID!, i.itemName!] as const)
  const genPeek = (g: ReturnType<typeof setup>) => g.controller as unknown as {
    gen: { phase: string; machineId: string } | null
    viewer: { threadId: string; items: Array<{ key: string; source: MediaSource }>; choices: Map<string, { kind: string }> } | null
  }

  /** On the thread list, with the started thread followed through `live` and Codex offered by m1. */
  async function onList(config: Promise<ServerConfig> | undefined = CODEX) {
    const g = setup()
    g.peek.decodeImage = fakeDecode
    if (config) g.configs.m1 = config
    const live: Record<string, (live: ThreadLive) => void> = {}
    const closed: string[] = []
    for (const m of Object.values(g.machines)) {
      m.openThread = (threadId: string, onLive: (live: ThreadLive) => void) => {
        live[threadId] = onLive
        return { close() { closed.push(threadId) } }
      }
    }
    g.launch.mockImplementation(async () => 'gen-1')
    await g.start()
    await vi.advanceTimersByTimeAsync(400)
    expect(g.peek.screen).toBe('list')
    return { g, live, closed }
  }

  /** Generate picture from the list menu: speak, tap, then the grace period runs out. */
  async function brief(g: ReturnType<typeof setup>) {
    await g.input.menu(MENU_GENERATE)
    await g.input.audio()
    expect(g.peek.screen).toBe('generate')
    expect(g.peek.sent.get('status')).toContain('● REC')
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(3500)
  }

  it('is in the list menu; the brief goes to a Codex thread with the glasses prompt, and the picture opens drawn as a diagram', async () => {
    const { g, live } = await onList()
    expect(menuOf(g).map(([, name]) => name)).toContain('Generate picture')
    await g.input.menu(MENU_GENERATE)
    expect(g.peek.sent.get('head')).toContain('Generate picture')
    expect(g.peek.sent.get('body')).toContain('Say what to draw')
    await brief(g)

    expect(g.launch).toHaveBeenCalledTimes(1)
    const [machineId, input] = g.launch.mock.calls[0] as unknown as [string, { text: string; title: string; attachment?: { mimeType: string }; settings: { projectId: string; instanceId: string; model: string } }]
    expect(machineId).toBe('m1')
    expect(`${input.settings.instanceId}/${input.settings.model}`).toBe('codex/gpt-img')
    expect(input.attachment?.mimeType).toBe('audio/wav')
    expect(input.text).toContain('image_generation')
    expect(input.text).toContain('./generated/')
    expect(input.text).toContain('Glasses mode')
    expect(input.text).toContain('.svg') // the fallback when a raster cannot be saved
    expect(input.title).toContain('Glasses picture')
    expect(g.peek.sent.get('status')).toContain('generating')
    expect(g.peek.sent.get('status')).toContain('double tap: cancel')

    live['gen-1'](replied('Here it is.\n\n![harbor](generated/harbor.png)'))
    await vi.advanceTimersByTimeAsync(100)
    expect(g.peek.screen).toBe('media')
    const viewer = genPeek(g).viewer!
    expect(viewer.threadId).toBe('gen-1')
    expect(viewer.items[0].source).toEqual({ type: 'path', path: 'generated/harbor.png' })
    expect(viewer.choices.get(viewer.items[0].key)).toMatchObject({ kind: 'diagram' })
    expect(g.media).toHaveBeenCalledWith('m1', 'gen-1', { type: 'path', path: 'generated/harbor.png' }, expect.anything())
    expect(g.peek.sent.get('head')).toContain('harbor')
    expect(genPeek(g).gen).toBeNull()
    // The usual viewer: a tap zooms in.
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect((g.controller as unknown as { viewer: { zoom: unknown } }).viewer.zoom).not.toBeNull()
    await g.input.doubleTap()
    await g.input.doubleTap()
    expect(g.peek.screen).toBe('list')
  })

  it('with Glasses mode off the prompt leaves it out, and without a Codex model the saved model is used', async () => {
    const { g } = await onList(Promise.resolve<ServerConfig>({ models: [{ instanceId: 'claudeAgent', provider: 'Claude', slug: 'opus', name: 'Opus' }], defaultModel: { instanceId: 'claudeAgent', model: 'opus' }, defaultRuntimeMode: null, defaultTheme: '', defaultAppearance: '' }))
    g.state.settings = { ...g.state.settings, generateGlassesMode: false }
    await brief(g)
    const input = g.launch.mock.calls[0][1] as unknown as { text: string; settings: { instanceId: string; model: string } }
    expect(input.text).not.toContain('Glasses mode')
    expect(input.settings.instanceId).toBe('')
  })

  it('the machine setting picks where it runs', async () => {
    const { g } = await onList()
    g.pairSecond()
    g.state.settings = { ...g.state.settings, generateMachine: 'm2' }
    await brief(g)
    expect(g.launch.mock.calls[0][0]).toBe('m2')
    expect(g.launch.mock.calls[0][1].settings.projectId).toBe('scratch') // the saved project is on m1
  })

  it('double tap while waiting stops: back to the list, the thread is let go, and a late picture is ignored', async () => {
    const { g, live, closed } = await onList()
    await brief(g)
    await g.input.doubleTap()
    expect(g.peek.screen).toBe('list')
    expect(closed).toEqual(['gen-1'])
    expect(g.peek.notice).toContain('Stopped waiting')
    live['gen-1'](replied('![late](generated/late.png)'))
    await vi.advanceTimersByTimeAsync(100)
    expect(g.peek.screen).toBe('list')
    expect(g.media).not.toHaveBeenCalled()
  })

  it('Stop waiting in the menu does the same', async () => {
    const { g } = await onList()
    await brief(g)
    expect(menuOf(g).map(([, name]) => name)).toEqual(['Stop waiting'])
    await g.input.menu(menuOf(g)[0][0])
    expect(g.peek.screen).toBe('list')
    expect(genPeek(g).gen).toBeNull()
  })

  it('cancelling the brief in its grace period starts nothing and goes back', async () => {
    const { g } = await onList()
    await g.input.menu(MENU_GENERATE)
    await g.input.audio()
    await g.input.tap()
    expect(g.peek.sent.get('status')).toContain('sending in')
    await g.input.tap()
    await g.input.longPress()
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.launch).not.toHaveBeenCalled()
    expect(g.peek.screen).toBe('list')
  })

  it('a brief discarded while paused starts nothing', async () => {
    const { g } = await onList()
    await g.input.menu(MENU_GENERATE)
    await g.input.audio()
    await g.input.doubleTap() // pause
    await g.input.swipe() // discard
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.launch).not.toHaveBeenCalled()
    expect(g.peek.screen).toBe('list')
  })

  it('a finished reply with no picture says so (once the thread is known to be idle)', async () => {
    const { g, live } = await onList()
    g.threads.set('gen-1', { ...threadOf('gen-1', 'Glasses picture'), status: 'idle' })
    await brief(g)
    live['gen-1'](replied('I could not make that.'))
    await vi.advanceTimersByTimeAsync(400)
    expect(genPeek(g).gen).toMatchObject({ phase: 'failed' })
    expect(g.peek.sent.get('body')).toContain('no picture')
    expect(g.peek.sent.get('body')).toContain('I could not make that.')
    await g.input.doubleTap()
    expect(g.peek.screen).toBe('list')
  })

  it('an SVG the agent drew instead opens like any picture', async () => {
    const { g, live } = await onList()
    await brief(g)
    live['gen-1'](replied('![boat](generated/boat.svg)'))
    await vi.advanceTimersByTimeAsync(100)
    expect(g.peek.screen).toBe('media')
    expect(genPeek(g).viewer!.items[0].source).toEqual({ type: 'path', path: 'generated/boat.svg' })
  })

  it('a reply while the thread is still busy is not taken yet', async () => {
    const { g, live } = await onList()
    g.threads.set('gen-1', { ...threadOf('gen-1', 'Glasses picture'), status: 'running' })
    await brief(g)
    live['gen-1'](replied('![x](generated/x.png)'))
    await vi.advanceTimersByTimeAsync(400)
    expect(genPeek(g).gen).toMatchObject({ phase: 'waiting' })
    g.threads.set('gen-1', { ...threadOf('gen-1', 'Glasses picture'), status: 'idle' })
    await g.emit()
    expect(g.peek.screen).toBe('media')
  })

  it('opening a thread from the phone while it generates stops it: the picture never takes over that screen', async () => {
    const { g, live, closed } = await onList()
    await brief(g)
    await g.openFromPhone('a')
    expect(g.peek.screen).toBe('thread')
    expect(genPeek(g).gen).toBeNull()
    expect(closed).toEqual(['gen-1'])
    live['gen-1'](replied('![late](generated/late.png)'))
    await vi.advanceTimersByTimeAsync(100)
    expect(g.peek.screen).toBe('thread')
  })

  it('a machine paired again while the launch is in flight: the session stays failed and the new thread is not followed', async () => {
    const { g, closed } = await onList()
    let finish!: (id: string) => void
    g.launch.mockImplementation(() => new Promise<string>(resolve => { finish = resolve }))
    await g.input.menu(MENU_GENERATE)
    await g.input.audio()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(3500)
    expect(genPeek(g).gen).toMatchObject({ phase: 'sending' })
    g.machines.m1.session = { ...g.machines.m1.session, accessToken: 'other' }
    await g.emit()
    expect(genPeek(g).gen).toMatchObject({ phase: 'failed' })
    finish('gen-1')
    await vi.advanceTimersByTimeAsync(50)
    expect(genPeek(g).gen).toMatchObject({ phase: 'failed' })
    expect(closed).toEqual([])
  })

  it('unpairing every machine drops it', async () => {
    const { g } = await onList()
    await brief(g)
    g.state.phase = 'unpaired'
    await g.emit()
    expect(genPeek(g).gen).toBeNull()
  })

  it('an agent stopped on an approval is shown while waiting', async () => {
    const { g, live } = await onList()
    await brief(g)
    live['gen-1']({ ...emptyLive(), sequence: 2, requests: [{ kind: 'approval', requestId: '1', itemId: 'i', what: 'Write a file?', detail: '', options: [] }] })
    await vi.advanceTimersByTimeAsync(400)
    expect(g.peek.sent.get('body')).toContain('Waiting for an approval in T3')
  })

  it('with no picture in time the wait ends with a message', async () => {
    const { g, closed } = await onList()
    await brief(g)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(g.peek.sent.get('status')).toContain('still generating')
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(genPeek(g).gen).toMatchObject({ phase: 'failed' })
    expect(g.peek.sent.get('body')).toContain('No picture after 5 min')
    expect(closed).toEqual(['gen-1'])
  })

  it('a read-only pairing gets a clear message, and nothing is started', async () => {
    const { g } = await onList()
    g.state.machines[0].canOperate = false
    await g.input.menu(MENU_GENERATE)
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.sent.get('body')).toContain('orchestration:operate')
    expect(g.launch).not.toHaveBeenCalled()
    await g.input.doubleTap()
    expect(g.peek.screen).toBe('list')
  })

  it('unpairing the machine while waiting stops with a message', async () => {
    const { g, closed } = await onList()
    await brief(g)
    g.machines.m1.session = { ...g.machines.m1.session, accessToken: 'other' }
    await g.emit()
    expect(genPeek(g).gen).toMatchObject({ phase: 'failed' })
    expect(closed).toEqual(['gen-1'])
  })

  it('from the picture menu: started in the picture\'s project, and cancelling goes back to the picture', async () => {
    const { g, live } = await onList()
    g.chats.a = [{ id: 'm', role: 'assistant', text: 'Chart', streaming: false, createdAt: at, attachments: [{ type: 'image', id: 'att-1', name: 'chart.png', mimeType: 'image/png' }] }]
    g.machines.m1.openThread = (threadId: string, onLive: (live: ThreadLive) => void) => {
      if (g.chats[threadId]) queueMicrotask(() => onLive({ ...emptyLive(), sequence: 1, messages: g.chats[threadId] }))
      live[threadId] = onLive
      return { close() {} }
    }
    ;(g.machines.m1 as unknown as { projectOf: (id: string) => string | undefined }).projectOf = (threadId: string) => (threadId === 'a' ? 'p1' : undefined)
    await g.openFromPhone('a')
    await vi.advanceTimersByTimeAsync(400)
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(50)
    expect(g.peek.screen).toBe('media')
    const item = menuOf(g).find(([, name]) => name === 'Generate picture')
    expect(item).toBeDefined()
    await g.input.menu(item![0])
    await g.input.audio()
    await g.input.doubleTap() // pause
    await g.input.swipe() // discard
    await vi.advanceTimersByTimeAsync(100)
    expect(g.peek.screen).toBe('media')
    expect(genPeek(g).viewer!.threadId).toBe('a') // the picture it was started on
    expect(g.peek.sent.get('head')).toContain('Recording discarded.')

    await g.input.menu(item![0])
    await g.input.audio()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(3500)
    expect(g.launch.mock.calls[0][1].settings.projectId).toBe('p1')
    live['gen-1'](replied('![new](generated/new.png)'))
    await vi.advanceTimersByTimeAsync(100)
    expect(genPeek(g).viewer!.threadId).toBe('gen-1')
    await g.input.doubleTap()
    expect(g.peek.screen).toBe('thread') // closing the new picture goes back to the thread it was started from
  })
})

describe('Snap & Ask: a phone photo plus a spoken question', () => {
  beforeEach(() => { vi.useFakeTimers(); takePhoto.mockReset() })
  afterEach(() => vi.useRealTimers())

  const MENU_SNAP = 16
  const photo = { name: 'photo.jpg', mimeType: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) }
  const menuNames = (g: ReturnType<typeof setup>) => (g.pages.at(-1)?.menuObject?.menuItems ?? []).map(i => i.itemName)

  /** Snap & Ask from the menu, with the camera answering `result` once released. */
  async function snap(g: ReturnType<typeof setup>, result: Promise<unknown> | unknown = photo) {
    takePhoto.mockImplementation(() => Promise.resolve(result))
    await g.input.menu(MENU_SNAP)
  }
  /** Snap & Ask with the photo back at once, then the tap that starts recording the question. */
  async function snapAndTap(g: ReturnType<typeof setup>) {
    await snap(g)
    expect(g.peek.statusRow(false).text).toBe('📷 Photo ready · tap to record, double tap to cancel')
    await g.input.tap()
  }

  it('is offered in a thread and on the compose screen, not on the thread list', async () => {
    const g = setup()
    await g.start()
    expect(menuNames(g)).not.toContain('Snap & Ask')
    await g.openFromPhone('a')
    expect(menuNames(g)).toContain('Snap & Ask')
    await g.peek.openCompose('thread')
    expect(menuNames(g)).toContain('Snap & Ask')
  })

  it('takes the photo, waits for a tap, records the question hands-free, and sends both after the grace period', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    expect(g.peek.statusRow(false).text).toMatch(/^📷 (Phone camera open: press the shutter, then confirm|Look at your phone · double tap: cancel)$/)
    expect(g.phone.prompt).toBe(PHONE_PROMPT_CAMERA)
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    // The mic does not open by itself: the photo waits for a tap.
    expect(g.peek.statusRow(false).text).toBe('📷 Photo ready · tap to record, double tap to cancel')
    expect(g.phone.prompt).toBe(PHONE_PROMPT_READY)
    await g.input.audio()
    expect(g.peek.statusRow(false).text).not.toMatch(/REC/)
    await g.input.tap()
    expect(g.phone.prompt).toBeNull()
    await g.input.audio()
    expect(g.peek.statusRow(false).text).toMatch(/^📷 ● REC .* tap: send/)
    await g.input.tap() // hands-free: tap sends
    expect(g.peek.statusRow(false).text).toBe('📷 photo + voice sending in 3 · swipe: send now · tap+hold: cancel')
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    const [thread, , prompt, sentPhoto] = g.sendVoice.mock.calls[0]
    expect(thread.id).toBe('a')
    expect(sentPhoto).toBe(photo)
    expect(prompt).toContain(PHOTO_TEXT)
    expect(g.peek.notice).toContain('📷 photo +')
  })

  it('cancel works as with voice: nothing is sent, and the next plain voice message carries no photo', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await snapAndTap(g)
    await g.input.audio()
    await g.input.tap()
    await g.input.tap() // stop the countdown
    expect(g.peek.statusRow(false).text).toBe('📷 photo + voice waiting · swipe: send · hold: cancel')
    await g.input.longPress()
    expect(g.peek.notice).toBe('Cancelled. Nothing was sent.')
    await vi.advanceTimersByTimeAsync(WAIT_LIMIT_SECONDS * 2000)
    expect(g.sendVoice).not.toHaveBeenCalled()

    await g.record()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][3]).toBeUndefined()
  })

  it('the menu cancel during the countdown is named for the photo too', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await snapAndTap(g)
    await g.input.audio()
    await g.input.tap()
    expect(menuNames(g)).toEqual(['Cancel photo + voice'])
    await g.input.menu(MENU_CANCEL_SEND)
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('discarding the question drops the photo with it', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await snapAndTap(g)
    await g.input.audio()
    await g.input.doubleTap() // pause
    await g.input.swipe() // discard
    expect(g.peek.notice).toBe('Recording discarded.')
    await g.record()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice.mock.calls[0][3]).toBeUndefined()
  })

  it('with no camera (the simulator) it says so and records nothing', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    takePhoto.mockRejectedValue(new CameraUnavailableError())
    await g.input.menu(MENU_SNAP)
    expect(g.peek.notice).toBe('Camera unavailable on this phone.')
    expect(g.peek.statusRow(false).text).toBe('Camera unavailable on this phone.')
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('backing out of the camera records nothing', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await snap(g, null)
    expect(g.peek.notice).toBe('Photo cancelled on phone. Nothing sent.')
    expect(g.phone.prompt).toBeNull()
    await g.input.tap()
    await g.input.audio()
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('a photo taken after the glasses moved to another thread is discarded, not sent there', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    await g.openFromPhone('b')
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    expect(g.peek.notice).toBe('Photo discarded: you left that screen.')
    await g.input.audio()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('a double tap gives up on a camera that never answers; a late photo is ignored', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    await g.input.doubleTap()
    expect(g.peek.notice).toBe('Snap & Ask cancelled.')
    expect(g.peek.screen).toBe('thread') // the double tap did not also close the thread
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    await g.input.audio()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('waits two minutes for the shutter: a photo after 31 s is still taken', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    expect(SNAP_CAPTURE_MS).toBe(120_000)
    await vi.advanceTimersByTimeAsync(31_000)
    expect(g.peek.notice).toBeFalsy()
    expect(g.peek.statusRow(false).text).toMatch(/^📷 (Phone camera open|Look at your phone)/)
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    await g.input.tap()
    await g.input.audio()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][3]).toBe(photo)
  })

  it('past the deadline the glasses are usable again, and a late photo is offered, not dropped', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    await vi.advanceTimersByTimeAsync(SNAP_CAPTURE_MS)
    expect(g.peek.notice).toBe('Still no photo. A late one will be offered.')
    expect(g.phone.prompt).toBeNull()
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    expect(g.peek.statusRow(false).text).toBe('📷 Photo arrived late · tap to use, double tap to drop')
    await g.input.tap()
    await g.input.audio()
    expect(g.peek.statusRow(false).text).toMatch(/^📷 ● REC/)
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][3]).toBe(photo)
  })

  it('a late photo can be dropped with a double tap, and nothing is sent', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    await vi.advanceTimersByTimeAsync(SNAP_CAPTURE_MS)
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    await g.input.doubleTap()
    expect(g.peek.notice).toBe('Photo dropped. Nothing sent.')
    expect(g.peek.screen).toBe('thread')
    await g.record()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][3]).toBeUndefined()
  })

  it('the glasses menu does nothing while the camera is open or a photo waits for its tap', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    const MENU_QUICK = 40
    const MENU_PAGE = 20
    await g.input.menu(MENU_QUICK)
    expect(g.peek.notice ?? '').not.toMatch(/sent/)
    expect(g.phone.prompt).toBe(PHONE_PROMPT_CAMERA)
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    const before = g.peek.notice
    await g.input.menu(MENU_QUICK)
    await g.input.menu(MENU_PAGE)
    expect(g.peek.notice).toBe(before)
    expect(g.peek.screen).toBe('thread')
    expect(g.peek.statusRow(false).text).toBe('📷 Photo ready · tap to record, double tap to cancel')
    expect(g.phone.prompt).toBe(PHONE_PROMPT_READY)
  })

  it('a late photo is still checked against where it was taken: another thread discards it', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    await vi.advanceTimersByTimeAsync(SNAP_CAPTURE_MS)
    await g.openFromPhone('b')
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    expect(g.peek.notice).toBe('Photo discarded: you left that screen.')
    expect(g.peek.statusRow(false).text).not.toMatch(/late/)
  })

  it('a late photo never joins a voice message already being recorded', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    await vi.advanceTimersByTimeAsync(SNAP_CAPTURE_MS)
    await g.input.longPress()
    await g.input.audio()
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    await g.input.release()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][3]).toBeUndefined()
  })

  it('while the camera is open, foreground changes are ignored and nothing else records', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    await g.input.foregroundExit() // the phone's camera app takes the foreground
    await g.input.longPress()
    await g.input.audio()
    await g.input.release()
    await g.input.menu(MENU_SNAP) // Snap & Ask again: ignored
    await g.input.foregroundEnter()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.sendVoice).not.toHaveBeenCalled()
    expect(g.peek.hold).toBeNull()
    expect(g.peek.statusRow(false).text).toMatch(/^📷 (Phone camera open|Look at your phone)/)
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    // The photo waits for a tap; a hold does not record a voice-only message meanwhile.
    await g.input.longPress()
    await g.input.audio()
    await g.input.release()
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.sendVoice).not.toHaveBeenCalled()
    expect(g.peek.statusRow(false).text).toBe('📷 Photo ready · tap to record, double tap to cancel')
  })

  it('the tap on a ready photo rechecks its destination', async () => {
    const g = setup()
    g.pairSecond()
    await g.start()
    await g.peek.openCompose('thread')
    await snap(g)
    g.state.defaultMachineId = 'm2'
    await g.input.tap()
    expect(g.peek.notice).toBe('Photo discarded: its machine changed.')
    await g.input.audio()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.launch).not.toHaveBeenCalled()
  })

  it('unpairing the machine drops a photo waiting for its tap', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await snap(g)
    delete (g.machines as Record<string, unknown>).m1
    await g.emit()
    expect(g.peek.notice).toBe('Photo discarded: its machine was removed.')
    expect(g.phone.prompt).toBeNull()
  })

  it('the camera status fits the glasses and alternates with the cancel hint', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await snap(g, new Promise(() => {}))
    const seen = new Set<string>()
    for (let i = 0; i < 6; i++) { seen.add(g.peek.statusRow(false).text); await vi.advanceTimersByTimeAsync(1000) }
    expect([...seen].sort()).toEqual(['📷 Look at your phone · double tap: cancel', '📷 Phone camera open: press the shutter, then confirm'])
    for (const text of [...seen, '📷 Photo ready · tap to record, double tap to cancel', '📷 Photo arrived late · tap to use, double tap to drop']) {
      expect(textWidth(text)).toBeLessThanOrEqual(SCREEN_W - SAFETY_PX)
    }
  })

  it('the app exiting abandons the open camera, so a late photo is ignored and nothing stays locked', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    await g.send({ sysEvent: { eventType: T.SYSTEM_EXIT_EVENT } } as EvenHubEvent)
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    expect(g.peek.statusRow(false).text).not.toContain('take the photo')
    await g.record()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.sendVoice.mock.calls[0][3]).toBeUndefined()
  })

  /** Holds the next screen render (the "opening camera" screen) until the returned function is called. */
  const holdNextRender = (g: ReturnType<typeof setup>) => {
    let release: () => void = () => {}
    const target = g.controller as unknown as { refresh(): Promise<void> }
    const original = target.refresh.bind(target)
    vi.spyOn(target, 'refresh').mockImplementationOnce(() => new Promise<void>(resolve => { release = () => resolve(original()) }))
    return () => release()
  }

  it('a cancel while the "opening camera" screen renders never opens the camera', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    takePhoto.mockReset()
    const release = holdNextRender(g)
    await snap(g)
    await g.input.doubleTap()
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(takePhoto).not.toHaveBeenCalled()
  })

  it('the capture deadline covers a render that never finishes, and the camera is not opened late', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    takePhoto.mockReset()
    const release = holdNextRender(g)
    await snap(g)
    await vi.advanceTimersByTimeAsync(SNAP_CAPTURE_MS)
    expect(g.peek.notice).toBe('Camera took too long. Snap & Ask cancelled.')
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(takePhoto).not.toHaveBeenCalled()
  })

  it('a reply with a photo hands the send a check that fails once the machine is re-paired mid-upload', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await snapAndTap(g)
    await g.input.audio()
    g.sendVoice.mockImplementationOnce(async (...args: unknown[]) => {
      const stillValid = args[4] as (() => boolean) | undefined
      expect(stillValid?.()).toBe(true)
      ;(g.machines.m1 as { session: unknown }).session = { origin: 'https://m1.example', accessToken: 'token-m1-again', expiresAt: Number.MAX_SAFE_INTEGER, scope: '' }
      expect(stillValid?.()).toBe(false)
      throw new DestinationChangedError()
    })
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).toHaveBeenCalledTimes(1)
    expect(g.peek.notice).toBe('Photo and question discarded: its machine was removed or paired again.')
  })

  it('unpairing the machine while its camera is open cancels the Snap & Ask', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    delete (g.machines as Record<string, unknown>).m1
    await g.emit()
    expect(g.peek.notice).toBe('Snap & Ask cancelled: its machine was removed.')
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    expect(g.peek.statusRow(false).text).not.toMatch(/REC|take the photo/)
  })

  it('unpairing the machine drops a Snap & Ask recording in progress', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await snapAndTap(g)
    await g.input.audio()
    delete (g.machines as Record<string, unknown>).m1
    await g.emit()
    expect(g.peek.notice).toBe('Photo and question discarded: its machine was removed.')
    expect(g.peek.statusRow(false).text).not.toMatch(/REC/)
  })

  /** The phone pairs the machine again: same machine id, a new session. */
  const repair = (g: ReturnType<typeof setup>, id: string) => {
    (g.machines[id] as { session: unknown }).session = { origin: `https://${id}.example`, accessToken: `token-${id}-again`, expiresAt: Number.MAX_SAFE_INTEGER, scope: '' }
  }

  it('a photo from the compose screen is discarded if the phone changes the default machine while the camera is open', async () => {
    const g = setup()
    g.pairSecond()
    await g.start()
    await g.peek.openCompose('thread')
    let release: (value: unknown) => void = () => {}
    await snap(g, new Promise(resolve => { release = resolve }))
    g.state.defaultMachineId = 'm2'
    release(photo)
    await vi.advanceTimersByTimeAsync(0)
    expect(g.peek.notice).toBe('Photo discarded: its machine changed.')
    await g.input.audio()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.launch).not.toHaveBeenCalled()
  })

  it('a photo is discarded if its machine is paired again while the question is recorded', async () => {
    const g = setup()
    await g.start()
    await g.peek.openCompose('thread')
    await snapAndTap(g)
    await g.input.audio()
    repair(g, 'm1')
    await g.input.tap()
    expect(g.peek.notice).toBe('Photo and question discarded: its machine changed.')
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.launch).not.toHaveBeenCalled()
  })

  it('a reply with a photo is not uploaded to a replacement pairing made during the grace period', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await snapAndTap(g)
    await g.input.audio()
    await g.input.tap()
    repair(g, 'm1')
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).not.toHaveBeenCalled()
    expect(g.peek.notice).toBe('Photo and question discarded: its machine was removed or paired again.')
  })

  it('a reply with a photo is not sent once its machine is unpaired', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await snapAndTap(g)
    await g.input.audio()
    await g.input.tap()
    delete (g.machines as Record<string, unknown>).m1
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('unpairing the machine cancels a voice send waiting out its grace period', async () => {
    const g = setup()
    await g.start()
    await g.openFromPhone('a')
    await g.record()
    expect(g.peek.hold).not.toBeNull()
    delete (g.machines as Record<string, unknown>).m1
    await g.emit()
    expect(g.peek.hold).toBeNull()
    await vi.advanceTimersByTimeAsync(5000)
    expect(g.sendVoice).not.toHaveBeenCalled()
  })

  it('from the compose screen, the new thread launches with the photo and the voice', async () => {
    const g = setup()
    await g.start()
    await g.peek.openCompose('thread')
    await snapAndTap(g)
    await g.input.audio()
    await g.input.tap()
    await vi.advanceTimersByTimeAsync(3000)
    expect(g.launch).toHaveBeenCalledTimes(1)
    const [machineId, input] = g.launch.mock.calls[0]
    expect(machineId).toBe('m1')
    expect(input.photo).toBe(photo)
    expect(input.text).toContain(PHOTO_TEXT)
  })
})

describe('smart quick replies: answers suggested from the agent\'s last message', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const MENU_QUICK = 40
  const MENU_SMART = 50
  const MENU_REPLY_MODE = 45
  const at = '2026-12-06T10:00:00.000Z'
  const user = (id: string, text: string): ThreadMessage => ({ id, role: 'user', text, streaming: false, createdAt: at })
  const agent = (id: string, text: string, streaming = false): ThreadMessage => ({ id, role: 'assistant', text, streaming, createdAt: at })
  const menuOf = (g: ReturnType<typeof setup>) => (g.pages.at(-1)?.menuObject?.menuItems ?? []).map(i => [i.itemID!, i.itemName!] as const)
  const names = (g: ReturnType<typeof setup>) => menuOf(g).map(([, name]) => name)

  /** Thread A opened, its live updates in the test's hands, and text sends recorded. */
  async function openA(messages: ThreadMessage[], live: Partial<ThreadLive> = {}) {
    const g = setup()
    let push: (live: ThreadLive) => void = () => {}
    g.machines.m1.openThread = (_threadId: string, onLive: (live: ThreadLive) => void) => {
      push = onLive
      queueMicrotask(() => onLive({ ...emptyLive(), sequence: 1, messages, ...live }))
      return { close() {} }
    }
    const sendText = vi.fn(async (_thread: { id: string }, _text: string) => {})
    Object.assign(g.machines.m1, { sendText })
    await g.start()
    await g.openFromPhone('a')
    await vi.advanceTimersByTimeAsync(400)
    const update = async (next: Partial<ThreadLive>) => { push({ ...emptyLive(), sequence: 2, messages, ...next }); await vi.advanceTimersByTimeAsync(400) }
    return { g, sendText, update }
  }

  it('suggestions come first, marked, then the fixed replies and the Replies switch, all within 10 items', async () => {
    const { g } = await openA([user('u1', 'theme it'), agent('a1', 'I can theme either side.\n\nThemes: glasses look, phone colours, or both?')])
    expect(names(g)).toEqual(['Record hands-free', 'Snap & Ask', '▷ Glasses look', '▷ Phone colours', '▷ Both', 'Continue', 'Ship it', 'Explain briefly', 'Stop and summarize', 'Replies: Both'])
    expect(menuOf(g).at(-1)).toEqual([MENU_REPLY_MODE, 'Replies: Both'])
    expect(menuOf(g).slice(2, 5).map(([id]) => id)).toEqual([MENU_SMART, MENU_SMART + 1, MENU_SMART + 2])
    expect(menuOf(g).length).toBeLessThanOrEqual(10)
    for (const name of names(g)) expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(32)
  })

  it('picking one sends its full text through the normal send path, and the notice shows the label', async () => {
    const { g, sendText } = await openA([agent('a1', 'Want me to open a PR?')])
    expect(names(g)).toEqual(expect.arrayContaining(['▷ Yes, do it', '▷ No']))
    await g.input.menu(MENU_SMART)
    expect(sendText).toHaveBeenCalledTimes(1)
    expect(sendText.mock.calls[0][0]).toMatchObject({ id: 'a' })
    expect(sendText.mock.calls[0][1]).toBe('Yes, do it.')
    expect(g.peek.notice).toBe('● sent: Yes, do it')
  })

  it('a long option is cut in the menu but sent whole', async () => {
    const { g, sendText } = await openA([agent('a1', 'Which approach do you prefer?\n1. Batch every write through one queue in the sync layer\n2. Patch the retry loop')])
    const [first] = names(g).filter(n => n.startsWith('▷'))
    expect(first).toMatch(/^▷ 1\. Batch every write.*…$/)
    await g.input.menu(MENU_SMART)
    expect(sendText.mock.calls[0][1]).toBe('Go with option 1: Batch every write through one queue in the sync layer')
  })

  it('a menu full of actions keeps the first two fixed replies: suggestions give way', async () => {
    const options = 'Pick one:\n1. Alpha\n2. Beta\n3. Gamma\n4. Delta'
    const { g } = await openA([agent('a1', options)])
    // Voice (2) + 3 suggestions + 4 fixed + the Replies switch = 10.
    expect(names(g)).toEqual(['Record hands-free', 'Snap & Ask', '▷ 1. Alpha', '▷ 2. Beta', '▷ 3. Gamma', 'Continue', 'Ship it', 'Explain briefly', 'Stop and summarize', 'Replies: Both'])
    // Five fixed replies: suggestions take only the room left (the two kept anyway), and every fixed reply stays.
    const h = await openA([agent('a1', options)])
    h.g.state.settings = { ...h.g.state.settings, quickReplies: ['One', 'Two', 'Three', 'Four', 'Five'] }
    await h.update({})
    expect(names(h.g)).toEqual(['Record hands-free', 'Snap & Ask', '▷ 1. Alpha', '▷ 2. Beta', 'One', 'Two', 'Three', 'Four', 'Five', 'Replies: Both'])
  })

  it('with an alert and a picture taking room, a yes/no pair still shows and only the last fixed replies give way', async () => {
    const { g, update } = await openA([agent('a1', 'Here is the chart. Does it look right?')])
    const peek = g.controller as unknown as { quickMenu(room: number): Array<[number, string]> }
    g.state.settings = { ...g.state.settings, quickReplies: ['One', 'Two', 'Three', 'Four', 'Five'] }
    await update({})
    // Six items of room (voice 2, alert 1, picture 1): two suggestions and the first four fixed replies.
    expect(peek.quickMenu(6).map(([, name]) => name)).toEqual(['▷ Yes', '▷ No', 'One', 'Two', 'Three', 'Four'])
    // Hardly any room: the first two fixed replies win.
    expect(peek.quickMenu(2).map(([, name]) => name)).toEqual(['One', 'Two'])
    expect(peek.quickMenu(3).map(([, name]) => name)).toEqual(['▷ Yes', 'One', 'Two'])
  })

  it('the Replies item cycles Both, Smart only, Default only, and the menu follows each', async () => {
    const { g, sendText } = await openA([agent('a1', 'Want me to open a PR?')])
    expect(g.state.settings.quickReplyMode).toBe('both')
    expect(names(g)).toEqual(expect.arrayContaining(['▷ Yes, do it', '▷ No', 'Continue', 'Replies: Both']))

    await g.input.menu(MENU_REPLY_MODE)
    await vi.advanceTimersByTimeAsync(400)
    expect(g.state.settings.quickReplyMode).toBe('smart')
    expect(g.peek.notice).toBe('Quick replies: Smart only')
    // Suggestions only: no fixed reply, and the switch still last.
    expect(names(g)).toEqual(['Record hands-free', 'Snap & Ask', '▷ Yes, do it', '▷ No', 'Replies: Smart only'])

    await g.input.menu(MENU_REPLY_MODE)
    await vi.advanceTimersByTimeAsync(400)
    expect(g.state.settings.quickReplyMode).toBe('fixed')
    expect(names(g)).toEqual(['Record hands-free', 'Snap & Ask', 'Continue', 'Ship it', 'Explain briefly', 'Stop and summarize', 'Replies: Default only'])
    await g.input.menu(MENU_QUICK)
    expect(sendText.mock.calls.at(-1)?.[1]).toBe('Continue')

    await g.input.menu(MENU_REPLY_MODE)
    await vi.advanceTimersByTimeAsync(400)
    expect(g.state.settings.quickReplyMode).toBe('both')
    expect(names(g).at(-1)).toBe('Replies: Both')
    for (const name of ['Replies: Both', 'Replies: Smart only', 'Replies: Default only']) expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(32)
  })

  it('the Replies item changes the mode even with more pages than the page menu lists', async () => {
    const { g } = await openA([agent('a1', 'Want me to open a PR?')])
    const extra = Array.from({ length: 30 }, (_, i) => ({ id: `thread:m1:p${i}` as const, machineId: 'm1', threadId: `p${i}`, title: `Page ${i}`, updates: 'timer' as const }))
    g.state.settings = { ...g.state.settings, threadPages: extra, pages: [...g.state.settings.pages, ...extra.map(p => p.id)] }
    const before = g.peek.page
    await g.input.menu(MENU_REPLY_MODE)
    await vi.advanceTimersByTimeAsync(400)
    expect(g.state.settings.quickReplyMode).toBe('smart')
    expect(g.peek.page).toBe(before)
  })

  it('the Replies item is ignored while a send countdown holds the glasses', async () => {
    const { g } = await openA([agent('a1', 'Want me to open a PR?')])
    const lock = g.controller as unknown as { hold: unknown }
    lock.hold = { cancel() {} }
    await g.input.menu(MENU_REPLY_MODE)
    await vi.advanceTimersByTimeAsync(400)
    expect(g.state.settings.quickReplyMode).toBe('both')
    expect(g.peek.notice).not.toBe('Quick replies: Smart only')
    lock.hold = null
  })

  it('Smart only falls back to the fixed replies when the last message suggests nothing', async () => {
    const { g, update } = await openA([agent('a1', 'Done. The build is green and the branch is pushed.')])
    g.state.settings = { ...g.state.settings, quickReplyMode: 'smart' }
    await update({})
    expect(names(g)).toEqual(['Record hands-free', 'Snap & Ask', 'Continue', 'Ship it', 'Explain briefly', 'Stop and summarize', 'Replies: Smart only'])
    // Something to answer arrives: the suggestions replace the fixed replies.
    await update({ messages: [agent('a1', 'Done.'), user('u2', 'and the PR?'), agent('a2', 'Want me to open a PR?')] })
    expect(names(g)).toEqual(['Record hands-free', 'Snap & Ask', '▷ Yes, do it', '▷ No', 'Replies: Smart only'])
  })

  it('Smart only keeps a suggestion that repeats a fixed reply, since the fixed one is not shown', async () => {
    const { g, update } = await openA([agent('a1', 'Should I continue or stop?')])
    expect(names(g).filter(n => n.startsWith('▷'))).toEqual(['▷ Stop'])
    g.state.settings = { ...g.state.settings, quickReplyMode: 'smart' }
    await update({})
    expect(names(g).filter(n => n.startsWith('▷'))).toEqual(['▷ Continue', '▷ Stop'])
  })

  it('while recording, the menu has no Replies switch', async () => {
    const { g } = await openA([agent('a1', 'Want me to open a PR?')])
    const peek = g.controller as unknown as { threadMenu(): Array<[number, string]>; recorder: { busy: boolean } }
    expect(peek.threadMenu().map(([id]) => id)).toContain(MENU_REPLY_MODE)
    Object.defineProperty(peek.recorder, 'busy', { get: () => true, configurable: true })
    expect(peek.threadMenu().map(([id]) => id)).not.toContain(MENU_REPLY_MODE)
  })

  it('no suggestions while the agent works, while a question waits, or after the user replied', async () => {
    const { g, update } = await openA([agent('a1', 'Want me to open a PR?')])
    expect(names(g)).toContain('▷ Yes, do it')

    g.threads.get('a')!.status = 'running'
    await update({})
    expect(names(g).some(n => n.startsWith('▷'))).toBe(false)
    expect(names(g)).toContain('Continue')
    g.threads.get('a')!.status = 'idle'

    await update({ requests: [{ kind: 'approval', requestId: 'r1', itemId: 'i1', what: 'Run a command?', detail: 'ls', options: [] } as unknown as ThreadLive['requests'][number]] })
    expect(names(g).some(n => n.startsWith('▷'))).toBe(false)

    await update({ messages: [agent('a1', 'Want me to open a PR?'), user('u2', 'yes')] })
    expect(names(g).some(n => n.startsWith('▷'))).toBe(false)
  })

  it('a reply that is still streaming changes nothing; the menu changes once it settles', async () => {
    const { g, update } = await openA([user('u1', 'go')])
    const before = g.pages.length
    await update({ messages: [user('u1', 'go'), agent('a1', 'Want me', true)] })
    await update({ messages: [user('u1', 'go'), agent('a1', 'Want me to open', true)] })
    await update({ messages: [user('u1', 'go'), agent('a1', 'Want me to open a PR?', true)] })
    expect(g.pages.length).toBe(before)
    await update({ messages: [user('u1', 'go'), agent('a1', 'Want me to open a PR?')] })
    expect(g.pages.length).toBe(before + 1)
    expect(names(g)).toContain('▷ Yes, do it')
  })

  it('a click while a newer page is still on its way sends nothing, not the newer suggestion in the same place', async () => {
    const { g, sendText, update } = await openA([agent('a1', 'Want me to open a PR?')])
    expect(names(g)).toContain('▷ Yes, do it')
    // The next page takes a while over BLE: the glasses still show "Yes, do it" / "No".
    let land: () => void = () => {}
    g.bridge.rebuildPageContainer = page => new Promise<boolean>(resolve => { land = () => { g.pages.push(page); resolve(true) } })
    await update({ messages: [agent('a1', 'Want me to open a PR?'), user('u2', 'hmm'), agent('a2', 'Should I use React or Vue?')] })
    await g.input.menu(MENU_SMART)
    expect(sendText).not.toHaveBeenCalled()
    expect(g.peek.notice).toBe('That suggestion is out of date. Nothing sent.')
    // Once the new page is up, its first item sends what it shows.
    land()
    await vi.advanceTimersByTimeAsync(400)
    land()
    await vi.advanceTimersByTimeAsync(400)
    expect(names(g)).toEqual(expect.arrayContaining(['▷ React', '▷ Vue']))
    await g.input.menu(MENU_SMART)
    expect(sendText.mock.calls.map(c => c[1])).toEqual(['React'])
  })

  it('when the glasses refuse the newer page, the old menu stays answerable only as out of date', async () => {
    const { g, sendText, update } = await openA([agent('a1', 'Want me to open a PR?')])
    const accept = g.bridge.rebuildPageContainer
    g.bridge.rebuildPageContainer = async () => false
    await update({ messages: [agent('a1', 'Want me to open a PR?'), user('u2', 'hmm'), agent('a2', 'Should I use React or Vue?')] })
    expect(names(g)).toContain('▷ Yes, do it')
    await g.input.menu(MENU_SMART)
    expect(sendText).not.toHaveBeenCalled()
    expect(g.peek.notice).toBe('That suggestion is out of date. Nothing sent.')
    g.bridge.rebuildPageContainer = accept
    await update({ messages: [agent('a1', 'Want me to open a PR?'), user('u2', 'hmm'), agent('a2', 'Should I use React or Vue?')] })
    await vi.advanceTimersByTimeAsync(3000)
    expect(names(g)).toContain('▷ Vue')
    await g.input.menu(MENU_SMART + 1)
    expect(sendText.mock.calls.map(c => c[1])).toEqual(['Vue'])
  })

  it('an edit to the settled message that keeps its length gives new suggestions, and the old ones go out of date', async () => {
    const { g, sendText, update } = await openA([agent('a1', 'Red or tan?')])
    expect(names(g)).toEqual(expect.arrayContaining(['▷ Red', '▷ Tan']))
    await update({ messages: [agent('a1', 'Red or sky?')] })
    expect(names(g)).toEqual(expect.arrayContaining(['▷ Red', '▷ Sky']))
    expect(names(g)).not.toContain('▷ Tan')
    await g.input.menu(MENU_SMART + 1)
    expect(sendText.mock.calls.map(c => c[1])).toEqual(['sky'])
  })

  it('a newer message with the very same suggestions keeps the menu, and a click answers the newer one', async () => {
    const { g, sendText, update } = await openA([agent('a1', 'Ready to ship?')])
    const before = g.pages.length
    await update({ messages: [agent('a1', 'Ready to ship?'), user('u2', 'wait'), agent('a2', 'Ready to merge?')] })
    expect(g.pages.length).toBe(before)
    await g.input.menu(MENU_SMART)
    expect(sendText.mock.calls.map(c => c[1])).toEqual(['Yes.'])
  })

  it('a suggestion that repeats a fixed reply is not shown twice', async () => {
    const { g } = await openA([agent('a1', 'Continue, or stop and summarize?')])
    expect(names(g).filter(n => /continue/i.test(n))).toEqual(['Continue'])
    expect(names(g).some(n => n.startsWith('▷'))).toBe(false)
  })

  it('fixed quick replies still send exactly as before', async () => {
    const { g, sendText } = await openA([agent('a1', 'Done, all green.')])
    expect(names(g).some(n => n.startsWith('▷'))).toBe(false)
    await g.input.menu(MENU_QUICK)
    expect(sendText.mock.calls[0][1]).toBe('Continue')
    expect(g.peek.notice).toBe('● sent: Continue')
  })
})
