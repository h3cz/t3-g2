import type { Net } from './net'
import { DEFAULT_SETTINGS, loadSettings, normalizePages, pagePrompt, saveSettings, UPDATE_RULE, threadPageId, type NewThreadSettings, type Page, type PageUpdates, type ThreadPage } from './settings'
import { CANDIDATE_ORIGINS } from './config'
import { diagnose, type DiagStep } from './t3/diagnose'
import { exchangePairing, fetchDescriptor, type Descriptor } from './t3/http'
import { canOperate } from './t3/launch'
import { askingFirst } from './t3/pinned'
import { DEMO_ID, DEMO_PAGE_THREAD, DemoMachine } from './t3/demo'
import { Machine, type LinkState, type MachineRecord } from './t3/machine'
import { parsePairing } from './t3/pairing'
import { sessionExpired, type Store } from './t3/session'
import { deserializeShell, serializeShell, shellCacheKey } from './t3/shellCache'
import type { ShellState } from './t3/shellStore'
import type { PinnedThread, ShellSnapshot } from './t3/types'

export interface MachineView {
  id: string
  label: string
  host: string
  link: LinkState
  error: string | null
  canOperate: boolean
  threadCount: number
}

export interface FoundMachine {
  origin: string
  label: string
  os: string
}

export type Phase = 'loading' | 'unpaired' | 'ready'

export interface FleetState {
  phase: Phase
  machines: MachineView[]
  defaultMachineId: string | null
  threads: PinnedThread[]
  /** Open threads that are not pinned, newest first, across every machine. */
  others: PinnedThread[]
  settings: NewThreadSettings
  notice: string | null
  /** Server-side default theme, populated lazily from the first live machine. Null until fetched. */
  serverTheme: { theme: string; appearance: string } | null
  /** True while at least one machine is showing cached (pre-connection) threads. */
  syncing: boolean
}

type Listener = (state: FleetState) => void
/** The glasses screen, if one is connected. Returns false when it is busy (recording, sending). */
export type OpenHandler = (machineId: string, threadId: string) => boolean | Promise<boolean>

const MACHINES_KEY = 't3g2.machines'
const DEFAULT_KEY = 't3g2.defaultMachine'
const DEMO_KEY = 't3g2.demo'

/** How often a machine's shell may be written to the cache (wall-clock). */
const SHELL_CACHE_THROTTLE_MS = 10_000
/** How long after first render before refreshServerTheme is allowed to run. */
const SERVER_THEME_DELAY_MS = 3_000

/** Every paired T3 server, merged into one pinned list, plus the defaults for starting new threads. */
export class Fleet {
  state: FleetState = { phase: 'loading', machines: [], defaultMachineId: null, threads: [], others: [], settings: DEFAULT_SETTINGS, notice: null, serverTheme: null, syncing: false }
  private machines = new Map<string, Machine>()
  private listeners = new Set<Listener>()
  private openHandler: OpenHandler | null = null
  /** A short instruction from the glasses for whoever holds the phone, e.g. while Snap & Ask's camera is open. */
  phonePrompt: string | null = null
  private promptListeners = new Set<() => void>()
  private flush: ReturnType<typeof setTimeout> | undefined
  /** Machine ids that are currently showing cached (pre-connection) threads. */
  private syncingMachines = new Set<string>()
  /** Timestamp of the first recompute(true) call — used to gate refreshServerTheme. */
  private firstPaint = 0
  /** Per-machine shell cache save state: when it was last saved and any pending throttle timer. */
  private shellCacheSaveAt = new Map<string, number>()
  private shellCacheSaveTimer = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(
    private readonly net: Net,
    private readonly store: Store,
    private readonly clientLabel: string,
  ) {}

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The phone page listens here for prompts from the glasses; kept apart from `state` so a prompt never re-renders the glasses. */
  subscribePrompt(listener: () => void): () => void {
    this.promptListeners.add(listener)
    return () => this.promptListeners.delete(listener)
  }

  /** Shows (or, with null, clears) a prompt on the phone page. */
  setPhonePrompt(text: string | null) {
    if (this.phonePrompt === text) return
    this.phonePrompt = text
    for (const listener of this.promptListeners) listener()
  }

  /** Registered by the glasses UI so the phone page can send a thread to it. */
  setOpenHandler(handler: OpenHandler | null) { this.openHandler = handler }

  /** Open a thread on the glasses. `no-glasses` when none are connected, `busy` mid-recording. */
  async openOnGlasses(machineId: string, threadId: string): Promise<'ok' | 'busy' | 'no-glasses'> {
    if (!this.openHandler) return 'no-glasses'
    return (await this.openHandler(machineId, threadId)) ? 'ok' : 'busy'
  }

  machine(id: string | null | undefined): Machine | undefined {
    return id ? this.machines.get(id) : undefined
  }

  get defaultMachine(): Machine | undefined {
    return this.machine(this.state.defaultMachineId) ?? this.machines.values().next().value
  }

  async init() {
    // E: read the fixed keys in parallel (settings uses its own helper but reads the same store).
    const [settings, machinesRaw, defaultMachineId, demo] = await Promise.all([
      loadSettings(this.store),
      this.store.get(MACHINES_KEY),
      this.store.get(DEFAULT_KEY),
      this.store.get(DEMO_KEY),
    ])
    let records: MachineRecord[] = []
    try { records = JSON.parse(machinesRaw ?? '[]') } catch { records = [] }
    const expired = records.filter(r => sessionExpired(r.session))
    records = records.filter(r => !sessionExpired(r.session))
    this.state = { ...this.state, settings, defaultMachineId, notice: expired.length ? `${expired.map(r => r.label).join(', ')}: session expired. Pair again.` : null }
    // Load each machine's cached shell in parallel, then attach with the cache pre-loaded.
    const cacheRaws = await Promise.all(records.map(r => this.store.get(shellCacheKey(r.id))))
    for (let i = 0; i < records.length; i++) {
      const cached = deserializeShell(cacheRaws[i], records[i].session.origin)
      this.attach(records[i], cached ?? undefined)
    }
    if (demo) this.attachDemo(demo === 'showcase')
    if (expired.length) await this.persist()
    this.recompute(true)
    void this.upgradeRoutes()
    setInterval(() => void this.upgradeRoutes(), 60_000)
    // Snoozes end on the clock, not on a server event; re-evaluate the list so woken threads reappear.
    setInterval(() => this.recompute(), 30_000)
  }

  /**
   * The Even app can open secure sockets to https hosts but not reliably to plain-http addresses, and
   * sending needs a socket. If a machine we reach over http is also reachable over https, move to that.
   * The same session works on either route, so nobody has to pair again.
   */
  async upgradeRoutes() {
    const secure = CANDIDATE_ORIGINS.filter(origin => origin.startsWith('https:'))
    if (!secure.length) return
    for (const machine of [...this.machines.values()]) {
      if (machine.session.origin.startsWith('https:')) continue
      for (const origin of secure) {
        const descriptor = await fetchDescriptor(this.net, origin, 4_000).catch(() => null)
        if (descriptor?.environmentId !== machine.id) continue
        machine.stop()
        this.attach({ ...machine.record, session: { ...machine.session, origin } })
        await this.persist()
        this.recompute(true)
        break
      }
    }
  }

  diagnose(id: string): Promise<DiagStep[]> {
    const machine = this.machines.get(id)
    return machine ? diagnose(this.net, machine.session) : Promise.resolve([])
  }

  private attach(record: MachineRecord, cachedShell?: ShellSnapshot) {
    this.machines.get(record.id)?.stop()
    const id = record.id
    const machine = new Machine(
      this.net,
      record,
      (immediate?: boolean) => {
        // B: first live data triggers an immediate recompute; subsequent updates use the debounce.
        if (immediate && this.syncingMachines.has(id)) this.syncingMachines.delete(id)
        this.recompute(immediate)
      },
      machineId => void this.authLost(machineId),
      (shell, fromSnapshot) => this.onShellUpdate(id, record.session.origin, shell, fromSnapshot),
    )
    if (cachedShell) {
      machine.loadCachedShell(cachedShell)
      this.syncingMachines.add(id)
    }
    this.machines.set(id, machine)
    machine.start()
  }

  private attachDemo(showcase = false) {
    this.machines.get(DEMO_ID)?.stop()
    const demo = new DemoMachine(this.net, () => this.recompute(), showcase)
    this.machines.set(DEMO_ID, demo)
    demo.start()
  }

  /** Sample threads that work without a server. Remembered across launches until removed. */
  async startDemo(showcase = false) {
    this.attachDemo(showcase)
    if (!this.state.defaultMachineId || !this.machines.has(this.state.defaultMachineId)) this.state = { ...this.state, defaultMachineId: DEMO_ID }
    await this.store.set(DEMO_KEY, showcase ? 'showcase' : '1')
    // The demo comes with one page made by a thread, so that feature can be tried without a server.
    const page = { id: threadPageId(DEMO_ID, DEMO_PAGE_THREAD), machineId: DEMO_ID, threadId: DEMO_PAGE_THREAD, title: 'PRs & deploys', updates: 'timer' as const }
    const { threadPages, pages } = this.state.settings
    if (!threadPages.some(p => p.id === page.id)) await this.updateSettings({ threadPages: [...threadPages, page], pages: [...pages, page.id] })
    await this.persist()
    this.recompute(true)
  }

  get demoActive() { return this.machines.has(DEMO_ID) }

  async pair(host: string, code: string) {
    const target = parsePairing(host, code)
    const descriptor = await fetchDescriptor(this.net, target.origin)
    const session = await exchangePairing(this.net, target, this.clientLabel)
    const record: MachineRecord = { id: descriptor.environmentId, label: descriptor.label, session }
    this.attach(record)
    if (!this.state.defaultMachineId || this.state.defaultMachineId === DEMO_ID) this.state = { ...this.state, defaultMachineId: record.id }
    this.state = { ...this.state, notice: null }
    await this.persist()
    this.recompute(true)
  }

  /** Looks for unpaired T3 servers at the given origins. Unreachable ones are simply absent. */
  async discover(origins: string[]): Promise<FoundMachine[]> {
    const probed = await Promise.all(origins.map(async origin => {
      try { return { origin, descriptor: await fetchDescriptor(this.net, origin, 4_000) as Descriptor } } catch { return null }
    }))
    const seen = new Set<string>()
    const found: FoundMachine[] = []
    for (const hit of probed) {
      if (!hit || this.machines.has(hit.descriptor.environmentId) || seen.has(hit.descriptor.environmentId)) continue
      seen.add(hit.descriptor.environmentId)
      found.push({ origin: hit.origin, label: hit.descriptor.label, os: hit.descriptor.platform?.os ?? '' })
    }
    return found
  }

  async remove(id: string) {
    if (id === DEMO_ID) await this.store.remove(DEMO_KEY)
    this.machines.get(id)?.stop()
    this.machines.delete(id)
    this.syncingMachines.delete(id)
    // Clear the shell cache so a re-paired machine never shows stale data from a previous session.
    if (id !== DEMO_ID) void this.store.remove(shellCacheKey(id))
    clearTimeout(this.shellCacheSaveTimer.get(id))
    this.shellCacheSaveTimer.delete(id)
    this.shellCacheSaveAt.delete(id)
    if (this.state.defaultMachineId === id) this.state = { ...this.state, defaultMachineId: this.machines.keys().next().value ?? null }
    await this.persist()
    this.recompute(true)
  }

  private async authLost(id: string) {
    const label = this.machines.get(id)?.record.label ?? 'A server'
    await this.remove(id)
    this.state = { ...this.state, notice: `${label} rejected this device. Pair it again.` }
    this.recompute(true)
  }

  async setDefaultMachine(id: string) {
    this.state = { ...this.state, defaultMachineId: id }
    await this.store.set(DEFAULT_KEY, id)
    this.recompute(true)
  }

  /** Shows or hides a page on the glasses. The last page cannot be hidden. */
  async setPageEnabled(page: Page, on: boolean) {
    const { pages, threadPages, startPage } = this.state.settings
    const next = normalizePages(on ? [...pages, page] : pages.filter(p => p !== page), threadPages)
    if (!on && next.length === pages.length) return // it was the only one
    await this.updateSettings({ pages: next, startPage: next.includes(startPage) ? startPage : next[0] })
  }

  /** Makes a thread into a glasses page, telling it how to write one. */
  async adoptPage(machineId: string, threadId: string, updates: PageUpdates = 'timer') {
    const machine = this.machines.get(machineId)
    const thread = machine?.thread(threadId)
    if (!machine || !thread) throw new Error('That thread is no longer available.')
    await machine.sendText(thread, `${pagePrompt(updates)} keep showing what this thread is about.`)
    await this.addPage({ id: threadPageId(machineId, threadId), machineId, threadId, title: thread.title, updates })
  }

  /** Starts a thread that builds a page from a description. */
  async makePage(description: string, updates: PageUpdates = 'timer') {
    const machine = this.defaultMachine
    if (!machine) throw new Error('No T3 machine paired.')
    const title = `Glasses page: ${description.slice(0, 40)}`
    const threadId = await machine.launch({ settings: this.state.settings, title, text: `${pagePrompt(updates)}\n\n${description}` })
    await this.addPage({ id: threadPageId(machine.id, threadId), machineId: machine.id, threadId, title: description.slice(0, 24), updates })
  }

  private async addPage(page: ThreadPage) {
    const { threadPages, pages } = this.state.settings
    if (threadPages.some(p => p.id === page.id)) return
    await this.updateSettings({ threadPages: [...threadPages, page], pages: [...pages, page.id] })
  }

  async removePage(id: Page) {
    const { threadPages, pages, startPage } = this.state.settings
    const nextPages = normalizePages(pages.filter(p => p !== id), threadPages.filter(p => p.id !== id))
    await this.updateSettings({
      threadPages: threadPages.filter(p => p.id !== id),
      pages: nextPages,
      startPage: nextPages.includes(startPage) ? startPage : nextPages[0],
    })
  }

  /** Changes how a page keeps itself current, and tells the thread behind it. */
  async setPageUpdates(id: Page, updates: PageUpdates) {
    const page = this.state.settings.threadPages.find(p => p.id === id)
    if (!page || page.updates === updates) return
    await this.updateSettings({ threadPages: this.state.settings.threadPages.map(p => (p.id === id ? { ...p, updates } : p)) })
    const machine = this.machines.get(page.machineId)
    const thread = machine?.thread(page.threadId)
    if (machine && thread) await machine.sendText(thread, `Change how this page updates. ${UPDATE_RULE[updates]} Replace any earlier schedule or webhook for this page, then reply with the whole page.`).catch(() => undefined)
  }

  async renamePage(id: Page, title: string) {
    await this.updateSettings({ threadPages: this.state.settings.threadPages.map(p => (p.id === id ? { ...p, title } : p)) })
  }

  async updateSettings(patch: Partial<NewThreadSettings>) {
    const settings = { ...this.state.settings, ...patch }
    this.state = { ...this.state, settings }
    await saveSettings(this.store, settings)
    // D: when the user (re)selects Follow T3, force-refresh the server theme immediately.
    if (patch.theme === 'follow-t3') {
      for (const m of this.machines.values()) m.invalidateConfigCache()
    }
    this.recompute(true)
  }

  private async persist() {
    await this.store.set(MACHINES_KEY, JSON.stringify([...this.machines.values()].filter(m => m.id !== DEMO_ID).map(m => m.record)))
    if (this.state.defaultMachineId) await this.store.set(DEFAULT_KEY, this.state.defaultMachineId)
    else await this.store.remove(DEFAULT_KEY)
  }

  /** Coalesces bursts of stream events so the glasses are not redrawn faster than BLE can follow. */
  private recompute(immediate = false) {
    const run = () => {
      this.flush = undefined
      if (!this.firstPaint) this.firstPaint = Date.now()
      const machines = [...this.machines.values()]
      const threads = askingFirst(machines.flatMap(m => m.pinned()))
      const pageThreads = new Set(this.state.settings.threadPages.map(p => p.id))
      const others = machines.flatMap(m => m.others()).filter(t => !pageThreads.has(threadPageId(t.machineId, t.id))).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      this.state = {
        ...this.state,
        phase: this.state.phase === 'loading' && !immediate ? 'loading' : machines.length ? 'ready' : 'unpaired',
        threads,
        others,
        syncing: this.syncingMachines.size > 0,
        machines: machines.map(m => ({
          id: m.id, label: m.record.label, host: new URL(m.session.origin).host, link: m.link, error: m.error,
          canOperate: canOperate(m.session), threadCount: m.pinned().length,
        })),
      }
      for (const listener of this.listeners) listener(this.state)
      // Lazily fetch the server's default theme from the first live machine.
      void this.refreshServerTheme()
    }
    if (immediate) { clearTimeout(this.flush); run(); return }
    this.flush ??= setTimeout(run, 150)
  }

  /**
   * Called by each machine after every shell change. Throttles writes to the cache so incremental
   * stream events do not hammer storage, but always saves immediately on the first snapshot.
   */
  private onShellUpdate(machineId: string, origin: string, shell: ShellState, fromSnapshot: boolean): void {
    if (machineId === DEMO_ID) return
    const save = () => {
      this.shellCacheSaveAt.set(machineId, Date.now())
      void this.store.set(shellCacheKey(machineId), serializeShell(shell, origin))
    }
    const lastSave = this.shellCacheSaveAt.get(machineId) ?? 0
    const elapsed = Date.now() - lastSave
    clearTimeout(this.shellCacheSaveTimer.get(machineId))
    if (fromSnapshot || elapsed >= SHELL_CACHE_THROTTLE_MS) {
      save()
    } else {
      const delay = SHELL_CACHE_THROTTLE_MS - elapsed
      this.shellCacheSaveTimer.set(machineId, setTimeout(save, delay))
    }
  }

  /**
   * Fetches the server-wide default theme from the first live non-demo machine.
   * Only runs when settings.theme === 'follow-t3' and not before ~3 s after first paint.
   * Clears serverTheme when no live non-demo machine is available.
   * Validates post-await that the machine is still live before applying the result.
   */
  private serverThemeFetching = new Set<string>()
  private async refreshServerTheme() {
    // D: only relevant when the user has Follow T3 selected.
    if (this.state.settings.theme !== 'follow-t3') return
    // D: don't fire until ~3 s after first paint so it does not compete with the initial data fetch.
    if (!this.firstPaint || Date.now() - this.firstPaint < SERVER_THEME_DELAY_MS) return

    const live = [...this.machines.values()].find(m => m.link === 'live' && m.id !== DEMO_ID)
    if (!live) {
      // No live non-demo machine → clear any stale serverTheme.
      if (this.state.serverTheme !== null) {
        this.state = { ...this.state, serverTheme: null }
        for (const listener of this.listeners) listener(this.state)
      }
      return
    }
    if (this.serverThemeFetching.has(live.id)) return
    this.serverThemeFetching.add(live.id)
    const fetchingId = live.id
    try {
      const cfg = await live.config()
      // Re-validate: the machine must still exist and still be live.
      const current = this.machines.get(fetchingId)
      if (!current || current.link !== 'live') return
      const next = { theme: cfg.defaultTheme, appearance: cfg.defaultAppearance }
      const cur = this.state.serverTheme
      if (cur?.theme !== next.theme || cur?.appearance !== next.appearance) {
        this.state = { ...this.state, serverTheme: next }
        for (const listener of this.listeners) listener(this.state)
      }
    } catch { /* silent — Follow T3 falls back to 'even' */ } finally {
      this.serverThemeFetching.delete(fetchingId)
    }
  }
}
