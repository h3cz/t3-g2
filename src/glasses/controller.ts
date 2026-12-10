import type {
  AudioInputSource as AudioSource,
  EvenAppBridge,
  EvenHubEvent,
  OsEventTypeList as EventType,
} from '@evenrealities/even_hub_sdk'
import { holdInput, startSendHold, type SendHold } from '../audio/hold'
import { Recorder } from '../audio/recorder'
import { AUDIO_PROBLEM_TEXT, audioProblem, durationMs, peak, pcm16ToWav } from '../audio/wav'
import type { Fleet, FleetState } from '../fleet'
import { currentStep, emptyLive, type PendingRequest, type ThreadLive } from '../t3/activity'
import { isThreadPage, nextQuickReplyMode, pagePrompt, PAGES, quickReplyModeLabel, threadPageId, voiceText, type NewThreadSettings, type Page, type PageUpdates, type ThreadPage } from '../settings'
import { isMissing, RESET_TEXT, type Insights } from '../t3/insights'
import { families, limitWarnings, visibleLimits, type LimitAccount } from '../t3/limits'
import { PHOTO_TEXT, VOICE_ANSWER } from '../t3/send'
import { DestinationChangedError, modelOffered, projectOn, SCRATCH, type Attachment, type StillValid } from '../t3/launch'
import { CameraUnavailableError, takePhoto } from '../camera/photo'
import type { Machine, OpenThread } from '../t3/machine'
import type { ServerConfig } from '../t3/serverConfig'
import { isBusy } from '../t3/pinned'
import type { PinnedThread, ThreadMessage } from '../t3/types'
import { clipWidth, fitWidth, SAFETY_PX, SCREEN_H, textWidth, wrapWidth } from './font'
import {
  age, alignRight, BAR_W, chatsHeader, MARK, plainText, chatBar, chatView, clock, FULL_W, LIST_ROWS, listLayers,
  listHeader, listStart, levelGlyph, markFor, rowsH, rowY, scrollbar, spinner, TEXT_W, THREAD_BODY_ROWS,
  attentionFirst, buildRows, CLOCK_W, formatClock, listDetail, loadedFor, PAGE_SIZE, TITLE_SIDE_W, titleBadge, SEP_KEY, type ListRow,
  approvalView, choiceLayers, choiceStart, DONE_KEY, questionView, type AnswerView,
} from './screens'
import { freshWarnings, overBudget, snapshotOf, summarize, threadAlerts, type Alert, type SnapMap } from './alerts'
import { accountKey, approvalDecisions, askKey, dashboardLines, money, pageDots, pageWindow, taskKey, taskLines, todaySpend, usageAccounts, usageLines, type PageLine, type PageMachine } from './pages'
import { extractSvg, hashText, renderSvgPng, type RenderedImage } from './svgImage'
import { MEDIA_MARK, type Media } from './media'
import { decodePixels, MediaLoader, rerender, sniffMime, type Shown } from './mediaView'
import { isMediaMenuItem, mediaMenu, mediaMenuAction } from './mediaMenu'
import { crc32, MAX_TILES, toTiles, type RenderChoice, type RenderInfo } from './raster'
import { changedTiles, focusOf, sendOrder, type Lead, type Point } from './tileSync'
import {
  drawRect, fitScale, markView, nextMode, panBy, regionWindow, roomAround, sameView, segmentRegions, viewport, zoomBy, zoomSteps, type ZoomState,
} from './zoom'
import { contentChanged, initialScroll, jumpToBottom, scrollNewer, scrollOlder, visible, type ScrollState } from './scroll'
import {
  answerOf, ASK_SLOW_MS, ASK_TIMEOUT_MS, askPrompt, imageReference, namedByPath, parseAnswer, pickCouncil, regionRect, textBase64,
  type AskMode, type AskModel, type AskRegion,
} from './ask'
import { codexModel, generatedOf, generatePrompt, GENERATE_SLOW_MS, GENERATE_TIMEOUT_MS, pickGenerateMachine } from './generate'
import { stripImages } from './media'
import { latestSettledAssistant, MAX_SMART, SMART_MARK, smartReplies, type SmartReply } from './smartReplies'

type Sdk = typeof import('@evenrealities/even_hub_sdk')
type Screen = 'status' | 'list' | 'thread' | 'compose' | 'answer' | 'media' | 'generate'

const SEEN_KEY = 't3g2.seen'
const NOTICE_MS = 4_500
const RENDER_MS = 300
const LEVEL_SLOTS = 8
/** Items in the glasses' own menu (tap, then long press). */
const MENU_CANCEL_SEND = 1
const MENU_JUMP_TOP = 2
const MENU_RECORD = 3
const MENU_SEND_NOW = 4
const MENU_DISCARD = 5
const MENU_REFRESH = 6
const MENU_NEW_PAGE = 7
const MENU_BACK = 8
const MENU_TASK_RUN = 9
const MENU_TASK_PAUSE = 10
const MENU_PAGE_REFRESH = 11
/** Menu ids for quick replies: MENU_QUICK + the reply's index. */
const MENU_QUICK = 40
/** Menu ids for replies suggested from the agent's last message: MENU_SMART + the suggestion's index. */
const MENU_SMART = 50
/** Thread menu: cycles which quick replies the menu offers (Both, Smart only, Default only). */
const MENU_REPLY_MODE = 45
/** The glasses menu takes at most this many items. */
const MENU_MAX = 10
/** Fixed quick replies always kept in the menu ("Continue" never drops out for a suggestion). */
const MIN_FIXED = 2
/** Suggestions kept even when the fixed replies would fill the menu, so a yes/no pair still shows. */
const MIN_SMART = 2
/** How long an alert stays in the header. */
const ALERT_MS = 8_000
/** Menu ids for switching page: MENU_PAGE + the page's index in PAGES. */
const MENU_PAGE = 20
/** The page menu lists at most this many pages, so only MENU_PAGE to MENU_PAGE + 5 switch page. */
const PAGE_MENU_MAX = 6
const ROWS_TOTAL = 10
/** Body rows on the dashboard and usage pages, between the header and the status row. */
const PAGE_ROWS = ROWS_TOTAL - 2

/** Container ids/names are shared across screens; each screen uses a subset. */
const C = {
  head: [1, 'head'], side: [2, 'side'], status: [3, 'status'], body: [4, 'body'], bar: [5, 'bar'], selected: [6, 'selected'], input: [7, 'input'], prompt: [8, 'prompt'], thumb: [9, 'thumb'], clock: [10, 'clock'],
} as const

/** The glasses allow 8 text containers per page (one is the invisible input layer). */
const MAX_TEXT_BOXES = 7
/** Dropped first, if a page would have too many: the scrollbar, then the clock, then the dim layer. */
const SHED_ORDER: Slot[] = ['thumb', 'bar', 'clock', 'prompt']
const IMAGE_ID = 11

const encoder = new TextEncoder()
/** A menu label within the firmware's 32 UTF-8 bytes, cut on a character boundary. */
export function menuLabel(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim() || '·'
  if (encoder.encode(clean).length <= 32) return clean
  let out = ''
  for (const char of clean) {
    if (encoder.encode(`${out}${char}…`).length > 32) break
    out += char
  }
  return `${out.trimEnd()}…`
}
/** Suggested replies as one menu shows them: by item id, with the message they answer. */
interface SmartOnMenu { source: string; items: Map<number, SmartReply> }

/** The suggestions of `offer` that `menu` (as sent: deduped, labels fitted) shows, by item id. */
function onMenu(offer: { source: string; replies: SmartReply[] }, menu: ReadonlyArray<[number, string]>): SmartOnMenu | null {
  const items = new Map<number, SmartReply>()
  for (const [id, label] of menu) {
    const reply = id >= MENU_SMART && id < MENU_SMART + MAX_SMART ? offer.replies[id - MENU_SMART] : undefined
    if (reply && menuLabel(reply.label) === label) items.set(id, reply)
  }
  return items.size ? { source: offer.source, items } : null
}

/** How long a first tap stays armed, waiting for the second. */
const ARM_MS = 6_000
const MENU_ALLOW = 12
const MENU_DENY = 13
const MENU_OPEN_ALERT = 14
const MENU_VIEW_IMAGE = 15
const MENU_SNAP = 16
const IMAGE_NAME = 'image'
/** Marks a Snap & Ask (photo + voice) on the status row. */
const SNAP_MARK = '📷'
const imageName = (i: number) => (i ? `${IMAGE_NAME}${i + 1}` : IMAGE_NAME)

/** A picture on a page: a PNG for one of the glasses' image containers. */
interface ImageSlot { key: string; x: number; y: number; w: number; h: number; png: Uint8Array }
/** Where full-screen pictures go: everything under the header row. */
const MEDIA_BOX = { w: FULL_W, h: SCREEN_H - rowY(1) }
/**
 * Opening the glasses menu on a picture is "tap, then hold", and the tap arrives first. A tap's zoom or
 * mode change followed this soon by the hold is undone, so opening the menu leaves the view as it was.
 */
const TAP_HOLD_MS = 2500
/** The widest the picture header's hint may be, so its title or a notice keeps the rest of the row. */
const MEDIA_HINT_MAX = 288
type Slot = keyof typeof C

/** Text brightness, 0 (dimmest) to 4. */
const DIM = 2
const MID = 3
const BRIGHT = 4

const keyOf = (t: { machineId: string; id: string }) => `${t.machineId}:${t.id}`

/**
 * Where a Snap & Ask photo may go, fixed before the camera opens: the screen it was taken on, the machine,
 * and that machine's pairing (origin and session). A replacement pairing keeps the machine id, so the id
 * alone cannot tell the photo's destination from a different session on the same or another server.
 */
interface SnapDestination { screen: string; machineId: string; pairing: string }
/**
 * How long the glasses stay locked on Snap & Ask while the phone's camera is open. The Even app's camera
 * only answers once the user has pressed the shutter and confirmed on the phone (there is no camera on the
 * glasses and no automatic capture), so this is generous. A photo that still arrives later is offered, not
 * dropped.
 */
export const SNAP_CAPTURE_MS = 120_000
/** Shown on the phone page while Snap & Ask waits on its camera. */
export const PHONE_PROMPT_CAMERA = 'Snap & Ask: take the photo on this phone. Press the shutter, then confirm the photo.'
/** Shown on the phone page once the photo is back and waits for a tap on the glasses. */
export const PHONE_PROMPT_READY = 'Photo ready. Tap the glasses to record your question, or double tap to drop it.'
const pairingOf = (machine: Machine) => `${machine.session.origin}\n${machine.session.accessToken}`

/**
 * Where a voice message goes. Fixed when the recording stops, before the grace period, so opening another
 * thread (from the phone, say) while the message waits cannot send it somewhere else.
 */
type VoiceTarget =
  | { kind: 'reply'; machineId: string; thread: PinnedThread }
  | { kind: 'page'; page: ThreadPage }
  /**
   * A new thread from the compose screen. Everything the launch reads (machine, project, model, runtime and
   * voice settings) is captured with it, so changing the project or machine on the phone meanwhile cannot
   * launch it in another workspace or pair one machine with another machine's project.
   * `session` identifies the compose screen it was recorded on.
   */
  | { kind: 'new'; machineId: string | undefined; forPage: boolean; updates: PageUpdates; settings: NewThreadSettings; project: string; session: number }
  /** A question about the picture on screen (Ask about it, Ask council): goes to new threads on its machine. */
  | { kind: 'ask'; machineId: string; ask: AskSession }
  /** A brief for Generate picture: goes to a new thread on the machine picked when it started. */
  | { kind: 'generate'; machineId: string; gen: GenerateSession }

/** Menu ids of the answer view (and Show answer on the picture). Zoom to: MENU_ASK_ZOOM + the region's index. */
const MENU_ASK_SHOW = 77
const MENU_ASK_REDRAW = 78
const MENU_ASK_BACK = 79
const MENU_ASK_ZOOM = 80
/** Zoom to items in the answer view: its menu holds these plus Show redraw and Back to picture. */
const ASK_ZOOM_MAX = 8
/** How long a reply from a thread whose status is unknown must stay unchanged to count as the answer. */
const ASK_SETTLE_MS = 3_000

/** One agent's answer to an ask: none yet, or its text with the regions and redraw it gave. */
interface AskAnswer {
  /** What the glasses call it (A · Claude); empty for a single ask. */
  label: string
  threadId: string
  live: ThreadLive | null
  blocked: boolean
  /**
   * A reply that looks final from a thread not in the feed yet (so whether it is still busy is unknown):
   * taken only once nothing has changed for ASK_SETTLE_MS, so a message before a tool call is not taken.
   */
  candidate: { text: string; timer: ReturnType<typeof setTimeout> } | null
  result: { text: string; regions: AskRegion[]; svg: string | null } | null
}

/**
 * Asking an agent about the picture on screen. Recording (the question, hands-free), sending (launching
 * the threads), waiting (for their replies, ASK_TIMEOUT_MS at most), then done or failed. While it is
 * not `hidden`, the media screen shows it instead of the picture; double tap cancels or goes back.
 */
interface AskSession {
  run: number
  mode: AskMode
  phase: 'recording' | 'sending' | 'waiting' | 'done' | 'failed'
  hidden: boolean
  machineId: string
  pairing: string
  threadId: string
  /** The picture asked about: its key in the viewer, name and source. */
  media: Media
  /** The models a council asks; empty for one agent (the saved model). */
  models: AskModel[]
  answers: AskAnswer[]
  message: string
  startedAt: number
  top: number
  handles: OpenThread[]
  timer: ReturnType<typeof setTimeout> | undefined
}

/** Generate picture, from the list menu or the picture menu; and Stop waiting / Back on its screen. */
const MENU_GENERATE = 17
const MENU_GEN_STOP = 18

/**
 * Generating a picture from a spoken brief (see generate.ts). Recording (the brief, hands-free), sending
 * (launching the thread), waiting (for a reply that links the picture, GENERATE_TIMEOUT_MS at most), then
 * the picture opens in the viewer, or it failed. The generate screen shows it; double tap cancels.
 */
interface GenerateSession {
  run: number
  phase: 'recording' | 'sending' | 'waiting' | 'failed'
  /** Where it was started from, and where cancelling goes back to. */
  from: 'list' | 'media'
  machineId: string
  pairing: string
  label: string
  /** The project the thread starts in: its ./generated/ folder is where the picture is saved. */
  projectId: string
  glassesMode: boolean
  model: string
  threadId: string
  live: ThreadLive | null
  blocked: boolean
  message: string
  startedAt: number
  handle: OpenThread | null
  timer: ReturnType<typeof setTimeout> | undefined
}

/** Chat reads bottom-up: a short conversation sits just above the live line, not under the title. */
const bottomAnchor = (lines: string[], rows: number) =>
  lines.length ? [...Array(Math.max(0, rows - lines.length)).fill(''), ...lines].join('\n') : ''

interface Box { slot: Slot; x: number; y: number; w: number; h: number; text: string; brightness: number }

/**
 * The glasses UI. Every screen fills all 10 rows of the display:
 *
 *   list    PINNED 6   ▶ 1   ★ 1
 *           > ▶ glases                      3:12 │
 *             ○ local                         8m │
 *
 *   thread  glases                       ▶ 3:12
 *           ▅ $ npm test
 *           …chat, newest at the bottom…        █
 */
export class GlassesController {
  private screen: Screen = 'status'
  private created = false
  private layout = ''
  private sent = new Map<Slot, string>()
  private bright = new Map<Slot, number>()
  private pinnedList: PinnedThread[] = []
  private otherList: PinnedThread[] = []
  private current: PinnedThread | null = null
  private live: ThreadLive = emptyLive()
  private openThread: OpenThread | null = null
  private scroll: ScrollState = initialScroll()
  private recorder: Recorder
  private sending = false
  /** The grace period before a voice message goes out; tap, then hold (or Cancel voice send in the menu) cancels it. */
  private hold: SendHold | null = null
  /** Where the voice message in the grace period or being sent goes; the compose screen shows its settings. */
  private queued: VoiceTarget | null = null
  /**
   * Snap & Ask: the photo taken on the phone, waiting for the voice question recorded after it. `dest`
   * is where it was taken (screen, machine and pairing); the pair only goes there, and is dropped with the
   * recording (cancel, discard, silence) or once the send settles.
   */
  private photo: { attachment: Attachment; dest: SnapDestination } | null = null
  /** The phone's camera is open for Snap & Ask. */
  private snapping = false
  /** Bumped when a Snap & Ask is abandoned (double tap, deadline, exit, unpair), so a photo arriving later is ignored. */
  private snapRun = 0
  /** Where the photo the camera is taking now is for (also after the deadline, while a late photo may still come). */
  private snapDest: SnapDestination | null = null
  /** The deadline passed with the phone's camera still open: a photo arriving now is offered as late. */
  private snapLate = false
  /** A photo back from the phone, waiting for a tap to record the question (or a double tap to drop it). */
  private snapReady: { attachment: Attachment; dest: SnapDestination; late: boolean } | null = null
  /** When the last voice send was cancelled, so the menu's Cancel arriving after the hold stays quiet. */
  private cancelledAt = 0
  private notice = ''
  private noticeTimer: ReturnType<typeof setTimeout> | undefined
  private renderTimer: ReturnType<typeof setTimeout> | undefined
  private seen: Record<string, string> = {}
  private rendering: Promise<void> = Promise.resolve()
  /** A hands-free recording: started from the menu, so it keeps going after the touchpad is released. */
  private latched = false
  private latest: { layout: string; boxes: Box[]; menu?: Array<[number, string]>; smart: SmartOnMenu | null; images?: ImageSlot[]; onImages?: (ok: boolean) => void; pictures: string; swap: boolean; focus?: Point } | null = null
  /**
   * Set once the glasses refuse a picture sent into a container that already showed one (see `swap` in
   * draw). Untested on hardware, so the first refusal turns swapping off for the rest of the session and
   * every new picture rebuilds the page instead.
   */
  private swapRefused = false
  /** A picture view changed while something else had the screen (the Even menu); drawn when the glasses are back. */
  private mediaRedraw = false
  /** Which way the last swipe moved a zoomed picture, so the tiles on that side go out first. */
  private panLead: Lead | null = null
  /** The layout of the newest draw asked for: picture tiles still going out for an older one are dropped. */
  private wanted = ''
  /** The picture keys of the newest draw asked for (see `swap` in draw). */
  private wantedPictures = ''
  /** The key of the picture each image container last took, by position: a swapped tile that is the same is not sent again. */
  private tileKeys: string[] = []
  private cursorKey = 'new'
  /** The top-level page the list screen shows. */
  private page: Page | null = null
  private pageTop = 0
  /** Index into the usage page's choices (its limits). */
  private pageCursor = 0
  /** A limit whose reset credit is waiting for a second tap to confirm. */
  /** Something waiting for a second tap to confirm: a reset credit, an approval, a task run. */
  private armedState: { kind: 'reset' | 'allow' | 'task'; key: string; until: number } | null = null
  /** A first tap waiting for the second, until it expires (so a stray tap minutes later cannot confirm it). */
  private get armed(): { kind: 'reset' | 'allow' | 'task'; key: string } | null {
    if (this.armedState && Date.now() > this.armedState.until) this.armedState = null
    return this.armedState
  }
  private set armed(value: { kind: 'reset' | 'allow' | 'task'; key: string } | null) {
    this.armedState = value ? { ...value, until: Date.now() + ARM_MS } : null
  }
  /** The provider whose accounts the Usage page is listing; null is the overview. */
  private usageDriver: string | null = null
  private pageImage: { key: string; png: RenderedImage | null } | null = null
  /** The last look at the threads, to notice what changed. */
  private lastSnap: SnapMap | null = null
  private limitActive = new Set<string>()
  private alert: (Alert & { until: number }) | null = null
  private alertTimer: ReturnType<typeof setTimeout> | undefined
  /** The live thread behind a thread page, while that page is showing. */
  private pageStream: { id: string; handle: OpenThread } | null = null
  private pageLive: ThreadLive = emptyLive()
  /** What the compose screen starts: a thread, or a thread that becomes a page. */
  private composeKind: 'thread' | 'page' = 'thread'
  /** How a page started by voice keeps itself current. */
  private composeUpdates: PageUpdates = 'timer'
  /** Bumped each time the compose screen opens, so a send can tell whether its compose screen is still up. */
  private composeSession = 0
  /** How many threads the list has loaded so far; grows by a page as you reach the end. */
  private loaded = PAGE_SIZE
  private listTop = 0
  private tick = 0
  private levels: string[] = []
  private composeModel = ''
  /** The server config of the machine the compose screen shows, once loaded (null: it could not be loaded). */
  private composeConfig: { machineId: string; config: ServerConfig | null } | null = null
  /** The machine was changed on the glasses since the compose screen opened. */
  private composeSwitched = false
  /** Which New thread setting a swipe changes; a tap switches between them. */
  private composeField: 'machine' | 'project' = 'machine'
  /** The question or approval being answered, and the answers so far. */
  private answer: {
    request: PendingRequest
    q: number
    cursor: number
    top: number
    chosen: Record<string, string[]>
    voiced: Record<string, Uint8Array>
  } | null = null

  constructor(
    private readonly sdk: Sdk,
    private readonly bridge: EvenAppBridge,
    private readonly fleet: Fleet,
    private readonly store: { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void> },
  ) {
    this.recorder = new Recorder(bridge, () => void this.stopAndSend())
  }

  async start() {
    try { this.seen = JSON.parse((await this.store.get(SEEN_KEY)) ?? '{}') } catch { this.seen = {} }
    this.bridge.onEvenHubEvent(event => this.onEvent(event))
    this.fleet.subscribe(state => void this.onFleet(state))
    this.fleet.setOpenHandler((machineId, threadId) => this.openFromPhone(machineId, threadId))
    // One clock drives timers, the activity spinner and the record meter. It only redraws what changed.
    setInterval(() => { this.tick++; this.refreshInsights(); void this.refresh() }, 1000)
    await this.onFleet(this.fleet.state)
  }

  // --- state -------------------------------------------------------------------------------

  private async onFleet(state: FleetState) {
    if (state.phase === 'loading') return this.showMessage('G2 for T3 Code', 'Connecting...')
    this.dropOrphanedSends()
    this.checkMediaPairings(state)
    if (state.phase === 'unpaired') {
      this.closeThreadStream()
      this.stopGenerate()
      this.screen = 'status'
      return this.showMessage('G2 for T3 Code', 'Not connected.\n\nOpen this app on your phone\nand pair it with your T3 Code machine.\n\nTap to try the demo.')
    }
    if (!this.page || !state.settings.pages.includes(this.page)) this.page = state.settings.startPage
    this.pinnedList = state.threads
    this.otherList = state.others
    this.markFirstSeen()
    this.checkAlerts(state)
    if (this.screen === 'thread' && this.current) {
      const fresh = this.machineOf(this.current)?.thread(this.current.id)
      if (fresh) this.current = fresh
      return this.scheduleRender()
    }
    // Answering, composing or looking at a picture is not interrupted by the feed changing underneath it.
    if (this.screen === 'media' && this.ask?.phase === 'waiting') this.checkAsk(this.ask)
    if (this.gen) this.checkGenerateFleet(this.gen)
    if (this.screen === 'generate') return this.scheduleRender()
    if (this.screen === 'compose' || this.screen === 'media') return
    if (this.screen === 'answer') return this.scheduleRender()
    const unreachable = state.machines.length > 0 && state.machines.every(m => m.link !== 'live' && m.error)
    if (unreachable && !state.threads.length) {
      this.screen = 'status'
      return this.showMessage('G2 for T3 Code', `Can't reach your machine.\n\n${state.machines[0]?.error ?? ''}\nRetrying...`)
    }
    if (this.screen !== 'list') { this.screen = 'list'; this.layout = '' }
    return this.renderList()
  }

  private machineOf(thread: { machineId: string }): Machine | undefined {
    return this.fleet.machine(thread.machineId)
  }

  private markFirstSeen() {
    let changed = false
    for (const thread of [...this.pinnedList, ...this.otherList]) {
      if (!(keyOf(thread) in this.seen)) { this.seen[keyOf(thread)] = thread.updatedAt; changed = true }
    }
    if (changed) void this.store.set(SEEN_KEY, JSON.stringify(this.seen))
  }

  /** Pinned threads, then the rest, each with what needs you and what is new on top. */
  private get threads(): PinnedThread[] {
    if (this.page === 'chats') return attentionFirst(this.otherList, this.unread)
    // With no Chats page, the other chats follow the pinned ones in their own section.
    const others = this.fleet.state.settings.pages.includes('chats') ? [] : this.otherList
    return [...attentionFirst(this.pinnedList, this.unread), ...attentionFirst(others, this.unread)]
  }

  private unread = (thread: PinnedThread) => thread.updatedAt > (this.seen[keyOf(thread)] ?? '')

  private markSeen(thread: PinnedThread) {
    this.seen[keyOf(thread)] = thread.updatedAt
    void this.store.set(SEEN_KEY, JSON.stringify(this.seen))
  }

  // --- drawing -----------------------------------------------------------------------------

  /**
   * Draws a screen. The first draw of a layout rebuilds the page; later draws with the same layout only
   * push the containers whose text or brightness changed, which is flicker-free and cheap over BLE.
   */
  /**
   * `swap`: the pictures may change without the page being rebuilt. The page is then only rebuilt when the
   * containers' places change (so they must be in `nextLayout`), and a new picture in the same container is
   * sent on its own, skipping tiles whose key is unchanged: panning a zoomed picture costs its changed
   * tiles, not a rebuild and all four. Changed tiles go out nearest `focus` first (the picture's centre by
   * default), and once a newer draw is asked for, the rest of an older one's tiles are dropped. If the
   * glasses refuse a swapped tile, the page is rebuilt instead, and swapping stays off for the session.
   */
  private draw(nextLayout: string, nextBoxes: Box[], menu?: Array<[number, string]>, image?: ImageSlot | ImageSlot[], onImages?: (ok: boolean) => void, options: { swap?: boolean; focus?: Point } = {}): Promise<void> {
    const images = (Array.isArray(image) ? image : image ? [image] : []).slice(0, MAX_TILES)
    const swap = !!options.swap && !this.swapRefused
    const { focus } = options
    // Only the newest frame matters: a frame queued behind a slow BLE update is dropped rather than
    // painted late over a newer screen.
    // The firmware takes at most 10 menu items of 32 bytes each, and rejects the whole page otherwise.
    if (menu) {
      const ids = new Set<number>()
      menu = menu.filter(([id]) => (ids.has(id) ? false : (ids.add(id), true))).slice(0, 10).map(([id, name]) => [id, menuLabel(name)])
    }
    // The menu and picture are only applied when the page is rebuilt, so a change to either is a new layout.
    const pictures = images.map(i => i.key).join(',')
    const signature = `${nextLayout}|${menu ? menu.map(([id, name]) => `${id}=${name}`).join(',') : ''}|${swap ? `swap:${images.map(i => `${i.x},${i.y},${i.w}x${i.h}`).join(',')}` : pictures}`
    // Past the container limit the firmware rejects the whole page and keeps showing the old one, so
    // shed the least important layers instead.
    const boxes = [...nextBoxes]
    for (const slot of SHED_ORDER) {
      if (boxes.length <= MAX_TEXT_BOXES) break
      const at = boxes.findIndex(b => b.slot === slot)
      if (at >= 0) boxes.splice(at, 1)
    }
    if (boxes.length > MAX_TEXT_BOXES) console.error('[t3-g2] too many containers on', nextLayout, boxes.length)
    // The suggestions this menu carries, by item id, so a click sends what that menu showed.
    const smart = menu && this.smartOffer ? onMenu(this.smartOffer, menu) : null
    this.latest = { layout: signature, boxes, menu, smart, images, onImages, pictures, swap, focus }
    this.wanted = signature
    this.wantedPictures = pictures
    this.rendering = this.rendering.catch(() => {}).then(async () => {
      const frame = this.latest
      if (!frame) return
      this.latest = null
      const { layout, boxes, menu, smart, images, onImages, pictures, swap, focus } = frame
      // A newer frame is wanted: tiles for this one stop going out.
      const stale = () => this.wanted !== layout || this.wantedPictures !== pictures
      const tiles = images ?? []
      // A swap frame asked for before swapping was refused rebuilds like any other new picture.
      if (layout === this.layout && this.created && !(swap && this.swapRefused)) {
        // Same layout, so the very same menu items are on the glasses: they now answer this frame's message.
        this.smartOnGlasses = smart
        for (const box of boxes) {
          const text = box.text || ' '
          if (this.sent.get(box.slot) === text && this.bright.get(box.slot) === box.brightness) continue
          this.sent.set(box.slot, text)
          this.bright.set(box.slot, box.brightness)
          const [id, name] = C[box.slot]
          await this.bridge.textContainerUpgrade(new this.sdk.TextContainerUpgrade({
            containerID: id, containerName: name, content: text, textColor: box.brightness,
          })).catch(() => false)
        }
        // Without `swap` the picture keys are part of the layout: the same layout is the same pictures.
        const changed = swap ? changedTiles(this.tileKeys, tiles.map(t => t.key)) : []
        if (!changed.length) return
        let ok = true
        for (const i of sendOrder(tiles, changed, focus)) {
          if (stale()) return
          if (!(await this.sendTile(i, tiles[i]))) { ok = false; break }
        }
        if (ok) { if (!stale()) onImages?.(true); return }
        // The glasses refused a picture sent into a container that already showed one. Whether they take
        // that at all is unknown, so stop trying for this session and rebuild the page for this one.
        console.warn('[t3-g2] the glasses refused a swapped picture; rebuilding pages for new pictures from now on')
        this.swapRefused = true
        if (stale()) { this.layout = ''; return }
      }
      this.layout = layout
      this.sent.clear()
      this.bright.clear()
      this.tileKeys = []
      // Input goes to an empty full-screen layer underneath everything. The firmware animates a
      // scroll "bounce" on whichever container captures swipes; with nothing in it, nothing moves.
      const input = new this.sdk.TextContainerProperty({
        xPosition: 0, yPosition: 0, width: FULL_W, height: 288, containerID: C.input[0], containerName: C.input[1],
        content: ' ', isEventCapture: 1, paddingLength: 0, borderWidth: 0,
      })
      const textObject = [input, ...boxes.map(box => {
        const [id, name] = C[box.slot]
        const text = box.text || ' '
        this.sent.set(box.slot, text)
        this.bright.set(box.slot, box.brightness)
        return new this.sdk.TextContainerProperty({
          xPosition: box.x, yPosition: box.y, width: box.w, height: box.h,
          containerID: id, containerName: name, content: text, textColor: box.brightness,
          isEventCapture: 0, paddingLength: 0, borderWidth: 0,
        })
      })]
      // The menu is replaced wholesale on every rebuild, so each screen declares its own.
      const menuObject = menu
        ? new this.sdk.MenuContainerProperty({ menuItems: menu.map(([itemID, itemName]) => new this.sdk.MenuItemProperty({ itemID, itemName })) })
        : undefined
      const imageObject = images?.length ? images.map((image, i) => new this.sdk.ImageContainerProperty({
        xPosition: image.x, yPosition: image.y, width: image.w, height: image.h, containerID: IMAGE_ID + i, containerName: imageName(i),
      })) : undefined
      const page = {
        containerTotalNum: textObject.length + (imageObject?.length ?? 0), textObject,
        ...(imageObject ? { imageObject } : {}), ...(menuObject ? { menuObject } : {}),
      }
      let shown = true
      if (!this.created) {
        const result = await this.bridge.createStartUpPageContainer(new this.sdk.CreateStartUpPageContainer(page))
        // A reloaded WebView already owns a page; replace it instead.
        this.created = result === 0 || await this.bridge.rebuildPageContainer(new this.sdk.RebuildPageContainer(page))
        shown = this.created
        if (!this.created) console.error('[t3-g2] could not create the glasses page', result)
      } else if (!(await this.bridge.rebuildPageContainer(new this.sdk.RebuildPageContainer(page)))) {
        console.error('[t3-g2] page rebuild rejected', layout)
        shown = false
      }
      // The old page is still up if the glasses refused this one. Forget that this layout is showing, so
      // the next frame rebuilds instead of writing new text into the wrong page.
      if (!shown) { this.layout = ''; onImages?.(false); return }
      this.smartOnGlasses = smart
      // One at a time: the glasses take a picture over BLE in about a second and do not queue them.
      // Each tile is a separate call; once a newer screen is wanted, the rest of these are not sent.
      let ok = true
      for (const i of sendOrder(tiles, tiles.map((_, i) => i), focus)) {
        if (stale()) return
        if (!(await this.sendTile(i, tiles[i]))) { ok = false; break }
      }
      if (stale()) return
      onImages?.(ok)
    })
    return this.rendering
  }

  /** One picture into image container `i`; remembered as up only once the glasses took it. */
  private async sendTile(i: number, image: ImageSlot): Promise<boolean> {
    this.tileKeys[i] = ''
    const result = await this.bridge.updateImageRawData(new this.sdk.ImageRawDataUpdate({ containerID: IMAGE_ID + i, containerName: imageName(i), imageData: image.png })).catch(() => undefined)
    const ok = this.sdk.ImageRawDataUpdateResult.isSuccess(this.sdk.ImageRawDataUpdateResult.normalize(result))
    if (ok) this.tileKeys[i] = image.key
    return ok
  }

  /** Dim track and bright thumb, overlaid. */
  private barBoxes(bar: { track: string; thumb: string }, y: number, h: number): Box[] {
    return [
      { slot: 'bar', x: FULL_W - BAR_W, y, w: BAR_W, h, text: bar.track, brightness: 1 },
      { slot: 'thumb', x: FULL_W - BAR_W, y, w: BAR_W, h, text: bar.thumb, brightness: BRIGHT },
    ]
  }

  private showMessage(title: string, body: string) {
    return this.draw(`message:${title}:${body}`, [
      { slot: 'head', x: 0, y: rowY(0), w: FULL_W, h: rowsH(1), text: title, brightness: BRIGHT },
      { slot: 'body', x: 0, y: rowY(1), w: FULL_W, h: rowsH(9), text: body, brightness: MID },
    ])
  }

  private scheduleRender() {
    if (this.renderTimer) return
    this.renderTimer = setTimeout(() => { this.renderTimer = undefined; void this.refresh() }, RENDER_MS)
  }

  private refresh() {
    if (this.screen === 'answer') return this.renderAnswer()
    if (this.screen === 'list') return this.renderList()
    if (this.screen === 'thread') return this.renderThread()
    if (this.screen === 'compose') return this.renderCompose()
    if (this.screen === 'media') return this.renderMedia()
    if (this.screen === 'generate') return this.renderGenerate()
  }

  // --- list --------------------------------------------------------------------------------

  private rows(): ListRow[] {
    const { listFields } = this.fleet.state.settings
    const several = this.fleet.state.machines.length > 1
    const detail = (t: PinnedThread) => listDetail(listFields, t, this.machineOf(t)?.glance(t.id), several)
    return buildRows(this.threads, this.unread, Date.now(), detail, this.loaded, this.page === 'chats' ? undefined : this.pinnedList.length)
  }

  /** Tells each machine which threads the list is showing, so it can follow what they are doing. */
  private watchVisible() {
    const { listFields } = this.fleet.state.settings
    const wants = { activity: listFields.includes('activity'), reply: listFields.includes('reply') }
    // Rows are `+ New thread` then the threads; keep a little beyond the window so scrolling is instant.
    const shown = this.threads.slice(0, this.loaded).slice(Math.max(0, this.listTop - 1), this.listTop + LIST_ROWS + 1)
    for (const machine of this.fleet.state.machines) {
      const machineObject = this.fleet.machine(machine.id)
      machineObject?.watch(wants.activity || wants.reply ? shown.filter(t => t.machineId === machine.id) : [], wants)
    }
  }

  private cursor(rows: ListRow[]): number {
    const at = rows.findIndex(r => r.key === this.cursorKey)
    return at < 0 ? 0 : at
  }

  private renderList() {
    if (this.page === 'dashboard') return this.renderDashboard()
    if (this.page === 'usage') return this.renderUsage()
    if (this.page === 'tasks') return this.renderTasks()
    if (this.page && isThreadPage(this.page)) return this.renderThreadPage(this.page)
    this.closePageStream()
    this.watchVisible()
    const rows = this.rows()
    const cursor = this.cursor(rows)
    this.listTop = listStart(rows.length, cursor, this.listTop)
    const bar = scrollbar(this.threads.length + 1 + (this.otherList.length ? 1 : 0), this.listTop, LIST_ROWS)
    const width = FULL_W - (bar.thumb ? BAR_W + 4 : 0)
    const { dim, bright } = listLayers(rows, cursor, this.listTop, width)
    const machines = this.fleet.state.machines.map(m => ({ label: m.label, connected: m.link === 'live' }))
    const left = this.page === 'chats' ? chatsHeader(this.otherList, this.unread) : listHeader(this.pinnedList, machines).left
    // The list has no status row: a notice (a discarded voice message, a failed send) or the voice-send
    // state borrows the header so it is not lost on Pinned or Chats.
    const transient = this.recorder.busy || this.sending || this.hold || this.notice ? this.statusRow(false).text : undefined
    const head = this.headerBoxes(left, transient)
    return this.draw(`list:${bar.thumb ? 'bar' : 'nobar'}:${head.key}`, [
      ...head.boxes,
      // Two layers at the same position: the selected row is bright, the rest dim.
      { slot: 'body', x: 0, y: rowY(1), w: width, h: rowsH(LIST_ROWS), text: dim, brightness: 1 },
      { slot: 'selected', x: 0, y: rowY(1), w: width, h: rowsH(LIST_ROWS), text: bright, brightness: BRIGHT },
      ...(bar.thumb ? this.barBoxes(bar, rowY(1), rowsH(LIST_ROWS)) : []),
    ], [...this.alertMenu(), ...this.pageMenu(), [MENU_JUMP_TOP, 'Jump to top'], [MENU_NEW_PAGE, 'New page by voice'], [MENU_GENERATE, 'Generate picture']])
  }

  // --- pages -------------------------------------------------------------------------------

  private get pages(): Page[] { return this.fleet.state.settings.pages }

  private threadPage(page: Page): ThreadPage | undefined {
    return this.fleet.state.settings.threadPages.find(p => p.id === page)
  }

  private pageLabel(page: Page): string {
    if (isThreadPage(page)) return this.threadPage(page)?.title ?? 'Page'
    return PAGES.find(p => p.value === page)?.label ?? page
  }

  /** The header row every page shares: an alert or the page's own summary, then the page dots and the time. */
  /** `status` (a notice or the voice-send state) takes the header on screens without a status row. */
  private headerBoxes(left: string, status?: string): { key: string; boxes: Box[] } {
    const alert = this.activeAlert()
    const offline = this.fleet.state.machines.filter(m => m.link !== 'live')
    const spent = todaySpend(this.pageMachines())
    const budget = this.fleet.state.settings.dailyBudget
    const warnings = [
      overBudget(spent, budget) ? `$ ${money(spent ?? 0)} of $${budget}` : '',
      offline.length ? `${MARK.done} ${offline.length === 1 ? offline[0].label : `${offline.length} machines`} offline` : '',
      this.fleet.state.syncing ? `${MARK.idle} syncing` : '',
    ].filter(Boolean)
    const dots = this.pages.length > 1 ? pageDots(this.pages, this.page ?? '') : ''
    const time = formatClock(new Date(), this.fleet.state.settings.clock)
    const right = [dots, time].filter(Boolean).join('   ')
    // A fixed width, so the page is not rebuilt as the minutes change the clock's text.
    // A status takes the whole row, clock included, so a notice is not cut short.
    const rightW = status ? 0 : (dots ? textWidth(dots) + SAFETY_PX + 16 : 0) + (time ? CLOCK_W : 0)
    const text = status || (alert ? alert.text : [left, ...warnings].filter(Boolean).join('   '))
    return {
      key: String(rightW),
      boxes: [
        { slot: 'head', x: 0, y: rowY(0), w: FULL_W - rightW, h: rowsH(1), text: fitWidth(text, FULL_W - rightW - 8), brightness: BRIGHT },
        ...(right && rightW ? [{ slot: 'side' as const, x: FULL_W - rightW, y: rowY(0), w: rightW, h: rowsH(1), text: alignRight(right, rightW), brightness: DIM }] : []),
      ],
    }
  }

  /** Menu entries that switch page; the current page is marked. */
  private pageMenu(): Array<[number, string]> {
    if (this.pages.length < 2) return []
    return this.pages.slice(0, PAGE_MENU_MAX).map((page, i) => [MENU_PAGE + i, `${page === this.page ? '● ' : ''}${this.pageLabel(page)}`])
  }

  /** Stops following the threads a list or the dashboard was showing; the next page says what it needs. */
  private unwatchAll() {
    for (const m of this.fleet.state.machines) this.fleet.machine(m.id)?.watch([], { activity: false, reply: false })
  }

  private switchPage(page: Page) {
    if (this.fleet.state.phase === 'unpaired') return
    if (!this.pages.includes(page)) return
    this.unwatchAll()
    this.page = page
    this.cursorKey = 'new'
    this.listTop = 0
    this.loaded = PAGE_SIZE
    this.pageTop = 0
    this.pageCursor = 0
    this.armed = null
    this.usageDriver = null
    this.screen = 'list'
    this.clearNotice()
    this.refreshInsights()
    void this.renderList()
  }

  private pageMachines(): PageMachine[] {
    const showPerModel = this.fleet.state.settings.perModelLimits
    return this.fleet.state.machines.map(m => {
      const insights = this.fleet.machine(m.id)?.insights ?? { limits: null, usage: null, host: null, scheduled: null }
      // Limits for a single model are left out everywhere (pools, free counts, warnings) when switched off.
      const limits = insights.limits && !isMissing(insights.limits) ? visibleLimits(insights.limits, showPerModel) : insights.limits
      return { id: m.id, label: m.label, online: m.link === 'live', insights: { ...insights, limits } }
    })
  }

  /**
   * Keeps the numbers behind the pages and alerts fresh. A page being looked at refreshes what it shows;
   * otherwise only what an alert or the budget needs, and only if that is switched on.
   */
  private refreshInsights() {
    if (this.fleet.state.phase !== 'ready') return
    const { alerts, dailyBudget } = this.fleet.state.settings
    const parts = new Set<keyof Insights>()
    if (this.screen === 'list') {
      if (this.page === 'dashboard') ['host', 'limits', 'usage', 'scheduled'].forEach(p => parts.add(p as keyof Insights))
      else if (this.page === 'usage') { parts.add('limits'); parts.add('usage') }
      else if (this.page === 'tasks') parts.add('scheduled')
    }
    if (alerts.limitPercent > 0) parts.add('limits')
    if (dailyBudget > 0) parts.add('usage')
    if (!parts.size) return
    for (const m of this.fleet.state.machines) this.fleet.machine(m.id)?.refreshInsights(false, [...parts])
  }

  /** A page of lines (dashboard, usage, a thread page): dim and normal lines, an optional bright choice, a status row. */
  private drawPage(kind: string, left: string, lines: PageLine[], selected: string | null, status: { text: string; brightness: number }, menu: Array<[number, string]>, image?: ImageSlot) {
    const cursorLine = selected ? lines.findIndex(l => l.select === selected) : -1
    this.pageTop = pageWindow(lines, this.pageTop, PAGE_ROWS, cursorLine)
    const shown = lines.slice(this.pageTop, this.pageTop + PAGE_ROWS)
    const bar = scrollbar(lines.length, this.pageTop, PAGE_ROWS)
    const width = image ? image.x - 8 : FULL_W - (bar.thumb ? BAR_W + 4 : 0)
    const chosen = (l: PageLine) => selected !== null && l.select === selected
    const layer = (keep: (l: PageLine) => boolean) => shown.map(l => (keep(l) ? clipWidth(l.text, width - 6) : '')).join('\n')
    const head = this.headerBoxes(left)
    // Containers are scarce (see MAX_TEXT_BOXES): the highlight layer is only there when something can be
    // chosen, and the dim layer folds into the main one when a scrollbar needs the room.
    const choosable = selected !== null
    const foldDim = bar.thumb && choosable
    const hasDim = !foldDim && lines.some(l => l.dim)
    return this.draw(`page:${kind}:${bar.thumb ? 'bar' : 'nobar'}:${choosable ? 'sel' : 'view'}:${hasDim ? 'dim' : 'flat'}:${head.key}`, [
      ...head.boxes,
      // With a choice on the page, everything else steps down so the highlighted line stands out.
      { slot: 'body', x: 0, y: rowY(1), w: width, h: rowsH(PAGE_ROWS), text: layer(l => !chosen(l) && (foldDim || !l.dim)), brightness: choosable ? DIM : MID },
      ...(hasDim ? [{ slot: 'prompt' as const, x: 0, y: rowY(1), w: width, h: rowsH(PAGE_ROWS), text: layer(l => !chosen(l) && Boolean(l.dim)), brightness: 1 }] : []),
      ...(choosable ? [{ slot: 'selected' as const, x: 0, y: rowY(1), w: width, h: rowsH(PAGE_ROWS), text: layer(chosen), brightness: BRIGHT }] : []),
      ...(bar.thumb ? this.barBoxes(bar, rowY(1), rowsH(PAGE_ROWS)) : []),
      { slot: 'status', x: 0, y: rowY(1 + PAGE_ROWS), w: FULL_W, h: rowsH(1), text: fitWidth(status.text, FULL_W - 4), brightness: status.brightness },
    ], menu, image)
  }

  private pageNotice(fallback: string) {
    return this.notice ? { text: this.notice, brightness: BRIGHT } : { text: fallback, brightness: DIM }
  }

  /** The lines of the page being shown, for working out what can be chosen. */
  private pageLines(): PageLine[] {
    if (this.page === 'dashboard') return dashboardLines(this.dashboardInput()).slice(1)
    if (this.page === 'tasks') return taskLines(this.pageMachines(), Date.now())
    return usageLines(this.pageMachines(), Date.now(), this.usageDriver)
  }

  private choices(lines: PageLine[]): string[] {
    return [...new Set(lines.flatMap(l => (l.select ? [l.select] : [])))]
  }

  /** The key of the highlighted choice, keeping the cursor inside the list. */
  private chosenKey(lines: PageLine[]): string | null {
    const keys = this.choices(lines)
    this.pageCursor = Math.max(0, Math.min(this.pageCursor, keys.length - 1))
    return keys[this.pageCursor] ?? null
  }

  // --- dashboard ----------------------------------------------------------------------------

  private dashboardInput() {
    const all = [...this.pinnedList, ...this.otherList]
    return {
      threads: all, unread: this.unread, now: Date.now(), machines: this.pageMachines(),
      budget: this.fleet.state.settings.dailyBudget, actions: this.fleet.state.settings.dashboardActions,
      step: (t: PinnedThread) => this.machineOf(t)?.glance(t.id)?.step ?? null,
      request: (t: PinnedThread) => this.machineOf(t)?.glance(t.id)?.request ?? null,
    }
  }

  private renderDashboard() {
    this.closePageStream()
    const input = this.dashboardInput()
    // Follow the threads that are working or asking, so the dashboard can say what each is doing.
    for (const m of this.fleet.state.machines) {
      const busy = input.threads.filter(t => t.machineId === m.id && (isBusy(t.status) || t.needsInput))
      this.fleet.machine(m.id)?.watch(busy.slice(0, 6), { activity: true, reply: false })
    }
    const [summary, ...lines] = dashboardLines(input)
    const selected = this.chosenKey(lines)
    const asking = selected ? input.threads.find(t => askKey(t) === selected) : undefined
    const request = asking ? input.request(asking) : null
    const decisions = request?.kind === 'approval' ? approvalDecisions(request) : null
    const status = this.armed?.kind === 'allow' && asking && decisions?.allow
      ? { text: `tap again to allow · swipe: cancel${decisions.deny ? ' · menu: deny' : ''}`, brightness: BRIGHT }
      : this.notice ? this.pageNotice('')
      : asking ? this.pageNotice(decisions?.allow ? `tap twice: allow${decisions.deny ? ' · menu: deny' : ''}` : 'tap: open and answer')
      : this.pageNotice('tap+hold: pages')
    // The summary ("★ 2 need you ▶ 1 running") is the header; the page needs no title.
    const actions: Array<[number, string]> = [
      ...(decisions?.allow ? [[MENU_ALLOW, 'Allow'] as [number, string]] : []),
      ...(decisions?.deny ? [[MENU_DENY, 'Deny'] as [number, string]] : []),
    ]
    return this.drawPage('dashboard', summary.text, lines, selected, status, [...this.alertMenu(), ...actions, ...this.pageMenu(), [MENU_REFRESH, 'Refresh']])
  }

  /** The thread on the dashboard's highlighted line, with what it is waiting on. */
  private askedThread() {
    const input = this.dashboardInput()
    const [, ...lines] = dashboardLines(input)
    const key = this.chosenKey(lines)
    const thread = key ? input.threads.find(t => askKey(t) === key) : undefined
    return thread ? { thread, key: key!, request: input.request(thread), machine: this.machineOf(thread) } : null
  }

  /** First tap on an approval asks, second allows; a question opens its thread. */
  private async tapDashboard() {
    const asked = this.askedThread()
    if (!asked) return
    const { thread, key, request, machine } = asked
    if (request?.kind !== 'approval' || !approvalDecisions(request).allow) return void this.open(thread)
    if (this.armed?.kind !== 'allow' || this.armed.key !== key) { this.armed = { kind: 'allow', key }; return void this.renderDashboard() }
    this.armed = null
    await this.answerApproval(thread, request, machine, 'allow')
  }

  /** Allow or deny from the menu: an explicit choice, so no second tap. */
  private async decideDashboard(which: 'allow' | 'deny') {
    const asked = this.askedThread()
    if (!asked || asked.request?.kind !== 'approval') return
    this.armed = null
    await this.answerApproval(asked.thread, asked.request, asked.machine, which)
  }

  private async answerApproval(thread: PinnedThread, request: Extract<PendingRequest, { kind: 'approval' }>, machine: Machine | undefined, which: 'allow' | 'deny') {
    if (!machine) return
    const decision = approvalDecisions(request)[which]
    if (!decision) return
    try {
      await machine.respond(thread.id, request.requestId, { decision })
      await this.showNotice(`${which === 'allow' ? '● allowed' : '■ denied'}: ${thread.title}`, 4000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- usage ----------------------------------------------------------------------------------

  private renderUsage() {
    this.closePageStream()
    const machines = this.pageMachines()
    const lines = usageLines(machines, Date.now(), this.usageDriver)
    const selected = this.chosenKey(lines)
    const account = selected?.startsWith('acct:') ? this.accountFor(selected) : null
    const status = this.armed?.kind === 'reset' && account
      ? { text: `tap again to spend a reset credit on ${account.name} (${account.credits} left) · swipe: cancel`, brightness: BRIGHT }
      : this.notice ? this.pageNotice('')
      : this.usageDriver ? this.pageNotice(account?.credits ? 'tap: use a reset credit · double tap: back' : 'swipe: accounts · double tap: back')
      : this.pageNotice(selected ? 'tap: see each account · swipe: next provider' : 'tap+hold: pages')
    const menu: Array<[number, string]> = [...this.alertMenu(), ...this.pageMenu(), [MENU_REFRESH, 'Refresh'], ...(this.usageDriver ? [[MENU_BACK, 'Back to overview'] as [number, string]] : [])]
    const title = this.usageDriver ? `${families(usageAccounts(machines)).find(f => f.driver === this.usageDriver)?.provider ?? 'Usage'} accounts` : 'Usage'
    return this.drawPage(`usage:${this.usageDriver ?? ''}`, title, lines, selected, status, menu)
  }

  private accountFor(key: string): LimitAccount | null {
    return usageAccounts(this.pageMachines()).find(a => accountKey(a.key) === key) ?? null
  }

  /** On the overview a tap opens a provider's accounts; on an account it asks, then spends a reset credit. */
  private async tapUsage() {
    const key = this.chosenKey(usageLines(this.pageMachines(), Date.now(), this.usageDriver))
    if (!key) return
    if (key.startsWith('fam:')) {
      this.usageDriver = key.slice(4)
      this.pageCursor = 0
      this.pageTop = 0
      this.armed = null
      return void this.renderUsage()
    }
    const account = this.accountFor(key)
    if (!account) return
    const machine = this.fleet.machine(account.machineId)
    if (!account.credits || !account.reset) return this.showNotice(account.windows.length ? `${account.name}: no reset credits.` : `${account.name}: no limits reported.`, 3000)
    if (!machine?.canReset) return this.showNotice('Resetting needs providers:manage. Pair again with that scope.', 6000)
    if (this.armed?.kind !== 'reset' || this.armed.key !== key) { this.armed = { kind: 'reset', key }; return void this.renderUsage() }
    this.armed = null
    await this.showNotice(`resetting ${account.name}…`, 20_000)
    try {
      const result = await machine.resetLimit(account.reset)
      await this.showNotice(result.warning ?? RESET_TEXT[result.outcome], 5000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- scheduled tasks ----------------------------------------------------------------------------

  /** The task on the highlighted line, and the machine that owns it. */
  private selectedTask() {
    const machines = this.pageMachines()
    const key = this.chosenKey(taskLines(machines, Date.now()))
    if (!key) return null
    for (const m of machines) {
      const tasks = m.insights.scheduled
      const task = tasks && !isMissing(tasks) ? tasks.find(t => taskKey(m.id, t.id) === key) : undefined
      if (task) return { key, task, machine: this.fleet.machine(m.id) }
    }
    return null
  }

  private renderTasks() {
    this.closePageStream()
    const lines = taskLines(this.pageMachines(), Date.now())
    const selected = this.chosenKey(lines)
    const chosen = this.selectedTask()
    const status = this.armed?.kind === 'task' && chosen
      ? { text: `tap again: run "${chosen.task.title}" now · swipe: cancel`, brightness: BRIGHT }
      : this.notice ? this.pageNotice('')
      : chosen ? this.pageNotice(chosen.task.enabled ? 'tap twice: run now · menu: pause' : 'paused · menu: resume')
      : this.pageNotice('tap+hold: pages')
    const menu: Array<[number, string]> = [
      ...this.alertMenu(),
      ...(chosen ? [[MENU_TASK_RUN, 'Run now'], [MENU_TASK_PAUSE, chosen.task.enabled ? 'Pause' : 'Resume']] as Array<[number, string]> : []),
      ...this.pageMenu(),
      [MENU_REFRESH, 'Refresh'],
    ]
    return this.drawPage('tasks', 'Scheduled tasks', lines, selected, status, menu)
  }

  private async tapTasks() {
    const chosen = this.selectedTask()
    if (!chosen) return
    if (!chosen.task.enabled) return this.showNotice('Paused. Resume it from the menu.', 3000)
    if (this.armed?.kind !== 'task' || this.armed.key !== chosen.key) { this.armed = { kind: 'task', key: chosen.key }; return void this.renderTasks() }
    this.armed = null
    await this.runSelectedTask()
  }

  private async runSelectedTask() {
    const chosen = this.selectedTask()
    if (!chosen?.machine) return
    if (!chosen.machine.canOperateTasks) return this.showNotice('Running tasks needs operate access. Pair again with it.', 6000)
    try {
      await chosen.machine.runTask(chosen.task.id)
      await this.showNotice(`● started: ${chosen.task.title}`, 4000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  private async toggleSelectedTask() {
    const chosen = this.selectedTask()
    if (!chosen?.machine) return
    if (!chosen.machine.canOperateTasks) return this.showNotice('Pausing tasks needs operate access. Pair again with it.', 6000)
    this.armed = null
    try {
      await chosen.machine.setTaskPaused(chosen.task.id, chosen.task.enabled)
      await this.showNotice(`${chosen.task.enabled ? '□ paused' : '● resumed'}: ${chosen.task.title}`, 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  // --- thread pages ----------------------------------------------------------------------------

  private closePageStream() {
    this.pageStream?.handle.close()
    this.pageStream = null
  }

  private renderThreadPage(page: ThreadPage['id']) {
    const meta = this.threadPage(page)
    const machine = meta && this.fleet.machine(meta.machineId)
    if (!meta || !machine) return this.drawPage('tpage', this.pageLabel(page), [{ text: 'This page\'s machine is not paired.', dim: true }], null, this.pageNotice(''), this.pageMenu())
    if (this.pageStream?.id !== page) {
      this.closePageStream()
      this.pageLive = emptyLive()
      this.pageImage = null
      this.pageStream = { id: page, handle: machine.openThread(meta.threadId, live => { this.pageLive = live; this.scheduleRender() }) }
    }
    const thread = machine.thread(meta.threadId)
    const reply = this.pageLive.messages.findLast(m => m.role === 'assistant' && m.text.trim())
    // A chart in the reply is drawn as a picture beside the text.
    const { text, svg } = reply ? extractSvg(reply.text) : { text: '', svg: null }
    const image = svg ? this.imageFor(svg) : null
    const textWidthPx = image ? FULL_W - BAR_W - 4 - image.w - 8 : TEXT_W
    const body = reply ? plainText(text).split('\n').flatMap(line => (line.trim() ? wrapWidth(line, textWidthPx - 8) : [''])) : []
    const lines: PageLine[] = !this.pageLive.sequence && !reply ? [{ text: 'Loading…', dim: true }]
      : body.length ? body.map(text => ({ text })) : [{ text: 'Nothing here yet. Hold to say what this page should show.', dim: true }]
    const busy = thread ? isBusy(thread.status) : false
    const step = currentStep(this.pageLive)
    const updated = reply ? `updated ${age(reply.createdAt, Date.now())} ago` : ''
    const status = this.recorder.busy || this.sending || this.hold ? this.statusRow(busy)
      : busy ? { text: `${spinner(this.tick)} updating${step ? ` · ${step.label}` : '…'}`, brightness: MID }
      : this.pageNotice([updated, 'hold: change this page'].filter(Boolean).join('   ·   '))
    const title = meta.title || thread?.title || 'Page'
    const slot: ImageSlot | undefined = image ? { key: image.key, x: FULL_W - BAR_W - 4 - image.w, y: rowY(1), w: image.w, h: image.h, png: image.png } : undefined
    return this.drawPage(`tpage:${page}`, title, lines, null, status, [...this.voiceMenu(), ...this.alertMenu(), [MENU_PAGE_REFRESH, 'Update this page'], ...this.pageMenu(), [MENU_NEW_PAGE, 'New page by voice']], slot)
  }

  /** The picture for a page's SVG: drawn once per distinct SVG, shown when ready. */
  private imageFor(svg: string): { key: string; png: Uint8Array; w: number; h: number } | null {
    const key = hashText(svg)
    if (this.pageImage?.key === key) return this.pageImage.png ? { key, ...this.pageImage.png } : null
    this.pageImage = { key, png: null }
    // A WebView that will not draw the SVG (or read the canvas back) just shows no picture.
    void renderSvgPng(svg).catch(() => null).then(rendered => {
      if (this.pageImage?.key !== key) return
      this.pageImage = { key, png: rendered }
      if (rendered) this.scheduleRender()
    })
    return null
  }

  /** Asks the thread behind the page to rewrite it now. */
  private async refreshThreadPage() {
    const meta = this.page && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    const machine = meta && this.fleet.machine(meta.machineId)
    const thread = meta && machine?.thread(meta.threadId)
    if (!machine || !thread) return
    try {
      await machine.sendText(thread, 'Update this page now with fresh data. Reply with the whole page.')
      await this.showNotice('● asked for an update', 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  /** Back to `+ New thread` at the top of the list. */
  private jumpToTop() {
    this.cursorKey = 'new'
    this.listTop = 0
    void this.renderList()
  }

  private moveCursor(delta: number) {
    const rows = this.rows()
    let next = Math.max(0, Math.min(rows.length - 1, this.cursor(rows) + delta))
    if (rows[next].key === SEP_KEY) next += delta // the divider is a label, not a choice
    next = Math.max(0, Math.min(rows.length - 1, next))
    this.cursorKey = rows[next].key
    // Reached the last loaded thread: load the next page, so there is always more below.
    const sepAbove = rows.some((r, i) => r.key === SEP_KEY && i < next)
    this.loaded = loadedFor(this.loaded, next - (sepAbove ? 1 : 0), this.threads.length)
    void this.renderList()
  }

  private openCursor() {
    if (this.fleet.state.phase === 'unpaired') return
    const rows = this.rows()
    const row = rows[this.cursor(rows)]
    if (row.key === 'new') return void this.openCompose()
    const thread = this.threads.find(t => keyOf(t) === row.key)
    if (thread) void this.open(thread)
  }

  // --- opened from the phone ---------------------------------------------------------------

  /**
   * The user tapped a thread on the phone page. Show it on the glasses from wherever they are, unless
   * they are mid-recording or sending, which a tap on the phone must not throw away.
   */
  private async openFromPhone(machineId: string, threadId: string): Promise<boolean> {
    if (this.recorder.busy || this.sending) return false
    const thread = this.fleet.machine(machineId)?.thread(threadId)
    if (!thread) return false
    this.answer = null
    // Leaving the generate screen drops what it was doing, so the picture cannot take over the screen later.
    this.stopGenerate()
    await this.open(thread)
    return true
  }

  // --- thread ------------------------------------------------------------------------------

  private closeThreadStream() {
    this.openThread?.close()
    this.openThread = null
    clearTimeout(this.renderTimer)
    this.renderTimer = undefined
  }

  private async open(thread: PinnedThread) {
    this.closeThreadStream()
    this.closePageStream()
    this.unwatchAll()
    const machine = this.machineOf(thread)
    if (!machine) return
    this.current = thread
    this.screen = 'thread'
    this.viewer = null
    this.loader.cancel()
    this.live = emptyLive()
    this.scroll = initialScroll()
    this.notice = ''
    this.markSeen(thread)
    this.openThread = machine.openThread(thread.id, live => {
      this.live = live
      if (this.screen === 'answer' && this.answer && !this.sending && !live.requests.some(r => r.requestId === this.answer!.request.requestId)) {
        void this.closeAnswer('Answered somewhere else.')
        return
      }
      if (this.current) this.markSeen(this.machineOf(this.current)?.thread(this.current.id) ?? this.current)
      this.scheduleRender()
    })
    await this.renderThread()
  }

  private async closeThread() {
    this.closeThreadStream()
    this.clearNotice()
    this.current = null
    this.screen = 'list'
    await this.renderList()
  }

  /** The status row: recording beats notices beats live activity beats the scroll hint. */
  private statusRow(busy: boolean): { text: string; brightness: number } {
    if (this.recorder.paused) {
      return { text: `□ paused ${clock(this.recorder.elapsedMs)}   hold: continue · tap: send · swipe: discard`, brightness: BRIGHT }
    }
    const snap = this.photo ? `${SNAP_MARK} ` : ''
    if (this.recorder.recording) {
      return { text: `${snap}● REC ${clock(this.recorder.elapsedMs)}   ${this.levels.join('')}   ${this.latched ? 'tap: send · double tap: pause' : 'release to send'}`, brightness: BRIGHT }
    }
    if (this.recorder.busy) return { text: this.photo ? `${SNAP_MARK} photo taken · opening mic…` : '● opening mic…', brightness: BRIGHT }
    // Two lines in turn: the full instruction does not fit the glasses with the cancel hint beside it.
    if (this.snapping) {
      return { text: Math.floor(this.tick / 3) % 2 ? `${SNAP_MARK} Look at your phone · double tap: cancel` : `${SNAP_MARK} Phone camera open: press the shutter, then confirm`, brightness: BRIGHT }
    }
    if (this.snapReady) {
      return { text: this.snapReady.late ? `${SNAP_MARK} Photo arrived late · tap to use, double tap to drop` : `${SNAP_MARK} Photo ready · tap to record, double tap to cancel`, brightness: BRIGHT }
    }
    if (this.hold) {
      // Waiting: the tap of tap-then-hold is already spent, so a plain hold cancels.
      const what = this.photo ? `${SNAP_MARK} photo + voice` : '●'
      return this.hold.waiting
        ? { text: `${what} waiting · swipe: send · hold: cancel`, brightness: BRIGHT }
        : { text: `${what} sending in ${this.hold.left} · swipe: send now · tap+hold: cancel`, brightness: BRIGHT }
    }
    if (this.sending) return { text: `${spinner(this.tick)} sending ${this.photo ? `${SNAP_MARK} photo + voice` : 'voice message'}…`, brightness: BRIGHT }
    if (this.notice) return { text: this.notice, brightness: BRIGHT }
    const picture = this.screen === 'thread' && this.visibleMedia() !== null
    const unseen = !this.scroll.following ? `▼ ${this.scroll.unseen ? `${this.scroll.unseen} new · ` : ''}${picture ? 'tap: view image' : 'tap for latest'}   ` : ''
    const request = this.live.requests[0]
    if (request && this.scroll.following) {
      const what = request.kind === 'question'
        ? `${request.questions.length > 1 ? `${request.questions.length} questions` : 'a question'} for you`
        : request.what.replace(/\?$/, '')
      return { text: `★ ${what} · tap to answer`, brightness: BRIGHT }
    }
    if (busy && this.current) {
      const step = currentStep(this.live)
      const what = this.current.needsInput ? '★ waiting for you in T3' : `${spinner(this.tick)} ${step ? step.label : 'working…'}`
      return { text: fitWidth(unseen + what, FULL_W), brightness: BRIGHT }
    }
    if (unseen) return { text: unseen.trim(), brightness: MID }
    if (picture) return { text: `tap: view image   ·   hold to talk`, brightness: DIM }
    return { text: 'hold to talk   ·   tap+hold: hands-free', brightness: DIM }
  }

  /** Chat lines, naming the sending thread for agent-to-agent messages, and where the pictures are. */
  private chatData() {
    const gap = this.fleet.state.settings.density !== 'compact'
    // Several parts of one frame ask for this (lines, scroll, status hint); work it out once per change.
    if (this.chatCache?.messages === this.live.messages && this.chatCache.gap === gap) return this.chatCache.view
    const machine = this.current && this.machineOf(this.current)
    const view = chatView(this.live.messages, undefined, undefined, id => machine?.shell.threads.get(id)?.title, gap)
    this.chatCache = { messages: this.live.messages, gap, view }
    return view
  }

  private chatCache: { messages: ThreadMessage[]; gap: boolean; view: ReturnType<typeof chatView> } | null = null

  /**
   * Replies suggested from the agent's latest finished message in the open thread, worked out once per
   * message (a menu change rebuilds the page, so it must not change while text streams). None while the
   * agent works, while a question or approval waits (it has its own answer screen), or once the user replied.
   */
  private smartNow(): { source: string; replies: SmartReply[] } | null {
    const thread = this.current
    if (!thread || this.screen !== 'thread' || this.live.requests.length) return null
    const fresh = this.machineOf(thread)?.thread(thread.id) ?? thread
    if (isBusy(fresh.status) || fresh.needsInput) return null
    const message = latestSettledAssistant(this.live.messages)
    if (!message) return null
    const { quickReplies, quickReplyMode } = this.fleet.state.settings
    // Smart only shows no fixed reply next to the suggestions, so none is dropped for saying the same.
    const fixed = quickReplyMode === 'smart' ? [] : quickReplies
    // The whole text is part of the source: an edit to a settled message (even one of the same length)
    // makes new suggestions, and makes the old ones out of date.
    const source = `${keyOf(thread)}:${message.id}:${message.text}`
    const key = `${source} ${fixed.join('|')}`
    if (this.smartCache?.key !== key) this.smartCache = { key, source, replies: smartReplies(message.text, fixed) }
    return this.smartCache
  }

  private smartCache: { key: string; source: string; replies: SmartReply[] } | null = null
  /** The suggestions the thread menu last built offers; they reach the glasses only with its page. */
  private smartOffer: { source: string; replies: SmartReply[] } | null = null
  /**
   * The suggestions in the menu the glasses actually show (set once a page is accepted, kept when a rebuild
   * is refused and the old page stays up), and the message they answer. A click sends what was on screen.
   */
  private smartOnGlasses: SmartOnMenu | null = null

  private chat() { return this.chatData().lines }

  /** The lowest picture line on screen in the thread, as an index into the thread's pictures. */
  private visibleMedia(): number | null {
    const { lines, media } = this.chatData()
    const end = Math.max(0, lines.length - this.scroll.fromBottom)
    const start = Math.max(0, end - THREAD_BODY_ROWS)
    const at = media.findLastIndex(m => m.line >= start && m.line < end)
    return at < 0 ? null : at
  }

  // --- pictures and HTML, full screen ------------------------------------------------------

  private loader = new MediaLoader((media, signal) => {
    const viewer = this.viewer
    const machine = viewer && this.fleet.machine(viewer.machineId)
    if (!viewer || !machine || this.pairingOf(viewer.machineId) !== viewer.pairing) return Promise.reject(new Error('The thread is no longer open.'))
    return machine.media(viewer.threadId, media.source, signal)
  }, MEDIA_BOX, (bytes, mime, box, signal) => this.decodeImage(bytes, mime, box, signal))

  /**
   * Which pairing a machine id currently stands for. Re-pairing can keep the id but not the session, so
   * a picture cached under the old pairing is never shown for the new one.
   */
  private pairingOf(machineId: string): string | null {
    const machine = this.fleet.machine(machineId)
    if (!machine) return null
    const session = (machine as { session?: unknown }).session as { origin?: unknown; accessToken?: unknown } | undefined
    const origin = typeof session?.origin === 'string' ? session.origin : ''
    const token = typeof session?.accessToken === 'string' ? hashText(session.accessToken) : ''
    return `${machineId}@${origin}#${token}`
  }

  /** The pairings the media cache was last checked against; one that goes (unpair, re-pair) is forgotten. */
  private mediaPairings = new Set<string>()

  private checkMediaPairings(state: FleetState) {
    const now = new Set(state.machines.map(m => this.pairingOf(m.id)).filter((p): p is string => p !== null))
    // Only the pairings that went: another machine coming or going leaves this one's pictures alone.
    for (const gone of this.mediaPairings) if (!now.has(gone)) this.loader.forget(`${gone}|`)
    this.mediaPairings = now
    if (this.viewer && this.pairingOf(this.viewer.machineId) !== this.viewer.pairing) {
      this.loader.forget(`${this.viewer.pairing}|`)
      this.stopAsk()
      this.viewer = null
      if (this.screen === 'media') {
        this.screen = this.current ? 'thread' : 'list'
        void this.showNotice('That machine was unpaired; the picture was closed.')
      }
    }
  }

  /** Bytes to RGBA pixels; the WebView's decoder, swapped out by tests that run without one. */
  private decodeImage = decodePixels

  /**
   * The picture view: the thread's pictures, which one is showing, and what it shows once loaded. `choices`
   * are the menu's render choices by picture key, kept while the view is open (swiping back keeps them).
   */
  private viewer: {
    machineId: string; pairing: string; threadId: string; items: Media[]; index: number; top: number; shown: Shown | null; choices: Map<string, RenderChoice>
    /** Zoomed in, or stepping through regions; null at Fit. Reset for every picture. */
    zoom: ZoomState | null
    /** The last tap's change and what it replaced, until another gesture: undone if it was the start of "tap, then hold". */
    lastTap: { at: number; before: ZoomState | null } | null
    /** The machine offers both a Claude and a Codex model, so the menu offers Ask council. */
    council: boolean
  } | null = null

  /** An ask about a picture in this view (see AskSession); dropped with the view. */
  private ask: AskSession | null = null
  private askRun = 0

  /** Opens the thread's `index`th picture (default: the newest) full screen. */
  private openMedia(index?: number) {
    if (!this.current) return
    // Not while a voice message is recording, held, queued or sending: in the countdown a swipe means
    // "send now", so a swipe meant for the next picture would send the message.
    if (this.composeLocked()) return
    const pairing = this.pairingOf(this.current.machineId)
    if (!pairing) return
    // The cache key says whose picture it is: pairing, thread, then the message and file (Media.key).
    const scope = `${pairing}|${this.current.id}|`
    const items = this.chatData().media.map(m => ({ ...m.media, key: scope + m.media.key }))
    if (!items.length) return
    this.stopAsk()
    const viewer = { machineId: this.current.machineId, pairing, threadId: this.current.id, items, index: Math.max(0, Math.min(items.length - 1, index ?? items.length - 1)), top: 0, shown: null, choices: new Map(), zoom: null, lastTap: null, council: false }
    this.viewer = viewer
    this.screen = 'media'
    this.clearNotice()
    this.loadMedia()
    this.detectCouncil(viewer)
  }

  /** Ask council is only offered when the machine has both a Claude and a Codex model. */
  private detectCouncil(viewer: NonNullable<GlassesController['viewer']>) {
    const machine = this.fleet.machine(viewer.machineId)
    void Promise.resolve(machine?.config()).then(config => {
      viewer.council = !!pickCouncil(config ?? null)
      if (viewer.council && this.viewer === viewer && this.screen === 'media') void this.renderMedia()
    }).catch(() => {})
  }

  private loadMedia() {
    const viewer = this.viewer
    if (!viewer) return
    const media = viewer.items[viewer.index]
    viewer.shown = this.chosen(viewer, media.key, this.loader.cached(media))
    viewer.top = 0
    viewer.zoom = null
    viewer.lastTap = null
    void this.renderMedia()
    if (viewer.shown) return
    this.loader.request(media, shown => {
      if (this.viewer !== viewer || viewer.items[viewer.index].key !== media.key) return
      viewer.shown = this.chosen(viewer, media.key, shown)
      if (this.screen === 'media') void this.renderMedia()
    })
  }

  /** A loaded picture drawn the way the menu last chose for it (the loader keeps the automatic drawing). */
  private chosen(viewer: NonNullable<GlassesController['viewer']>, key: string, shown: Shown | null): Shown | null {
    const choice = viewer.choices.get(key)
    return choice && shown?.kind === 'image' ? rerender(shown, MEDIA_BOX, choice) : shown
  }

  /** A picture-menu item: draws the picture on screen another way, from its kept pixels. */
  private pickMediaMenu(id: number) {
    const viewer = this.viewer
    const shown = viewer?.shown
    if (this.screen !== 'media' || !viewer || shown?.kind !== 'image') return
    const action = mediaMenuAction(id, shown.info.choice)
    if (!action) return
    // The tap that opened the menu (when no hold was seen to undo it) did not mean to change the view.
    if (viewer.lastTap) viewer.zoom = viewer.lastTap.before
    viewer.lastTap = null
    if (action.type === 'ask') return void this.startAsk(action.mode)
    if (action.type === 'generate') return void this.startGenerate('media')
    if (action.type === 'regions') {
      viewer.zoom = viewer.zoom?.kind === 'regions' ? null : { kind: 'regions', regions: segmentRegions(shown.zoom, regionWindow(shown.zoom)), index: 0 }
    } else {
      viewer.choices.set(viewer.items[viewer.index].key, action.choice)
      viewer.shown = rerender(shown, MEDIA_BOX, action.choice)
    }
    void this.renderMedia()
  }

  /**
   * A tap on a picture. At Fit it zooms in one level (when the picture has one to offer); zoomed, it moves
   * to the next of Zoom, Pan across and Pan down, which says what a swipe does. In regions it does nothing.
   */
  private tapMedia() {
    const viewer = this.viewer
    const shown = viewer?.shown
    if (!viewer || shown?.kind !== 'image') return
    const before = viewer.zoom
    if (!before) {
      const steps = zoomSteps(shown.zoom)
      if (steps.length < 2) return
      const fit = { step: 0, cx: shown.zoom.w / 2, cy: shown.zoom.h / 2 }
      viewer.zoom = { kind: 'zoom', view: zoomBy(shown.zoom, steps, fit, 1), mode: 'zoom' }
    } else if (before.kind === 'zoom') viewer.zoom = { ...before, mode: nextMode(before.mode) }
    else return
    viewer.lastTap = { at: Date.now(), before }
    void this.renderMedia()
  }

  /** The hold of "tap, then hold" (the glasses menu): the tap just before it did not mean to change the view. */
  private undoMediaTap(render = true) {
    const viewer = this.viewer
    const tap = viewer?.lastTap
    if (!viewer || !tap) return
    viewer.lastTap = null
    if (Date.now() - tap.at > TAP_HOLD_MS) return
    viewer.zoom = tap.before
    if (render) void this.renderMedia()
    else this.mediaRedraw = true
  }

  /** Back to Fit from a zoom or regions; false when already there (a double tap then closes the picture). */
  private unzoomMedia(): boolean {
    const viewer = this.viewer
    if (!viewer?.zoom) return false
    viewer.zoom = null
    viewer.lastTap = null
    void this.renderMedia()
    return true
  }

  /**
   * A swipe on a zoomed picture: in Zoom mode it zooms (down: in, up: out; out past 2x is Fit again), in a
   * pan mode it moves the view half a screen, in regions it goes to the next or previous region. False at
   * Fit, where a swipe goes to the next or previous picture.
   */
  private swipeZoomed(delta: number): boolean {
    const viewer = this.viewer
    const shown = viewer?.shown
    const zoom = viewer?.zoom
    if (!viewer || shown?.kind !== 'image' || !zoom) return false
    viewer.lastTap = null
    if (zoom.kind === 'regions') {
      const index = Math.max(0, Math.min(zoom.regions.length - 1, zoom.index + delta))
      if (index !== zoom.index) { viewer.zoom = { ...zoom, index }; void this.renderMedia() }
      return true
    }
    const steps = zoomSteps(shown.zoom)
    const view = zoom.mode === 'zoom'
      ? zoomBy(shown.zoom, steps, zoom.view, delta)
      : panBy(shown.zoom, steps, zoom.view, zoom.mode === 'panX' ? 'x' : 'y', delta)
    if (sameView(view, zoom.view)) return true
    if (zoom.mode !== 'zoom') this.panLead = { dx: Math.sign(view.cx - zoom.view.cx), dy: Math.sign(view.cy - zoom.view.cy) }
    viewer.zoom = view.step === 0 ? null : { ...zoom, view }
    void this.renderMedia()
    return true
  }

  private stepMedia(delta: number) {
    const viewer = this.viewer
    if (!viewer) return
    const ask = this.askShowing()
    if (ask) {
      // The answer scrolls; the picture behind it stays where it was.
      const top = Math.max(0, Math.min(this.askLines(ask).length - PAGE_ROWS, ask.top + delta * 2))
      if (top !== ask.top) { ask.top = top; void this.renderMedia() }
      return
    }
    if (this.swipeZoomed(delta)) return
    viewer.lastTap = null
    const shown = viewer.shown
    // An HTML outline scrolls first; at its ends a swipe moves to the next picture.
    if (shown?.kind === 'text') {
      const top = Math.max(0, Math.min(this.outline(shown.lines).length - PAGE_ROWS, viewer.top + delta * 2))
      if (top !== viewer.top) { viewer.top = top; return void this.renderMedia() }
    }
    const index = Math.max(0, Math.min(viewer.items.length - 1, viewer.index + delta))
    if (index === viewer.index) return
    viewer.index = index
    this.loadMedia()
  }

  private closeMedia() {
    // Aborts a download still running, so it cannot hold up the next picture.
    this.loader.cancel()
    this.stopAsk()
    this.viewer = null
    this.screen = this.current ? 'thread' : 'list'
    return this.refresh()
  }

  private outline(lines: string[]): string[] {
    return lines.flatMap(line => wrapWidth(line, TEXT_W - 8))
  }

  private renderMedia() {
    const viewer = this.viewer
    if (!viewer) return
    const ask = this.askShowing()
    if (ask) return this.renderAsk(ask)
    const media = viewer.items[viewer.index]
    const shown = viewer.shown
    const count = viewer.items.length > 1 ? `${viewer.index + 1}/${viewer.items.length}` : ''
    // How the picture is drawn; the menu (tap, then hold) changes it.
    const drawn = shown?.kind === 'image' ? `${shown.info.kind}${shown.info.inverted ? ' inv' : ''}` : ''
    if (shown?.kind === 'image' && viewer.zoom) return this.renderZoomed(viewer, media, shown, viewer.zoom)
    const zoomable = shown?.kind === 'image' && zoomSteps(shown.zoom).length > 1
    // The hint gives way first, so the title (and any notice, shown in its place) keeps at least half the row.
    const swipeHint = viewer.items.length > 1 ? 'swipe: next' : ''
    const tapHint = zoomable ? 'tap: zoom' : ''
    const hint = [
      [drawn, count, swipeHint, tapHint, '2x: back'],
      [drawn, count, tapHint, '2x: back'],
      [drawn, count, '2x: back'],
      [count, '2x: back'],
    ].map(parts => parts.filter(Boolean).join(' · ')).find(h => textWidth(h) + SAFETY_PX + 8 <= MEDIA_HINT_MAX) ?? '2x: back'
    const hintW = textWidth(hint) + SAFETY_PX + 8
    const label = media.kind === 'html' ? 'HTML' : 'image'
    const head: Box[] = [
      { slot: 'head', x: 0, y: rowY(0), w: FULL_W - hintW, h: rowsH(1), text: fitWidth(this.notice || `${MEDIA_MARK} ${label}: ${media.name}`, FULL_W - hintW - 8), brightness: BRIGHT },
      { slot: 'side', x: FULL_W - hintW, y: rowY(0), w: hintW, h: rowsH(1), text: alignRight(hint, hintW), brightness: DIM },
    ]
    const layout = `media:${media.key}:${shown?.kind ?? 'loading'}:${hintW}`
    if (shown?.kind === 'image') {
      const { prepared, info } = shown
      const left = Math.floor((MEDIA_BOX.w - prepared.w) / 2)
      const top = rowY(1) + Math.floor((MEDIA_BOX.h - prepared.h) / 2)
      // A different drawing of the same picture is new tiles, so the page is rebuilt and they are sent.
      const drawing = `${info.kind}:${info.inverted ? 'inv' : 'pos'}`
      const tiles: ImageSlot[] = prepared.tiles.map((t, i) => ({ key: `${media.key}@${drawing}#${i}`, x: left + t.x, y: top + t.y, w: t.w, h: t.h, png: t.png }))
      return this.draw(`${layout}:${drawing}`, head, this.pictureMenu(info, false), tiles, ok => {
        // A tile the glasses refused leaves part of a picture up. Show the error instead (a page with no
        // picture containers, which clears the tiles); a tap redraws it from the cached copy.
        if (ok || this.viewer !== viewer || viewer.shown !== shown) return
        viewer.shown = { kind: 'error', message: 'The glasses did not take the picture.' }
        if (this.screen === 'media') void this.renderMedia()
      })
    }
    if (shown?.kind === 'text') {
      const lines = this.outline(shown.lines)
      const bar = scrollbar(lines.length, viewer.top, PAGE_ROWS)
      const width = FULL_W - (bar.thumb ? BAR_W + 4 : 0)
      return this.draw(`${layout}:${bar.thumb ? 'bar' : 'nobar'}`, [
        ...head,
        { slot: 'body', x: 0, y: rowY(1), w: width, h: rowsH(PAGE_ROWS), text: lines.slice(viewer.top, viewer.top + PAGE_ROWS).map(l => clipWidth(l, width - 6)).join('\n'), brightness: MID },
        ...(bar.thumb ? this.barBoxes(bar, rowY(1), rowsH(PAGE_ROWS)) : []),
        { slot: 'status', x: 0, y: rowY(1 + PAGE_ROWS), w: FULL_W, h: rowsH(1), text: fitWidth('text outline of the HTML · the full page is on your phone', FULL_W - 4), brightness: DIM },
      ])
    }
    const body = !shown ? `Loading ${label}…` : `${shown.message}\n\ntap: try again`
    return this.draw(layout, [...head, { slot: 'body', x: 0, y: rowY(2), w: FULL_W, h: rowsH(7), text: body, brightness: MID }])
  }

  /**
   * A zoomed picture or one of its regions, on the whole screen: no header, four containers, and marks
   * drawn into the picture for what a swipe does (see zoom.ts). The page is only rebuilt when the
   * picture's place on the screen changes; otherwise only the tiles that changed are sent.
   */
  private renderZoomed(viewer: NonNullable<GlassesController['viewer']>, media: Media, shown: Extract<Shown, { kind: 'image' }>, zoom: ZoomState) {
    const look = { kind: shown.info.kind, inverted: shown.info.inverted }
    let placed
    if (zoom.kind === 'regions') {
      const region = zoom.regions[zoom.index]
      placed = drawRect(shown.zoom, region, fitScale(region), look)
    } else {
      const steps = zoomSteps(shown.zoom)
      const { step, cx, cy } = zoom.view
      const rect = viewport(shown.zoom, steps[step].scale, cx, cy)
      const view = drawRect(shown.zoom, rect, steps[step].scale, look)
      placed = { ...view, img: markView(view.img, zoom.mode, step, roomAround(shown.zoom, rect)) }
    }
    const prepared = toTiles(placed.img)
    // Keyed by content, so a tile that comes out the same (a mode change that leaves it alone) is not sent again.
    const tiles: ImageSlot[] = prepared.tiles.map((t, i) => ({ key: `${media.key}#${i}:${crc32(t.png).toString(16)}`, x: placed.x + t.x, y: placed.y + t.y, w: t.w, h: t.h, png: t.png }))
    const where = `${placed.x},${placed.y},${placed.img.w}x${placed.img.h}`
    // After a pan, the side the new part of the picture came in from goes out first.
    const focus = focusOf(tiles, this.panLead)
    this.panLead = null
    return this.draw(`media-zoom:${media.key}:${where}`, [], this.pictureMenu(shown.info, zoom.kind === 'regions'), tiles, ok => {
      if (ok || this.viewer !== viewer || viewer.shown !== shown) return
      viewer.zoom = null
      viewer.shown = { kind: 'error', message: 'The glasses did not take the picture.' }
      if (this.screen === 'media') void this.renderMedia()
    }, { swap: true, focus })
  }

  // --- asking about a picture --------------------------------------------------------------

  /** The picture menu, plus Show answer when the picture on screen has an answer put aside. */
  private pictureMenu(info: RenderInfo, regions: boolean): Array<[number, string]> {
    const viewer = this.viewer
    const ask = this.ask
    const aside = !!ask && !!viewer && ask.hidden && viewer.items[viewer.index]?.key === ask.media.key
    return [...mediaMenu(info, { regions, council: !!viewer?.council, generate: !aside }), ...(aside ? [[MENU_ASK_SHOW, 'Show answer'] as [number, string]] : [])]
  }

  /** The ask the media screen is showing instead of the picture, if any. */
  private askShowing(): AskSession | null {
    const ask = this.ask
    return ask && !ask.hidden && this.viewer && this.screen === 'media' ? ask : null
  }

  /**
   * Ask about it / Ask council / Read text, from the picture menu. Asking records the question hands-free
   * (tap sends; the usual pause, grace period and cancel apply); reading sends at once. The machine must
   * be paired with operate access, since asking starts threads on it.
   */
  private async startAsk(mode: AskMode) {
    const viewer = this.viewer
    if (this.screen !== 'media' || !viewer || viewer.shown?.kind !== 'image' || this.composeLocked()) return
    if (this.askShowing()) return
    this.stopAsk()
    // Back at Fit, so what the ask leaves behind (a notice when it is stopped) has the header to show in.
    viewer.zoom = null
    viewer.lastTap = null
    const session: AskSession = {
      run: ++this.askRun, mode, phase: mode === 'read' ? 'sending' : 'recording', hidden: false,
      machineId: viewer.machineId, pairing: viewer.pairing, threadId: viewer.threadId, media: viewer.items[viewer.index],
      models: [], answers: [], message: '', startedAt: Date.now(), top: 0, handles: [], timer: undefined,
    }
    this.ask = session
    this.clearNotice()
    const machine = this.fleet.machine(viewer.machineId)
    if (!machine || this.pairingOf(viewer.machineId) !== viewer.pairing) return this.failAsk(session, 'That machine is no longer paired.')
    if (!this.fleet.state.machines.find(m => m.id === viewer.machineId)?.canOperate) {
      return this.failAsk(session, 'Asking starts a thread, which needs operate access (orchestration:operate). This pairing is read-only: pair the machine again on your phone with operate access.')
    }
    if (mode === 'council') {
      const council = pickCouncil(await machine.config().catch(() => null))
      if (this.ask !== session) return
      if (!council) return this.failAsk(session, 'Ask council needs both a Claude and a Codex model on this machine.')
      session.models = council
    }
    if (mode === 'read') return this.sendAsk(session)
    await this.startHandsFree()
    // The mic did not open (startRecording said why): back to the picture.
    if (!this.recorder.busy && this.ask === session && session.phase === 'recording') {
      this.ask = null
      await this.refresh()
    }
  }

  /** Ends the ask still recording its question (discarded, cancelled, or nothing was said). */
  private endAskRecording() {
    if (this.ask?.phase === 'recording') this.ask = null
  }

  /** Stops whatever an ask is waiting on: its threads' streams and its deadline. */
  private settleAsk(session: AskSession) {
    for (const handle of session.handles) handle.close()
    session.handles = []
    for (const answer of session.answers) { clearTimeout(answer.candidate?.timer); answer.candidate = null }
    clearTimeout(session.timer)
    session.timer = undefined
  }

  /** Drops the ask (the picture closed, another opened, its machine went): nothing it started is followed. */
  private stopAsk() {
    const ask = this.ask
    if (!ask) return
    this.ask = null
    this.settleAsk(ask)
    if (this.queued?.kind === 'ask' && this.queued.ask === ask) this.hold?.cancel()
    else if (ask.phase === 'recording' && this.recorder.busy) void this.cancelRecording()
  }

  private failAsk(session: AskSession, message: string) {
    this.settleAsk(session)
    session.phase = 'failed'
    session.message = message
    session.top = 0
    if (this.ask === session && this.screen === 'media') void this.renderMedia()
  }

  /** The picture as a file for the agent, when it is not a file on the machine already. */
  private async askImage(machine: Machine, session: AskSession): Promise<Attachment> {
    const fetched = await machine.media(session.threadId, session.media.source)
    const mimeType = sniffMime(fetched.bytes, fetched.mimeType)
    const ext = (mimeType.split('/')[1] ?? 'bin').replace('svg+xml', 'svg').replace('jpeg', 'jpg')
    const stem = session.media.name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'picture'
    return { name: `${stem}.${ext}`, mimeType, bytes: fetched.bytes }
  }

  /**
   * Starts the thread (or, for a council, one per model) on the picture's machine, in the project of the
   * thread the picture is from, then follows them for the answer. Nothing goes out once the ask was
   * cancelled or the machine was removed or paired again.
   */
  private async sendAsk(session: AskSession, wav?: Uint8Array) {
    // A spoken question comes through deliver(), which set `sending`; Read text starts here directly and
    // must not clear the flag of another send that is under way.
    const owner = wav !== undefined
    if (this.ask !== session) { if (owner) this.sending = false; return }
    session.phase = 'sending'
    session.startedAt = Date.now()
    void this.refresh()
    const valid = () => this.ask === session && this.pairingOf(session.machineId) === session.pairing
    const machine = this.fleet.machine(session.machineId)
    try {
      if (!machine || !valid()) throw new DestinationChangedError()
      const { source, name } = session.media
      // A file is named only by an absolute path: the new thread may start in another workspace than the
      // one a relative path was written in (a worktree), so otherwise the picture's bytes go along.
      const byPath = namedByPath(source)
      const photo = byPath ? undefined : await this.askImage(machine, session)
      const config = await machine.config().catch(() => null)
      const settings = this.fleet.state.settings
      const saved = { ...settings, projectId: machine.projectOf(session.threadId) ?? SCRATCH }
      // A saved model this machine does not offer gives way to its default, as for a new thread.
      const base = modelOffered(saved, config) === false ? { ...saved, instanceId: '', model: '' } : saved
      const targets = session.models.length
        ? session.models.map(m => ({ label: m.label, settings: { ...base, instanceId: m.instanceId, model: m.model } }))
        : [{ label: '', settings: base }]
      const text = askPrompt(session.mode, imageReference(source, name), wav ? voiceText(settings) : undefined)
      const stamp = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      const what = session.mode === 'read' ? 'read text' : session.mode
      const ids = await Promise.all(targets.map(t => machine.launch({
        settings: t.settings, title: `Glasses ${what}${t.label ? ` ${t.label.slice(0, 1)}` : ''} ${stamp}`, text,
        ...(wav ? { attachment: { name: `voice-${Date.now()}.wav`, mimeType: 'audio/wav', bytes: wav } } : {}),
        ...(photo ? { photo } : {}),
        stillValid: valid,
      })))
      if (owner) this.sending = false
      if (this.ask !== session) return // cancelled while the threads started; they keep going on the machine
      session.answers = targets.map((t, i) => ({ label: t.label, threadId: ids[i], live: null, blocked: false, result: null, candidate: null }))
      session.phase = 'waiting'
      session.startedAt = Date.now()
      session.timer = setTimeout(() => this.askTimedOut(session), ASK_TIMEOUT_MS)
      session.handles = session.answers.map(answer => machine.openThread(answer.threadId, live => {
        answer.live = live
        this.checkAsk(session)
      }))
      void this.refresh()
    } catch (error) {
      if (owner) this.sending = false
      if (this.ask !== session) return
      this.failAsk(session, error instanceof DestinationChangedError
        ? 'That machine was removed or paired again. Nothing was asked.'
        : error instanceof Error ? error.message : 'The question could not be sent.')
    }
  }

  /** Looks at what each thread has so far; once every one has answered, the ask is done. */
  private checkAsk(session: AskSession, settled?: AskAnswer) {
    if (this.ask !== session || session.phase !== 'waiting') return
    const machine = this.fleet.machine(session.machineId)
    for (const answer of session.answers) {
      if (answer.result || !answer.live) continue
      const thread = machine?.thread(answer.threadId)
      const state = answerOf(answer.live, thread ? isBusy(thread.status) : null)
      answer.blocked = state.state === 'blocked'
      const text = state.state === 'done' ? state.text : null
      if (text !== null && (thread || (answer === settled && answer.candidate?.text === text))) {
        answer.result = parseAnswer(text)
      } else if (text !== null && answer.candidate?.text !== text) {
        clearTimeout(answer.candidate?.timer)
        answer.candidate = { text, timer: setTimeout(() => this.checkAsk(session, answer), ASK_SETTLE_MS) }
      } else if (text === null && answer.candidate) {
        clearTimeout(answer.candidate.timer)
        answer.candidate = null
      }
    }
    if (session.answers.length && session.answers.every(a => a.result)) {
      this.settleAsk(session)
      session.phase = 'done'
      session.top = 0
      if (this.screen === 'media') void this.renderMedia()
    } else if (this.screen === 'media') this.scheduleRender()
  }

  private askTimedOut(session: AskSession) {
    if (this.ask !== session || session.phase !== 'waiting') return
    const missing = session.answers.filter(a => !a.result)
    const seconds = Math.round(ASK_TIMEOUT_MS / 1000)
    if (missing.length === session.answers.length) {
      return this.failAsk(session, `No answer after ${seconds} s. The thread keeps going on your machine; its reply will be there.`)
    }
    this.settleAsk(session)
    session.message = `No answer from ${missing.map(a => a.label || 'the agent').join(' and ')} after ${seconds} s.`
    session.phase = 'done'
    if (this.screen === 'media') void this.renderMedia()
  }

  /** Double tap on the answer view: stop waiting, or put the answer aside and go back to the picture. */
  private backFromAsk(ask: AskSession) {
    if (ask.phase === 'done') {
      ask.hidden = true
      return void this.renderMedia()
    }
    const waiting = ask.phase === 'sending' || ask.phase === 'waiting'
    this.stopAsk()
    if (waiting) void this.showNotice('Stopped waiting. Anything already asked keeps going in T3.', 3500)
    else void this.renderMedia()
  }

  /** Every region the answers point at, labelled by agent for a council. */
  private askRegions(ask: AskSession): AskRegion[] {
    return ask.answers.flatMap(a => (a.result?.regions ?? []).map(r => (a.label ? { ...r, label: `${a.label.slice(0, 1)}: ${r.label}` } : r))).slice(0, ASK_ZOOM_MAX)
  }

  private askSvg(ask: AskSession): string | null {
    return ask.answers.find(a => a.result?.svg)?.result?.svg ?? null
  }

  /** Zoom to: the picture, stepping through the answer's regions from the one picked (swipe for the others). */
  private zoomToAnswer(index: number) {
    const ask = this.ask
    const viewer = this.viewer
    const shown = viewer?.shown
    if (this.screen !== 'media' || !ask || !viewer || shown?.kind !== 'image' || viewer.items[viewer.index].key !== ask.media.key) return
    const regions = this.askRegions(ask)
    if (!regions[index]) return
    viewer.zoom = { kind: 'regions', regions: regions.map(r => regionRect(r, shown.zoom)), index }
    viewer.lastTap = null
    ask.hidden = true
    void this.renderMedia()
  }

  /** Show redraw: the answer's SVG, as a picture of its own next to the one asked about. */
  private showAskRedraw() {
    const ask = this.ask
    const viewer = this.viewer
    const svg = ask && this.askSvg(ask)
    if (this.screen !== 'media' || !ask || !viewer || !svg) return
    const key = `${ask.media.key}#redraw:${hashText(svg)}`
    let at = viewer.items.findIndex(m => m.key === key)
    if (at < 0) {
      at = viewer.items.findIndex(m => m.key === ask.media.key) + 1
      viewer.items.splice(at, 0, { key, kind: 'image', name: `redraw: ${ask.media.name}`, source: { type: 'data', mimeType: 'image/svg+xml', base64: textBase64(svg) } })
    }
    ask.hidden = true
    viewer.index = at
    this.loadMedia()
  }

  private showAskAgain() {
    const ask = this.ask
    const viewer = this.viewer
    if (this.screen !== 'media' || !ask || !viewer || viewer.items[viewer.index].key !== ask.media.key) return
    ask.hidden = false
    viewer.zoom = null
    viewer.lastTap = null
    void this.renderMedia()
  }

  private askLines(ask: AskSession): string[] {
    const wrap = (text: string) => text.split('\n').flatMap(line => (line.trim() ? wrapWidth(line, TEXT_W - 8) : ['']))
    if (ask.phase === 'failed') return wrap(ask.message)
    if (ask.phase === 'recording') {
      const who = ask.models.length ? ask.models.map(m => m.label).join(' and ') : 'an agent'
      return wrap(`Ask ${who} about this picture.\n\nSay your question, then tap to send.\nDouble tap pauses; a swipe then discards it.`)
    }
    if (ask.phase === 'sending') return wrap(ask.mode === 'read' ? 'Sending the picture to have its text read…' : 'Sending your question…')
    const lines: string[] = ask.message ? [...wrap(ask.message), ''] : []
    for (const answer of ask.answers) {
      if (answer.label) lines.push(`── ${answer.label} ──`)
      if (answer.result) lines.push(...wrap(answer.result.text || '(the answer had no text)'))
      else if (answer.blocked) lines.push(...wrap('Waiting for an approval in T3: answer it on your phone or computer.'))
      else lines.push(ask.phase === 'done' ? 'No answer in time.' : ask.mode === 'read' ? 'Reading…' : 'Thinking…')
      lines.push('')
    }
    if (ask.phase === 'done') {
      const regions = this.askRegions(ask).length
      if (regions) lines.push(`${MEDIA_MARK} ${regions} region${regions > 1 ? 's' : ''}: tap+hold, then Zoom to`)
      if (this.askSvg(ask)) lines.push(`${MEDIA_MARK} a redraw: tap+hold, then Show redraw`)
    }
    while (lines.at(-1) === '') lines.pop()
    return lines
  }

  private askStatus(ask: AskSession): { text: string; brightness: number } {
    if (this.recorder.busy || this.hold || this.sending) return this.statusRow(false)
    if (this.notice) return { text: this.notice, brightness: BRIGHT }
    const seconds = Math.floor((Date.now() - ask.startedAt) / 1000)
    if (ask.phase === 'recording') return { text: '● opening mic…', brightness: BRIGHT }
    if (ask.phase === 'sending') return { text: `${spinner(this.tick)} sending · double tap: cancel`, brightness: BRIGHT }
    if (ask.phase === 'waiting') {
      const slow = Date.now() - ask.startedAt >= ASK_SLOW_MS ? 'still waiting' : 'waiting for the answer'
      return { text: `${spinner(this.tick)} ${slow} ${seconds}s / ${Math.round(ASK_TIMEOUT_MS / 1000)}s · double tap: cancel`, brightness: BRIGHT }
    }
    if (ask.phase === 'done' && this.askRegions(ask).length) return { text: 'tap+hold: zoom to · double tap: back to picture', brightness: DIM }
    return { text: 'double tap: back to picture', brightness: DIM }
  }

  private askMenu(ask: AskSession): Array<[number, string]> {
    if (this.hold || (this.latched && this.recorder.busy)) return this.voiceMenu()
    if (ask.phase === 'sending' || ask.phase === 'waiting') return [[MENU_ASK_BACK, 'Stop waiting']]
    if (ask.phase !== 'done') return [[MENU_ASK_BACK, 'Back to picture']]
    return [
      ...this.askRegions(ask).map((r, i): [number, string] => [MENU_ASK_ZOOM + i, `Zoom to: ${r.label}`]),
      ...(this.askSvg(ask) ? [[MENU_ASK_REDRAW, 'Show redraw'] as [number, string]] : []),
      [MENU_ASK_BACK, 'Back to picture'],
    ]
  }

  /** The answer view: the question's state, then the answer (A and B for a council), scrolled with swipes. */
  private renderAsk(ask: AskSession) {
    const title = ask.mode === 'read' ? 'Read text' : ask.mode === 'council' ? 'Council' : 'Ask'
    const lines = this.askLines(ask)
    ask.top = Math.max(0, Math.min(ask.top, lines.length - PAGE_ROWS))
    const bar = scrollbar(lines.length, ask.top, PAGE_ROWS)
    const width = FULL_W - (bar.thumb ? BAR_W + 4 : 0)
    const hint = ask.phase === 'done' && lines.length > PAGE_ROWS ? 'swipe: scroll' : ''
    const hintW = hint ? textWidth(hint) + SAFETY_PX + 8 : 0
    const status = this.askStatus(ask)
    return this.draw(`ask:${ask.run}:${ask.phase}:${bar.thumb ? 'bar' : 'nobar'}:${hintW}`, [
      { slot: 'head', x: 0, y: rowY(0), w: FULL_W - hintW, h: rowsH(1), text: fitWidth(`${MEDIA_MARK} ${title}: ${ask.media.name}`, FULL_W - hintW - 8), brightness: BRIGHT },
      ...(hintW ? [{ slot: 'side' as const, x: FULL_W - hintW, y: rowY(0), w: hintW, h: rowsH(1), text: alignRight(hint, hintW), brightness: DIM }] : []),
      { slot: 'body', x: 0, y: rowY(1), w: width, h: rowsH(PAGE_ROWS), text: lines.slice(ask.top, ask.top + PAGE_ROWS).map(l => clipWidth(l, width - 6)).join('\n'), brightness: MID },
      ...(bar.thumb ? this.barBoxes(bar, rowY(1), rowsH(PAGE_ROWS)) : []),
      { slot: 'status', x: 0, y: rowY(1 + PAGE_ROWS), w: FULL_W, h: rowsH(1), text: fitWidth(status.text, FULL_W - 4), brightness: status.brightness },
    ], this.askMenu(ask))
  }

  // --- generating a picture ----------------------------------------------------------------

  /** A picture being generated (see GenerateSession); the generate screen shows it. */
  private gen: GenerateSession | null = null
  private genRun = 0
  /** Where the generate screen started from (for a session already dropped, the list). */
  private genFrom: 'list' | 'media' = 'list'

  /** Where leaving the generate screen goes: the picture it was started on, if still open, else the thread or list. */
  private generateOrigin(): Screen {
    if (this.genFrom === 'media' && this.viewer) return 'media'
    return this.current ? 'thread' : 'list'
  }

  /**
   * Generate picture, from the list menu or the picture menu. Picks the machine (the setting, or Auto,
   * which prefers the NAS), then records the brief hands-free: tap sends, and the usual pause, grace
   * period and cancel apply. The machine must be paired with operate access, since this starts a thread.
   */
  private async startGenerate(from: 'list' | 'media') {
    if (this.gen || this.composeLocked()) return
    const state = this.fleet.state
    const viewer = from === 'media' ? this.viewer : null
    // Back at Fit, so a notice (no machine, or the generate cancelled) has the picture's header to show in.
    if (viewer) { viewer.zoom = null; viewer.lastTap = null }
    const current = viewer?.machineId ?? this.current?.machineId ?? this.fleet.defaultMachine?.id ?? null
    const id = pickGenerateMachine(state.machines, state.settings.generateMachine, current)
    const machine = id ? this.fleet.machine(id) : undefined
    const pairing = id ? this.pairingOf(id) : null
    if (!id || !machine || !pairing) return void this.showNotice('No machine to generate on. Pair one on your phone.', 4000)
    if (from === 'media') this.stopAsk()
    // A picture's thread keeps its project (so the new picture lands next to it); else the saved project.
    const saved = projectOn(state.settings.projectId, machine.projects())
    const projectId = viewer && viewer.machineId === id ? machine.projectOf(viewer.threadId) ?? saved : saved
    const gen: GenerateSession = {
      run: ++this.genRun, phase: 'recording', from, machineId: id, pairing, label: machine.record.label, projectId,
      glassesMode: state.settings.generateGlassesMode, model: '', threadId: '', live: null, blocked: false, message: '',
      startedAt: Date.now(), handle: null, timer: undefined,
    }
    this.gen = gen
    this.genFrom = from
    this.screen = 'generate'
    this.clearNotice()
    if (!state.machines.find(m => m.id === id)?.canOperate) {
      return this.failGenerate(gen, `Generating starts a thread on ${gen.label}, which needs operate access (orchestration:operate). This pairing is read-only: pair the machine again on your phone with operate access.`)
    }
    await this.startHandsFree()
    // The mic did not open (startRecording said why): back to where it started.
    if (!this.recorder.busy && this.gen === gen && gen.phase === 'recording') this.leaveGenerate(true)
  }

  /** Stops what a generate session is waiting on: its thread's stream and its deadline. */
  private settleGenerate(gen: GenerateSession) {
    gen.handle?.close()
    gen.handle = null
    clearTimeout(gen.timer)
    gen.timer = undefined
  }

  /** Drops the session (cancelled, its machine went, the app is closing): nothing it started is followed. */
  private stopGenerate() {
    const gen = this.gen
    if (!gen) return
    this.gen = null
    this.settleGenerate(gen)
    if (this.queued?.kind === 'generate' && this.queued.gen === gen) this.hold?.cancel()
    else if (gen.phase === 'recording' && this.recorder.busy) void this.cancelRecording()
  }

  /** Drops the session and goes back to where it started. */
  private leaveGenerate(render = false) {
    this.stopGenerate()
    if (this.screen === 'generate') this.screen = this.generateOrigin()
    if (render) void this.refresh()
  }

  /** Ends a session still recording its brief (discarded, cancelled, or nothing was said). */
  private endGenerateRecording() {
    if (this.gen?.phase !== 'recording') return
    this.gen = null
    if (this.screen === 'generate') this.screen = this.generateOrigin()
  }

  private failGenerate(gen: GenerateSession, message: string) {
    this.settleGenerate(gen)
    gen.phase = 'failed'
    gen.message = message
    if (this.gen === gen && this.screen === 'generate') void this.renderGenerate()
  }

  /** After the fleet changes: a session whose machine went or was paired again is dropped; a waiting one looks again. */
  private checkGenerateFleet(gen: GenerateSession) {
    if (gen.phase === 'failed') return
    if (this.pairingOf(gen.machineId) !== gen.pairing) {
      const recording = gen.phase === 'recording'
      if (recording) { this.stopGenerate(); this.gen = gen } // keep it on screen as failed
      return this.failGenerate(gen, `${gen.label} was removed or paired again. ${recording ? 'Nothing was sent.' : 'Stopped waiting for the picture.'}`)
    }
    if (gen.phase === 'waiting') this.checkGenerate(gen)
  }

  /** Double tap (or Stop waiting) on the generate screen: stop waiting, or go back after a failure. */
  private backFromGenerate(gen: GenerateSession) {
    const waiting = gen.phase === 'sending' || gen.phase === 'waiting'
    this.leaveGenerate(!waiting)
    if (waiting) void this.showNotice('Stopped waiting. The picture thread keeps going in T3.', 3500)
  }

  /**
   * Starts the thread on the chosen machine: a Codex model when it offers one, the brief as a WAV and the
   * prompt (with Glasses mode when on). Nothing goes out once cancelled or the machine changed.
   */
  private async sendGenerate(gen: GenerateSession, wav: Uint8Array) {
    if (this.gen !== gen) { this.sending = false; return }
    gen.phase = 'sending'
    gen.startedAt = Date.now()
    void this.refresh()
    const valid = () => this.gen === gen && this.pairingOf(gen.machineId) === gen.pairing
    const machine = this.fleet.machine(gen.machineId)
    try {
      if (!machine || !valid()) throw new DestinationChangedError()
      const config = await machine.config().catch(() => null)
      const settings = this.fleet.state.settings
      const saved = { ...settings, projectId: gen.projectId }
      const codex = codexModel(config)
      // No Codex model here: the saved model if this machine offers it, else its default.
      const chosen = codex ? { ...saved, ...codex } : modelOffered(saved, config) === false ? { ...saved, instanceId: '', model: '' } : saved
      gen.model = chosen.model || config?.defaultModel?.model || ''
      const stamp = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      const threadId = await machine.launch({
        settings: chosen, title: `Glasses picture ${stamp}`, text: generatePrompt(gen.glassesMode, voiceText(settings)),
        attachment: { name: `brief-${Date.now()}.wav`, mimeType: 'audio/wav', bytes: wav },
        stillValid: valid,
      })
      this.sending = false
      // Cancelled, or failed (its machine went or was paired again), while the thread started: it keeps
      // going on the machine, and is not followed.
      if (this.gen !== gen || gen.phase !== 'sending') return
      gen.threadId = threadId
      gen.phase = 'waiting'
      gen.startedAt = Date.now()
      gen.timer = setTimeout(() => this.generateTimedOut(gen), GENERATE_TIMEOUT_MS)
      gen.handle = machine.openThread(threadId, live => {
        gen.live = live
        this.checkGenerate(gen)
      })
      void this.refresh()
    } catch (error) {
      this.sending = false
      if (this.gen !== gen || gen.phase !== 'sending') return
      this.failGenerate(gen, error instanceof DestinationChangedError
        ? `${gen.label} was removed or paired again. Nothing was sent.`
        : error instanceof Error ? error.message : 'The brief could not be sent.')
    }
  }

  /** Looks at the thread's reply: a linked picture opens in the viewer; a reply without one is shown. */
  private checkGenerate(gen: GenerateSession) {
    if (this.gen !== gen || gen.phase !== 'waiting' || !gen.live) return
    const thread = this.fleet.machine(gen.machineId)?.thread(gen.threadId)
    const state = generatedOf(gen.live, thread ? isBusy(thread.status) : null)
    gen.blocked = state.state === 'blocked'
    if (state.state !== 'done') { if (this.screen === 'generate') this.scheduleRender(); return }
    if (!state.media.length) {
      const said = stripImages(state.text).replace(/\s+/g, ' ').trim()
      return this.failGenerate(gen, `The reply had no picture the glasses can show.${said ? `\n\n${said.slice(0, 400)}` : ''}`)
    }
    this.settleGenerate(gen)
    this.gen = null
    // Only while its screen is up; it never takes over another screen.
    if (this.screen !== 'generate') return void this.showNotice('Your picture is ready in T3.', 4000)
    this.openGenerated(gen, state.media)
  }

  private generateTimedOut(gen: GenerateSession) {
    if (this.gen !== gen || gen.phase !== 'waiting') return
    this.failGenerate(gen, `No picture after ${Math.round(GENERATE_TIMEOUT_MS / 60_000)} min. The thread keeps going on ${gen.label}; its reply will be there.`)
  }

  /**
   * The new picture, full screen in the viewer (its thread's pictures, newest shown): zoom and the picture
   * menu work as for any other. With Glasses mode the picture is line art, so it is drawn as a diagram.
   */
  private openGenerated(gen: GenerateSession, media: Media[]) {
    this.loader.cancel()
    this.stopAsk()
    const scope = `${gen.pairing}|${gen.threadId}|`
    const items = media.map(m => ({ ...m, key: scope + m.key }))
    const choices = new Map<string, RenderChoice>(gen.glassesMode ? items.map(m => [m.key, { kind: 'diagram', invert: false }]) : [])
    const viewer = { machineId: gen.machineId, pairing: gen.pairing, threadId: gen.threadId, items, index: items.length - 1, top: 0, shown: null, choices, zoom: null, lastTap: null, council: false }
    this.viewer = viewer
    this.screen = 'media'
    this.clearNotice()
    this.loadMedia()
    this.detectCouncil(viewer)
  }

  private generateLines(gen: GenerateSession): string[] {
    const wrap = (text: string) => text.split('\n').flatMap(line => (line.trim() ? wrapWidth(line, TEXT_W - 8) : ['']))
    if (gen.phase === 'failed') return wrap(gen.message)
    const mode = `Glasses mode: ${gen.glassesMode ? 'on' : 'off'} · saved to generated/`
    if (gen.phase === 'recording') return wrap(`Say what to draw, then tap to send.\nDouble tap pauses; a swipe then discards it.\n\nOn ${gen.label}. ${mode}`)
    if (gen.phase === 'sending') return wrap(`Sending your brief to ${gen.label}…\n\n${mode}`)
    if (gen.blocked) return wrap(`Waiting for an approval in T3: answer it on your phone or computer.\n\n${mode}`)
    return wrap(`Generating on ${gen.label}${gen.model ? ` with ${gen.model}` : ''}…\nIt opens here when it is ready.\n\n${mode}`)
  }

  private generateStatus(gen: GenerateSession): { text: string; brightness: number } {
    if (this.recorder.busy || this.hold || this.sending) return this.statusRow(false)
    if (this.notice) return { text: this.notice, brightness: BRIGHT }
    if (gen.phase === 'recording') return { text: '● opening mic…', brightness: BRIGHT }
    if (gen.phase === 'sending') return { text: `${spinner(this.tick)} sending · double tap: cancel`, brightness: BRIGHT }
    if (gen.phase === 'waiting') {
      const elapsed = Date.now() - gen.startedAt
      const what = elapsed >= GENERATE_SLOW_MS ? 'still generating' : 'generating'
      return { text: `${spinner(this.tick)} ${what} ${Math.floor(elapsed / 1000)}s / ${Math.round(GENERATE_TIMEOUT_MS / 1000)}s · double tap: cancel`, brightness: BRIGHT }
    }
    return { text: 'double tap: back', brightness: DIM }
  }

  private generateMenu(gen: GenerateSession): Array<[number, string]> {
    if (this.hold || (this.latched && this.recorder.busy)) return this.voiceMenu()
    if (gen.phase === 'sending' || gen.phase === 'waiting') return [[MENU_GEN_STOP, 'Stop waiting']]
    return [[MENU_GEN_STOP, 'Back']]
  }

  /** The generate screen: what is happening, then the status row with the elapsed time. */
  private renderGenerate() {
    const gen = this.gen
    if (!gen) return
    const lines = this.generateLines(gen).slice(0, PAGE_ROWS)
    const status = this.generateStatus(gen)
    return this.draw(`generate:${gen.run}:${gen.phase}`, [
      { slot: 'head', x: 0, y: rowY(0), w: FULL_W, h: rowsH(1), text: fitWidth(`${MEDIA_MARK} Generate picture`, FULL_W - 8), brightness: BRIGHT },
      { slot: 'body', x: 0, y: rowY(1), w: FULL_W, h: rowsH(PAGE_ROWS), text: lines.map(l => clipWidth(l, FULL_W - 6)).join('\n'), brightness: MID },
      { slot: 'status', x: 0, y: rowY(1 + PAGE_ROWS), w: FULL_W, h: rowsH(1), text: fitWidth(status.text, FULL_W - 4), brightness: status.brightness },
    ], this.generateMenu(gen))
  }

  /** The time of day at the right end of the header row, or nothing (and no reserved width) when hidden. */
  private clockBox(): { w: number; boxes: Box[] } {
    const text = formatClock(new Date(), this.fleet.state.settings.clock)
    if (!text) return { w: 0, boxes: [] }
    return { w: CLOCK_W, boxes: [{ slot: 'clock', x: FULL_W - CLOCK_W, y: rowY(0), w: CLOCK_W, h: rowsH(1), text: alignRight(text, CLOCK_W), brightness: DIM }] }
  }

  private renderThread() {
    if (!this.current) return
    const thread = this.current
    const busy = isBusy(thread.status)
    const rows = THREAD_BODY_ROWS
    const lines = this.chat()
    this.scroll = contentChanged(this.scroll, lines.length, rows)
    const view = visible(lines, this.scroll, rows)
    const loading = !this.live.sequence && !this.live.messages.length
    const mark = markFor(thread.status, thread.needsInput, false)
    const runMs = thread.runStartedAt ? Date.now() - Date.parse(thread.runStartedAt) : null
    const badge = alignRight(titleBadge(mark, runMs), TITLE_SIDE_W - 6)
    const time = this.clockBox()
    const edge = FULL_W - time.w
    const multi = this.fleet.state.machines.length > 1
    const title = [thread.title, multi ? thread.machineLabel : ''].filter(Boolean).join(' · ')
    const status = this.statusRow(busy)
    const bar = chatBar(lines.length, rows, this.scroll.fromBottom)
    return this.draw(`thread:${keyOf(thread)}:${time.w}`, [
      { slot: 'head', x: 0, y: rowY(0), w: edge - TITLE_SIDE_W, h: rowsH(1), text: fitWidth(this.activeAlert()?.text ?? title, edge - TITLE_SIDE_W - 8), brightness: BRIGHT },
      { slot: 'side', x: edge - TITLE_SIDE_W, y: rowY(0), w: TITLE_SIDE_W, h: rowsH(1), text: badge, brightness: mark === 'run' || mark === 'ask' ? BRIGHT : DIM },
      ...time.boxes,
      // Chat sits between the title and the live line, so the newest activity is at the bottom, under the newest message.
      { slot: 'body', x: 0, y: rowY(1), w: TEXT_W, h: rowsH(rows), text: loading ? 'Loading…' : bottomAnchor(view.lines, rows) || 'No messages yet.', brightness: MID },
      ...this.barBoxes(bar, rowY(1), rowsH(rows)),
      { slot: 'status', x: 0, y: rowY(1 + rows), w: FULL_W, h: rowsH(1), text: fitWidth(status.text, FULL_W - 4), brightness: status.brightness },
    ], this.threadMenu())
  }

  // --- answering ---------------------------------------------------------------------------

  private openAnswer(request: PendingRequest) {
    this.answer = { request, q: 0, cursor: 0, top: 0, chosen: {}, voiced: {} }
    this.screen = 'answer'
    this.clearNotice()
    return this.renderAnswer()
  }

  private closeAnswer(notice?: string) {
    this.answer = null
    this.screen = 'thread'
    if (notice) void this.showNotice(notice)
    return this.renderThread()
  }

  private answerView(): AnswerView | null {
    const a = this.answer
    if (!a) return null
    if (a.request.kind === 'approval') return approvalView(a.request.what, a.request.detail, a.request.options)
    const q = a.request.questions[a.q]
    return questionView(q, a.q, a.request.questions.length, a.chosen[q.id] ?? [], Boolean(a.voiced[q.id]))
  }

  private answerHint(): { text: string; brightness: number } {
    if (this.recorder.busy || this.sending || this.hold || this.notice) return this.statusRow(false)
    const a = this.answer
    const view = this.answerView()
    if (!a || !view) return { text: 'swipe: next · tap: choose · 2x: back', brightness: DIM }
    // Where you are among the options, so it is clear there are more to swipe to.
    const where = view.rows.length > 1 ? `${Math.min(a.cursor + 1, view.rows.length)}/${view.rows.length}  ` : ''
    if (a.request.kind === 'approval') return { text: `${where}swipe: next · tap: choose · 2x: back`, brightness: DIM }
    const q = a.request.questions[a.q]
    return { text: `${where}swipe: next · tap: ${q.multiSelect ? 'tick · Done to go on' : 'choose'} · hold: say it`, brightness: DIM }
  }

  private renderAnswer() {
    const view = this.answerView()
    if (!view || !this.answer) return
    const promptRows = view.prompt.length
    const first = 1 + promptRows + (promptRows ? 1 : 0)
    const visibleRows = ROWS_TOTAL - 1 - first
    const a = this.answer
    a.cursor = Math.max(0, Math.min(view.rows.length - 1, a.cursor))
    a.top = choiceStart(view.rows, a.cursor, a.top, visibleRows)
    const { dim, bright } = choiceLayers(view.rows, a.cursor, a.top, visibleRows)
    const side = alignRight(view.side, TITLE_SIDE_W + 60 - 6)
    const hint = this.answerHint()
    return this.draw(`answer:${a.request.requestId}:${a.q}:${promptRows}`, [
      { slot: 'head', x: 0, y: rowY(0), w: FULL_W - TITLE_SIDE_W - 60, h: rowsH(1), text: fitWidth(view.head, FULL_W - TITLE_SIDE_W - 68), brightness: BRIGHT },
      { slot: 'side', x: FULL_W - TITLE_SIDE_W - 60, y: rowY(0), w: TITLE_SIDE_W + 60, h: rowsH(1), text: side, brightness: DIM },
      ...(promptRows ? [{ slot: 'prompt' as const, x: 0, y: rowY(1), w: FULL_W, h: rowsH(promptRows), text: view.prompt.join('\n'), brightness: MID }] : []),
      { slot: 'body', x: 0, y: rowY(first), w: FULL_W, h: rowsH(visibleRows), text: dim, brightness: 1 },
      { slot: 'selected', x: 0, y: rowY(first), w: FULL_W, h: rowsH(visibleRows), text: bright, brightness: BRIGHT },
      { slot: 'status', x: 0, y: rowY(ROWS_TOTAL - 1), w: FULL_W, h: rowsH(1), text: fitWidth(hint.text, FULL_W - 4), brightness: hint.brightness },
    ])
  }

  /** Records the chosen row: approvals answer immediately; questions advance, then submit. */
  private async chooseAnswer() {
    const a = this.answer
    const view = this.answerView()
    if (!a || !view) return
    const row = view.rows[a.cursor]
    if (!row) return
    if (a.request.kind === 'approval') return this.submitAnswer({ decision: row.key })
    const q = a.request.questions[a.q]
    if (q.multiSelect) {
      if (row.key === DONE_KEY) {
        if (!(a.chosen[q.id]?.length) && !a.voiced[q.id]) return this.showNotice('Pick at least one, or hold to say it.', 2500)
        return this.nextQuestion()
      }
      const current = a.chosen[q.id] ?? []
      a.chosen[q.id] = current.includes(row.key) ? current.filter(k => k !== row.key) : [...current, row.key]
      delete a.voiced[q.id]
      return this.renderAnswer()
    }
    a.chosen[q.id] = [row.key]
    delete a.voiced[q.id]
    return this.nextQuestion()
  }

  private async nextQuestion() {
    const a = this.answer
    if (!a || a.request.kind !== 'question') return
    if (a.q < a.request.questions.length - 1) {
      a.q++
      a.cursor = 0
      a.top = 0
      return this.renderAnswer()
    }
    const answers: Record<string, string | string[]> = {}
    for (const q of a.request.questions) {
      answers[q.id] = a.voiced[q.id] ? VOICE_ANSWER : q.multiSelect ? (a.chosen[q.id] ?? []) : (a.chosen[q.id]?.[0] ?? '')
    }
    return this.submitAnswer({ answers, voiceByQuestionId: a.voiced })
  }

  private async submitAnswer(response: Parameters<Machine['respond']>[2]) {
    const a = this.answer
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!a || !thread || !machine) return
    this.sending = true
    await this.renderAnswer()
    try {
      await machine.respond(thread.id, a.request.requestId, response)
      this.sending = false
      this.live = { ...this.live, requests: this.live.requests.filter(r => r.requestId !== a.request.requestId) }
      this.scroll = jumpToBottom(this.scroll)
      await this.closeAnswer('● answer sent')
    } catch (error) {
      this.sending = false
      await this.showNotice(error, 8000)
    }
  }

  // --- compose -----------------------------------------------------------------------------

  private async openCompose(kind: 'thread' | 'page' = 'thread') {
    this.composeKind = kind
    this.composeSession++
    this.closeThreadStream()
    this.closePageStream()
    this.screen = 'compose'
    this.clearNotice()
    this.composeModel = ''
    this.composeSwitched = false
    this.composeField = this.fleet.state.machines.length > 1 ? 'machine' : 'project'
    await this.renderCompose()
    await this.loadComposeConfig()
  }

  /**
   * Loads the default machine's config: its default model for display, and its model list, which decides whether
   * the saved model can be used there (see composeSettings).
   */
  private async loadComposeConfig() {
    const machine = this.fleet.defaultMachine
    if (!machine) return
    const config = await machine.config().catch(() => null)
    if (this.fleet.defaultMachine !== machine) return
    this.composeConfig = { machineId: machine.id, config }
    this.composeModel = config?.defaultModel?.model ?? ''
    if (this.screen === 'compose') await this.renderCompose()
  }

  /**
   * The new-thread settings for this machine. The project must be one of its projects (else no project), and the
   * saved model, chosen on the phone against whichever machine was the default then, is kept only if this
   * machine offers it; otherwise the server's default model is used. If the machine's model list is unknown
   * (not loaded yet, or the server would not say), the saved model is kept only when there is one machine or
   * the machine was not changed on the glasses, as before machines could be picked here.
   */
  private composeSettings(machine: Machine | undefined): NewThreadSettings {
    const settings = { ...this.fleet.state.settings, projectId: this.composeProjectId(machine) }
    if (!settings.model || !machine) return settings
    const known = this.composeConfig?.machineId === machine.id ? this.composeConfig.config : null
    const offered = modelOffered(settings, known) ?? (this.fleet.state.machines.length < 2 || !this.composeSwitched)
    return offered ? settings : { ...settings, instanceId: '', model: '' }
  }

  /** A message recorded here is recording, held, queued or sending: its destination must not change under it. */
  private composeLocked() {
    return this.recorder.busy || this.sending || !!this.hold || !!this.queued || this.snapping || !!this.snapReady
  }

  /** Switch the machine a new thread starts on, in the same order as the phone's Machines list. */
  private async cycleComposeMachine(step: number) {
    const machines = this.fleet.state.machines
    if (machines.length < 2 || this.composeLocked()) return
    const at = Math.max(0, machines.findIndex(m => m.id === this.fleet.defaultMachine?.id))
    await this.fleet.setDefaultMachine(machines[(at + step + machines.length) % machines.length].id)
    this.composeSwitched = true
    this.composeModel = ''
    await this.renderCompose()
    await this.loadComposeConfig()
  }

  /** Step through "No project" and the machine's projects, and save the choice like the phone's Project picker. */
  private async cycleComposeProject(step: number) {
    const ids = [SCRATCH, ...(this.fleet.defaultMachine?.projects() ?? []).map(p => p.id)]
    if (ids.length < 2 || this.composeLocked()) return
    const at = Math.max(0, ids.indexOf(this.composeProjectId(this.fleet.defaultMachine)))
    await this.fleet.updateSettings({ projectId: ids[(at + step + ids.length) % ids.length] })
    if (this.screen === 'compose') await this.renderCompose()
  }

  /** The chosen project lives on one machine. On a machine that doesn't have it, start the thread with no project. */
  private composeProjectId(machine: Machine | undefined) {
    const id = this.fleet.state.settings.projectId
    return machine ? projectOn(id, machine.projects()) : id
  }

  private renderCompose() {
    // While a message recorded here waits or sends, show where it will go, not what the phone has changed to.
    const queued = this.queued?.kind === 'new' && this.queued.session === this.composeSession ? this.queued : undefined
    const machine = queued ? this.fleet.machine(queued.machineId) : this.fleet.defaultMachine
    // A queued message was normalized against its machine when it was captured; the live view is normalized now.
    const settings = queued?.settings ?? this.composeSettings(machine)
    const projectId = settings.projectId
    const project = projectId === SCRATCH ? 'No project' : machine?.projects().find(p => p.id === projectId)?.title ?? 'Project'
    const multi = this.fleet.state.machines.length > 1
    const model = settings.model || this.composeModel || 'default model'
    const status = this.statusRow(false)
    // The setting a swipe changes is marked < like this >; with one machine only the project is shown.
    const field = (name: string, value: string, on: boolean) => `${name}  ${on ? `< ${value} >` : `  ${value}`}`
    const body = [
      ...(multi ? [field('Machine', machine?.record.label ?? '?', this.composeField === 'machine')] : []),
      field('Project', project, !multi || this.composeField === 'project'),
      model,
      '',
      ...(this.composeKind === 'page'
        ? ['Say what this page should show, and how often', 'it should update. A thread builds it and keeps it fresh.']
        : ['Hold the touchpad and say what you want.', 'Release to start the thread.']),
    ].map(line => fitWidth(line, FULL_W - 8)).join('\n')
    return this.draw('compose', [
      { slot: 'head', x: 0, y: rowY(0), w: FULL_W, h: rowsH(1), text: this.composeKind === 'page' ? '+ New page' : '+ New thread', brightness: BRIGHT },
      { slot: 'status', x: 0, y: rowY(1), w: FULL_W, h: rowsH(1), text: this.recorder.busy || this.sending || this.hold || this.snapping || this.snapReady || this.notice ? status.text : multi ? 'swipe to change · tap: machine/project' : 'swipe to change project · double tap back', brightness: this.recorder.busy || this.sending || this.hold || this.snapping || this.snapReady || this.notice ? status.brightness : DIM },
      { slot: 'body', x: 0, y: rowY(3), w: FULL_W, h: rowsH(7), text: body, brightness: MID },
    ], this.voiceMenu())
  }

  // --- notices -----------------------------------------------------------------------------

  private clearNotice() {
    clearTimeout(this.noticeTimer)
    this.notice = ''
  }

  private async showNotice(message: unknown, ms = NOTICE_MS) {
    this.notice = message instanceof Error ? message.message : String(message)
    clearTimeout(this.noticeTimer)
    this.noticeTimer = setTimeout(() => { this.notice = ''; void this.refresh() }, ms)
    await this.refresh()
  }

  // --- voice -------------------------------------------------------------------------------

  // --- alerts ------------------------------------------------------------------------------

  /** The alert in the header, while it is fresh. */
  private activeAlert(): Alert | null {
    if (this.alert && Date.now() >= this.alert.until) this.alert = null
    return this.alert
  }

  private showAlert(alert: Alert | null) {
    if (!alert) return
    this.alert = { ...alert, until: Date.now() + ALERT_MS }
    clearTimeout(this.alertTimer)
    this.alertTimer = setTimeout(() => { this.alert = null; void this.refresh() }, ALERT_MS + 50)
    void this.refresh()
  }

  /** Is this thread the one the user is looking at? Then it needs no announcement. */
  private isWatching(a: Alert): boolean {
    const target = a.action
    if (!target || target === 'usage') return false
    if (this.screen === 'thread' && this.current) return this.current.machineId === target.thread.machineId && this.current.id === target.thread.threadId
    const page = this.page && this.screen === 'list' && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    return Boolean(page && page.machineId === target.thread.machineId && page.threadId === target.thread.threadId)
  }

  /** Looks for what changed since last time (a thread needs you, finished, failed) and for limits running out. */
  private checkAlerts(state: FleetState) {
    const { alerts } = state.settings
    // Threads behind pages are not pinned or listed, so look them up by id.
    const pageThreads = state.settings.threadPages.flatMap(p => { const t = this.fleet.machine(p.machineId)?.thread(p.threadId); return t ? [t] : [] })
    const pageKeys = new Set(pageThreads.map(keyOf))
    const next = snapshotOf([...state.threads, ...state.others, ...pageThreads], pageKeys)
    const changes = threadAlerts(this.lastSnap, next, alerts).filter(a => !this.isWatching(a))
    this.lastSnap = next

    const warnings = limitWarnings(usageAccounts(this.pageMachines()), alerts.limitPercent, Date.now())
    const { fresh, active } = freshWarnings(warnings, this.limitActive)
    this.limitActive = active
    const limit: Alert[] = this.page === 'usage' ? [] : fresh.map(w => ({ key: w.key, text: `${MARK.ask} ${w.text}`, action: 'usage' as const }))
    this.showAlert(summarize([...limit, ...changes]))
  }

  /** What a tap does on an alert: open the thread, or go to Usage. */
  private followAlert(): boolean {
    const alert = this.activeAlert()
    if (!alert?.action) return false
    this.alert = null
    clearTimeout(this.alertTimer)
    if (alert.action === 'usage') {
      if (this.pages.includes('usage')) this.switchPage('usage')
      else void this.renderList()
    } else {
      const { machineId, threadId } = alert.action.thread
      const thread = this.fleet.machine(machineId)?.thread(threadId)
      if (thread) void this.open(thread)
    }
    return true
  }

  /** While an alert shows, the menu offers to open what it is about. */
  private alertMenu(): Array<[number, string]> {
    const alert = this.activeAlert()
    return alert?.action ? [[MENU_OPEN_ALERT, alert.action === 'usage' ? 'Open Usage' : `Open: ${alert.text.replace(/^\S+\s/, '')}`]] : []
  }

  /**
   * The thread menu: voice and other actions first, then suggested replies, then the fixed ones, and last
   * the item that switches which replies show. That item keeps its place within the 10, so it is there
   * whenever replies could be.
   */
  private threadMenu(): Array<[number, string]> {
    const actions = [...this.voiceMenu(), ...this.alertMenu(), ...(this.chatData().media.length ? [[MENU_VIEW_IMAGE, 'View newest image'] as [number, string]] : [])]
    if (this.hold || this.recorder.busy) return [...actions, ...this.quickMenu(MENU_MAX - actions.length)]
    const mode: [number, string] = [MENU_REPLY_MODE, `Replies: ${quickReplyModeLabel(this.fleet.state.settings.quickReplyMode)}`]
    return [...actions, ...this.quickMenu(MENU_MAX - actions.length - 1), mode]
  }

  /**
   * Replies in the thread menu, within `room` items: suggestions for the agent's last message (marked ▷),
   * then the user's fixed replies. Suggestions take only the room the fixed replies leave, except that
   * MIN_SMART of them may push out the last fixed ones (never the first MIN_FIXED).
   */
  private quickMenu(room: number): Array<[number, string]> {
    this.smartOffer = null
    if (this.hold || this.recorder.busy) return []
    const { quickReplies, quickReplyMode } = this.fleet.state.settings
    const smart = quickReplyMode === 'fixed' ? null : this.smartNow()
    // Smart only: the suggestions alone, or the fixed replies when there is nothing to suggest.
    const fixed = quickReplyMode === 'smart' && smart?.replies.length ? [] : quickReplies.slice(0, 5)
    const fit = Math.max(0, Math.min(MAX_SMART, Math.max(room - fixed.length, Math.min(MIN_SMART, room - Math.min(fixed.length, MIN_FIXED)))))
    const shown = smart ? smart.replies.slice(0, fit) : []
    if (smart && shown.length) this.smartOffer = { source: smart.source, replies: shown }
    return [
      ...shown.map((reply, i): [number, string] => [MENU_SMART + i, reply.label]),
      ...fixed.slice(0, Math.max(0, room - shown.length)).map((text, i): [number, string] => [MENU_QUICK + i, text]),
    ]
  }

  /** The thread menu's Replies item: on to the next mode, saved like a change on the phone. */
  private async cycleReplyMode() {
    // A menu drawn before recording or a send countdown began can still be clicked. The switch is hidden
    // then, so ignore it rather than change settings under the voice lock.
    if (this.screen !== 'thread' || this.hold || this.recorder.busy) return
    const quickReplyMode = nextQuickReplyMode(this.fleet.state.settings.quickReplyMode)
    await this.fleet.updateSettings({ quickReplyMode })
    // Recording may have started while saving: keep its status row instead of covering it.
    if (this.hold || this.recorder.busy) return
    await this.showNotice(`Quick replies: ${quickReplyModeLabel(quickReplyMode)}`, 2500)
  }

  /**
   * A suggested reply picked from the menu on the glasses: what that item showed, sent only if it still
   * answers the newest message (a page with newer suggestions may not have reached the glasses yet).
   */
  private async sendSmart(item: number) {
    const shown = this.smartOnGlasses
    const reply = shown?.items.get(item)
    if (!shown || !reply) return
    if (this.smartNow()?.source !== shown.source) {
      await this.showNotice('That suggestion is out of date. Nothing sent.', 3000)
      return
    }
    await this.sendQuick(reply.text, reply.label.slice(SMART_MARK.length))
  }

  /** Sends a quick reply; the notice shows `label`, which can be shorter than what is sent. */
  private async sendQuick(text: string, label = text) {
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!thread || !machine || this.screen !== 'thread') return
    try {
      await machine.sendText(thread, text)
      this.scroll = jumpToBottom(this.scroll)
      await this.showNotice(`● sent: ${label}`, 3000)
    } catch (error) {
      await this.showNotice(error, 6000)
    }
  }

  /** The glasses menu (tap, then long press) on screens that can record. */
  private voiceMenu(): Array<[number, string]> {
    if (this.hold) return [[MENU_CANCEL_SEND, this.photo ? 'Cancel photo + voice' : 'Cancel voice send']]
    if (this.latched && this.recorder.busy) return [[MENU_SEND_NOW, 'Send recording'], [MENU_DISCARD, 'Discard recording']]
    return [[MENU_RECORD, 'Record hands-free'], ...(import.meta.env.VITE_FEATURE_SNAP !== 'false' && this.snapOrigin() ? [[MENU_SNAP, 'Snap & Ask'] as [number, string]] : [])]
  }

  /** Where a Snap & Ask started here would go: the open thread or this compose screen. Null elsewhere. */
  private snapOrigin(): string | null {
    if (this.screen === 'compose') return `compose:${this.composeSession}`
    if (this.screen === 'thread' && this.current) return `thread:${keyOf(this.current)}`
    return null
  }

  /** The full destination of a Snap & Ask started now, or null if there is nowhere to send it. */
  private snapDestination(): SnapDestination | null {
    const screen = this.snapOrigin()
    const machine = this.screen === 'compose' ? this.fleet.defaultMachine : this.current && this.machineOf(this.current)
    return screen && machine ? { screen, machineId: machine.id, pairing: pairingOf(machine) } : null
  }

  /** Whether the machine the photo was taken for is still paired the same way (not removed, not re-paired). */
  private pairingHolds(dest: SnapDestination): boolean {
    const machine = this.fleet.machine(dest.machineId)
    return !!machine && pairingOf(machine) === dest.pairing
  }

  /** Whether a Snap & Ask started now would go exactly where `dest` says. */
  private destinationHolds(dest: SnapDestination): boolean {
    const now = this.snapDestination()
    return !!now && now.screen === dest.screen && now.machineId === dest.machineId && now.pairing === dest.pairing
  }

  /**
   * Snap & Ask: a photo from the phone's camera, then a spoken question about it, sent together to this
   * thread (or as a new thread from the compose screen). The glasses have no camera: the Even app opens the
   * phone's, and answers only after the shutter is pressed and the photo confirmed there. While it is open
   * the glasses are locked (a double tap cancels), so nothing else records and no stray voice-only message
   * goes out. The photo then waits for a tap, which starts the question hands-free: tap sends, and the
   * usual grace period and cancel apply.
   * The destination, pairing included, is fixed before the camera opens; if any of it changes before the
   * upload, the photo is discarded rather than sent somewhere else.
   */
  private async snapAndAsk() {
    const dest = this.snapDestination()
    if (!dest || this.snapping || this.snapReady || this.hold || this.recorder.busy || this.sending || this.queued) return
    this.snapping = true
    this.snapDest = dest
    this.snapLate = false
    const run = ++this.snapRun
    let opened = false
    this.clearNotice()
    this.fleet.setPhonePrompt(PHONE_PROMPT_CAMERA)
    // The glasses must not stay locked on the camera for ever. Armed before the "camera open" screen renders,
    // so a render that hangs is covered too: then the camera is never opened. Once it is open, the glasses
    // are released but a photo that still comes back is offered.
    const deadline = setTimeout(() => {
      if (run !== this.snapRun) return
      if (!opened) {
        this.abandonSnap()
        void this.showNotice('Camera took too long. Snap & Ask cancelled.', 3500)
        return
      }
      this.snapping = false
      this.snapLate = true
      this.fleet.setPhonePrompt(null)
      void this.showNotice('Still no photo. A late one will be offered.', 4000)
    }, SNAP_CAPTURE_MS)
    await this.refresh()
    // Cancelled (double tap, unpair, exit, deadline) while the screen rendered: never open the camera.
    if (run !== this.snapRun) return clearTimeout(deadline)
    opened = true
    let attachment: Attachment | null
    try {
      attachment = await takePhoto(this.bridge)
    } catch (error) {
      clearTimeout(deadline)
      if (run !== this.snapRun) return
      this.endSnap()
      return this.showNotice(error instanceof CameraUnavailableError ? 'Camera unavailable on this phone.' : error, 5000)
    }
    clearTimeout(deadline)
    if (run !== this.snapRun) return // abandoned meanwhile
    const late = this.snapLate
    this.endSnap()
    if (!attachment) return this.showNotice('Photo cancelled on phone. Nothing sent.', 3000)
    // A late photo never interrupts a message already on its way.
    if (this.hold || this.recorder.busy || this.sending || this.queued) return this.showNotice('Late photo dropped: a message was in progress.', 3500)
    // The phone's camera took a while: the glasses may have moved on, or the phone changed or re-paired the
    // machine. The photo is only for where it was taken.
    if (this.snapOrigin() !== dest.screen) return this.showNotice('Photo discarded: you left that screen.', 3500)
    if (!this.destinationHolds(dest)) return this.showNotice('Photo discarded: its machine changed.', 3500)
    this.snapReady = { attachment, dest, late }
    this.clearNotice()
    this.fleet.setPhonePrompt(PHONE_PROMPT_READY)
    await this.refresh()
  }

  /** The photo is back (or the camera failed): the glasses are no longer waiting on the phone. */
  private endSnap() {
    this.snapping = false
    this.snapDest = null
    this.snapLate = false
    this.fleet.setPhonePrompt(null)
  }

  /** Gives up on the photo the camera is taking: whatever it returns later is ignored. */
  private abandonSnap() {
    this.snapRun++
    this.endSnap()
  }

  /** A tap on a returned photo: record the question about it, if it still goes where it was taken for. */
  private async useSnapPhoto() {
    const ready = this.snapReady
    if (!ready) return
    this.dropSnapPhoto()
    if (this.snapOrigin() !== ready.dest.screen) return this.showNotice('Photo discarded: you left that screen.', 3500)
    if (!this.destinationHolds(ready.dest)) return this.showNotice('Photo discarded: its machine changed.', 3500)
    this.photo = { attachment: ready.attachment, dest: ready.dest }
    await this.startHandsFree()
    if (!this.recorder.busy) this.photo = null // the mic did not open; startRecording said why
  }

  /** Forgets a returned photo that was not used. */
  private dropSnapPhoto() {
    this.snapReady = null
    this.fleet.setPhonePrompt(null)
  }

  /**
   * After the fleet changes: a Snap & Ask, its recording, or a voice send waiting out its grace period
   * whose machine was removed (or, for a photo, paired again) is dropped rather than left pending.
   */
  private dropOrphanedSends() {
    if (this.snapDest && !this.pairingHolds(this.snapDest)) {
      this.abandonSnap()
      void this.showNotice('Snap & Ask cancelled: its machine was removed.', 3500)
    }
    if (this.snapReady && !this.pairingHolds(this.snapReady.dest)) {
      this.dropSnapPhoto()
      void this.showNotice('Photo discarded: its machine was removed.', 3500)
    }
    const queued = this.queued
    const queuedMachine = !queued ? undefined : queued.kind === 'page' ? queued.page.machineId : queued.machineId
    const queuedGone = !!queuedMachine && !this.fleet.machine(queuedMachine)
    const photoGone = !!this.photo && !this.pairingHolds(this.photo.dest)
    if (this.hold && (queuedGone || photoGone)) this.hold.cancel()
    else if (photoGone && this.recorder.busy) void this.cancelRecording('Photo and question discarded: its machine was removed.')
  }

  private async startHandsFree() {
    if (this.hold || this.recorder.busy) return
    this.latched = true
    await this.startRecording()
    if (!this.recorder.busy) this.latched = false // the mic did not open, or the screen cannot record
  }

  private async startRecording() {
    if (this.hold || this.snapping || this.snapReady) return
    if (this.screen === 'answer' && this.answer?.request.kind !== 'question') return
    const onPage = this.screen === 'list' && this.page !== null && isThreadPage(this.page)
    // On a picture only to ask about it (Ask about it / Ask council in its menu).
    const asking = this.askShowing()?.phase === 'recording' ? this.ask : null
    // On the generate screen only for its brief.
    const generating = this.screen === 'generate' && this.gen?.phase === 'recording' ? this.gen : null
    if ((this.screen !== 'thread' && this.screen !== 'compose' && this.screen !== 'answer' && !onPage && !asking && !generating) || this.sending) return
    if (this.recorder.busy && !this.recorder.paused) return
    const resuming = this.recorder.paused
    // Open the request socket now so sending on release doesn't wait for a handshake.
    const pageMeta = onPage ? this.threadPage(this.page!) : undefined
    const target = this.screen === 'compose' ? this.fleet.defaultMachine
      : asking ? this.fleet.machine(asking.machineId)
      : generating ? this.fleet.machine(generating.machineId)
      : pageMeta ? this.fleet.machine(pageMeta.machineId) : this.current && this.machineOf(this.current)
    target?.warm()
    this.clearNotice()
    if (!resuming) this.levels = Array.from({ length: LEVEL_SLOTS }, () => levelGlyph(0))
    const pending = this.refresh()
    const ok = await this.recorder.start(this.sdk.AudioInputSource.Glasses as AudioSource)
    await pending
    if (!ok) return this.showNotice('Mic unavailable. Check the Even app permissions.')
    if (this.recorder.releasedWhileOpening) return this.stopAndSend()
    await this.refresh()
  }

  private async stopAndSend() {
    this.latched = false
    const recording = await this.recorder.release()
    // A Snap & Ask photo goes with this recording or not at all.
    const photo = this.photo
    // Released while the mic was still opening: the question is taken once it opens (startRecording).
    if (!recording) { this.photo = null; if (!this.recorder.busy) { this.endAskRecording(); this.endGenerateRecording() } return this.refresh() }
    // Nothing is uploaded unless it is audible speech.
    const problem = audioProblem(recording.pcm)
    if (problem) { this.photo = null; this.endAskRecording(); this.endGenerateRecording(); return this.showNotice(AUDIO_PROBLEM_TEXT[problem]) }
    const ms = durationMs(recording.pcm)
    if (photo && this.snapOrigin() !== photo.dest.screen) {
      this.photo = null
      return this.showNotice('Photo and question discarded: you left that screen.', 4000)
    }
    if (photo && !this.destinationHolds(photo.dest)) {
      this.photo = null
      return this.showNotice('Photo and question discarded: its machine changed.', 4000)
    }

    const wav = pcm16ToWav(recording.pcm)
    // A spoken answer to the current question.
    if (this.screen === 'answer' && this.answer?.request.kind === 'question') {
      const q = this.answer.request.questions[this.answer.q]
      this.answer.voiced[q.id] = wav
      delete this.answer.chosen[q.id]
      return this.nextQuestion()
    }
    // Where it goes is decided now, not after the wait: the user may open another thread meanwhile.
    const target = this.voiceTarget()
    if (!target) return this.showNotice('This thread is no longer available.')
    this.queued = target
    if (target.kind === 'ask') { target.ask.phase = 'sending'; void this.refresh() }
    if (target.kind === 'generate') { target.gen.phase = 'sending'; void this.refresh() }
    try {
      await this.deliver(target, wav, ms, photo ?? undefined)
    } finally {
      if (this.queued === target) this.queued = null
      if (this.photo === photo) this.photo = null
    }
  }

  /** The grace period, then the send. */
  private async deliver(target: VoiceTarget, wav: Uint8Array, ms: number, snap?: { attachment: Attachment; dest: SnapDestination }) {
    const photo = snap?.attachment
    // A grace period to change your mind (set on the phone; 0 sends at once). A swipe sends now; tap, then
    // hold cancels (as does Cancel voice send in the menu that gesture opens). A tap with nothing after it
    // discards the message once the wait limit passes, so a stray tap cannot leave it queued for ever.
    const delay = this.fleet.state.settings.sendDelay
    if (delay > 0) {
      const hold = startSendHold(() => void this.refresh(), delay)
      this.hold = hold
      void this.refresh() // the first tick fired before `this.hold` was set
      const result = await hold.done
      if (this.hold === hold) this.hold = null
      if (result !== 'sent') {
        this.cancelledAt = Date.now()
        this.photo = null
        if (target.kind === 'ask' && this.ask === target.ask) this.ask = null
        if (target.kind === 'generate' && this.gen === target.gen) this.leaveGenerate()
        return this.showNotice(result === 'expired' ? `${photo ? 'Photo and voice' : 'Voice message'} discarded (no action).` : 'Cancelled. Nothing was sent.', 3000)
      }
    }

    this.sending = true
    await this.refresh()
    // Last check before anything is uploaded: the photo goes to the pairing it was taken for, or nowhere.
    // (The target was fixed from the same destination when the recording stopped.)
    if (snap && (!this.pairingHolds(snap.dest) || (target.kind !== 'page' && target.machineId !== snap.dest.machineId))) {
      this.sending = false
      this.photo = null
      return this.showNotice('Photo and question discarded: its machine was removed or paired again.', 4000)
    }
    // Uploading is several round trips; the pairing is checked again right before each POST, so an unpair
    // or re-pair during preparation cannot let the old session send the photo.
    const stillValid = snap ? () => this.pairingHolds(snap.dest) : undefined
    try {
      if (target.kind === 'new') await this.sendNewThread(target, wav, photo, stillValid)
      else if (target.kind === 'page') await this.sendToPage(target.page, wav)
      else if (target.kind === 'ask') await this.sendAsk(target.ask, wav)
      else if (target.kind === 'generate') await this.sendGenerate(target.gen, wav)
      else await this.sendReply(target, wav, ms, photo, stillValid)
    } catch (error) {
      this.sending = false
      if (error instanceof DestinationChangedError) {
        this.photo = null
        return this.showNotice(error.message, 4000)
      }
      await this.showNotice(error, 8000)
    }
  }

  /** Where a voice message recorded on this screen goes, or null if there is nowhere to send it. */
  private voiceTarget(): VoiceTarget | null {
    if (this.screen === 'generate') {
      const gen = this.gen
      return gen?.phase === 'recording' ? { kind: 'generate', machineId: gen.machineId, gen } : null
    }
    if (this.screen === 'media') {
      const ask = this.askShowing()
      return ask?.phase === 'recording' ? { kind: 'ask', machineId: ask.machineId, ask } : null
    }
    if (this.screen === 'compose') {
      const machine = this.fleet.defaultMachine
      // Normalize against the chosen machine before the snapshot: a project or model from another machine is dropped.
      const settings = this.composeSettings(machine)
      const project = !machine || settings.projectId === SCRATCH ? '' : machine.projects().find(p => p.id === settings.projectId)?.title ?? ''
      return {
        kind: 'new', machineId: machine?.id, forPage: this.composeKind === 'page', updates: this.composeUpdates,
        settings, project, session: this.composeSession,
      }
    }
    const page = this.screen === 'list' && this.page && isThreadPage(this.page) ? this.threadPage(this.page) : undefined
    if (page) return { kind: 'page', page }
    const thread = this.current
    const machine = thread && this.machineOf(thread)
    if (!thread || !machine) return null
    return { kind: 'reply', machineId: thread.machineId, thread }
  }

  private async sendReply(target: Extract<VoiceTarget, { kind: 'reply' }>, wav: Uint8Array, ms: number, photo?: Attachment, stillValid?: StillValid) {
    const machine = this.fleet.machine(target.machineId)
    if (!machine) {
      this.sending = false
      return this.showNotice('Voice message discarded: its machine is gone.', 4000)
    }
    // Missing from the thread list is not proof the thread is gone (a reconnect can bring back a filtered
    // list), so send anyway; if the server has really lost it, it rejects the send and that error shows.
    const thread = machine.thread(target.thread.id) ?? target.thread
    const prompt = voiceText(this.fleet.state.settings)
    await machine.sendVoice(thread, wav, photo ? `${prompt}\n\n${PHOTO_TEXT}` : prompt, photo, stillValid)
    this.sending = false
    const here = this.screen === 'thread' && this.current !== null && keyOf(this.current) === keyOf(thread)
    if (here) {
      this.scroll = jumpToBottom(this.scroll)
      await this.showNotice(`● sent ${photo ? `${SNAP_MARK} photo + ` : ''}${(ms / 1000).toFixed(1)}s of audio, waiting for reply`)
    } else {
      await this.showNotice(`● sent to ${thread.title}`, 3000)
    }
  }

  /** A voice message to the thread behind a page: what to change on it. */
  private async sendToPage(page: ThreadPage, wav: Uint8Array) {
    const machine = this.fleet.machine(page.machineId)
    // A page removed meanwhile is discarded; its thread is sent to as in sendReply, even if not listed.
    if (!machine || !this.fleet.state.settings.threadPages.some(p => p.id === page.id)) {
      this.sending = false
      return this.showNotice('Voice message discarded: its page was removed.', 4000)
    }
    const thread = machine.thread(page.threadId) ?? { id: page.threadId, status: 'idle' as const }
    await machine.sendVoice(thread, wav, `${voiceText(this.fleet.state.settings)}\n\nThis is about the page you keep for my glasses: reply with the whole updated page.`)
    this.sending = false
    await this.showNotice('● sent, the page will update', 3000)
  }

  private async sendNewThread(target: Extract<VoiceTarget, { kind: 'new' }>, wav: Uint8Array, photo?: Attachment, stillValid?: StillValid) {
    const machine = target.machineId ? this.fleet.machine(target.machineId) : undefined
    if (!machine) throw new Error('No T3 machine paired.')
    // Only what was captured when the recording stopped: the phone may have changed project or machine since.
    // The project was already checked against this machine then (see voiceTarget).
    const { forPage, updates, settings, project } = target
    const stamp = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    const title = forPage ? `Glasses page ${stamp}` : `Glasses ${stamp}`
    const spoken = photo ? `${voiceText(settings)}\n\n${PHOTO_TEXT}` : voiceText(settings)
    const threadId = await machine.launch({
      settings, title, text: forPage ? `${pagePrompt(updates)}\n\n${spoken}` : spoken,
      attachment: { name: `voice-${Date.now()}.wav`, mimeType: 'audio/wav', bytes: wav },
      ...(photo ? { photo, stillValid } : {}),
    })
    // `sending` stays set until the screen is settled, so the phone cannot open a thread in between. Even so,
    // only take over the screen if the compose screen this was recorded on is still the one showing.
    const stillComposing = () => this.screen === 'compose' && this.composeSession === target.session
    if (forPage) {
      const id = threadPageId(machine.id, threadId)
      const page: ThreadPage = { id, machineId: machine.id, threadId, title: 'New page', updates }
      // The page lists are read fresh: they may have changed during the launch, and are not launch settings.
      const current = this.fleet.state.settings
      await this.fleet.updateSettings({
        threadPages: [...current.threadPages, page],
        pages: [...current.pages, id],
      })
      this.sending = false
      if (!stillComposing()) return this.showNotice('● page started', 3000)
      this.composeKind = 'thread'
      this.screen = 'list'
      return this.switchPage(id)
    }
    this.sending = false
    if (!stillComposing()) return this.showNotice(`● started: ${title}`, 3000)
    // The new thread may not be in the feed yet; open it from what we know and let the stream fill in.
    await this.open(machine.thread(threadId) ?? {
      machineId: machine.id, machineLabel: machine.record.label, id: threadId, title, project,
      status: 'starting', needsInput: false, updatedAt: new Date().toISOString(), runStartedAt: new Date().toISOString(),
    })
  }

  /** Keeps what was said; the user can continue, send, or discard. */
  private async pauseRecording() {
    if (await this.recorder.pause()) await this.refresh()
  }

  private async cancelRecording(reason?: string) {
    this.latched = false
    this.photo = null
    this.endAskRecording()
    this.endGenerateRecording()
    await this.recorder.cancel()
    if (reason) await this.showNotice(reason, 2500)
    else await this.refresh()
  }

  // --- input -------------------------------------------------------------------------------

  private onEvent(event: EvenHubEvent) {
    const { OsEventTypeList: T } = this.sdk
    if (event.audioEvent) {
      const chunk = new Uint8Array(event.audioEvent.audioPcm)
      this.recorder.push(chunk)
      if (this.recorder.recording) {
        this.levels = [...this.levels.slice(1 - LEVEL_SLOTS), levelGlyph(peak(chunk))]
        this.scheduleRender()
      }
      return
    }
    // A single tap is eventType 0, which protobuf omits, so default it only inside a present envelope.
    const typeOf = (envelope?: { eventType?: EventType }) => (envelope ? envelope.eventType ?? T.CLICK_EVENT : null)
    const sys = typeOf(event.sysEvent)
    const text = typeOf(event.textEvent)
    const list = typeOf(event.listEvent)
    const any = (type: EventType) => sys === type || text === type || list === type

    // The app is closing: nothing pending may go out later, and nothing may stay locked.
    if (any(T.SYSTEM_EXIT_EVENT) || any(T.ABNORMAL_EXIT_EVENT)) {
      this.hold?.cancel()
      if (this.snapDest) this.abandonSnap()
      this.dropSnapPhoto()
      this.stopAsk()
      this.stopGenerate()
      void this.cancelRecording()
      return
    }
    // The glasses' own menu (tap, then long press).
    if (event.menuItemClickEvent) {
      // The camera is open or a photo waits for its tap: the glasses are locked to it. A quick reply, a page
      // switch or anything else from the menu would go out (or move away) under it; a double tap cancels instead.
      if (this.snapping || this.snapReady) return
      const item = event.menuItemClickEvent.itemID ?? -1
      if (item === MENU_CANCEL_SEND) {
        if (this.hold) this.hold.cancel()
        // The hold of tap-then-hold has usually cancelled it already; keep that notice.
        else if (Date.now() - this.cancelledAt > 10_000) void this.showNotice('Nothing to cancel.', 2000)
      } else if (item >= MENU_PAGE && item < MENU_PAGE + Math.min(PAGE_MENU_MAX, this.pages.length)) {
        this.switchPage(this.pages[item - MENU_PAGE])
      } else if (item >= MENU_QUICK && item < MENU_QUICK + 5) {
        const reply = this.fleet.state.settings.quickReplies[item - MENU_QUICK]
        if (reply) void this.sendQuick(reply)
      } else if (item >= MENU_SMART && item < MENU_SMART + MAX_SMART) {
        void this.sendSmart(item)
      } else if (item === MENU_REPLY_MODE) {
        void this.cycleReplyMode()
      } else if (item === MENU_BACK) {
        this.usageDriver = null; this.pageCursor = 0; this.pageTop = 0; this.armed = null
        void this.renderList()
      } else if (item === MENU_TASK_RUN) {
        void this.runSelectedTask()
      } else if (item === MENU_TASK_PAUSE) {
        void this.toggleSelectedTask()
      } else if (item === MENU_PAGE_REFRESH) {
        void this.refreshThreadPage()
      } else if (item === MENU_GENERATE) {
        if (this.screen === 'list') void this.startGenerate('list')
      } else if (item === MENU_GEN_STOP) {
        if (this.screen === 'generate' && this.gen) this.backFromGenerate(this.gen)
      } else if (item === MENU_ASK_BACK) {
        const ask = this.askShowing()
        if (ask) this.backFromAsk(ask)
      } else if (item === MENU_ASK_SHOW) {
        this.showAskAgain()
      } else if (item === MENU_ASK_REDRAW) {
        this.showAskRedraw()
      } else if (item >= MENU_ASK_ZOOM && item < MENU_ASK_ZOOM + ASK_ZOOM_MAX) {
        this.zoomToAnswer(item - MENU_ASK_ZOOM)
      } else if (isMediaMenuItem(item)) {
        this.pickMediaMenu(item)
      } else if (item === MENU_VIEW_IMAGE) {
        if (this.screen === 'thread') this.openMedia()
      } else if (item === MENU_OPEN_ALERT) {
        this.followAlert()
      } else if (item === MENU_ALLOW || item === MENU_DENY) {
        void this.decideDashboard(item === MENU_ALLOW ? 'allow' : 'deny')
      } else if (item === MENU_REFRESH) {
        for (const m of this.fleet.state.machines) this.fleet.machine(m.id)?.refreshInsights(true)
      } else if (item === MENU_NEW_PAGE) {
        void this.openCompose('page')
      } else if (item === MENU_JUMP_TOP && this.screen === 'list') {
        this.jumpToTop()
      } else if (item === MENU_RECORD) {
        void this.startHandsFree()
      } else if (item === MENU_SNAP) {
        void this.snapAndAsk()
      } else if (item === MENU_SEND_NOW) {
        void this.stopAndSend()
      } else if (item === MENU_DISCARD) {
        void this.cancelRecording('Recording discarded.')
      }
      return
    }
    // While a send is counting down: a swipe sends now; tap, then hold cancels. The tap stops the clock
    // so the hold (or Cancel in the menu it opens) cannot lose the race to a short countdown. A double tap
    // does nothing, so one meant for a notification cannot cancel the message by accident.
    if (this.hold) {
      // A swipe on a picture is never "send now", however the picture came to be up.
      if (text === T.SCROLL_TOP_EVENT || text === T.SCROLL_BOTTOM_EVENT) { if (this.screen !== 'media' || this.askShowing()) holdInput(this.hold, 'swipe') }
      else if (sys === T.LONG_PRESS_EVENT) holdInput(this.hold, 'longPress')
      else if (any(T.FOREGROUND_EXIT_EVENT)) holdInput(this.hold, 'foregroundExit') // a notification or the Even menu is up
      else if (any(T.FOREGROUND_ENTER_EVENT)) holdInput(this.hold, 'foregroundEnter')
      else if (any(T.CLICK_EVENT)) holdInput(this.hold, 'tap')
      return
    }
    // The phone's camera is open: opening it takes the Even app to the background and back, so foreground
    // events mean nothing here. Only a double tap counts: it gives up on the camera.
    if (this.snapping) {
      if (any(T.DOUBLE_CLICK_EVENT)) { this.abandonSnap(); void this.showNotice('Snap & Ask cancelled.', 2500) }
      return
    }
    // A photo is back: tap records the question about it, double tap drops it. Nothing else records meanwhile.
    if (this.snapReady) {
      if (any(T.DOUBLE_CLICK_EVENT)) { this.dropSnapPhoto(); void this.showNotice('Photo dropped. Nothing sent.', 2500) }
      else if (any(T.CLICK_EVENT)) void this.useSnapPhoto()
      return
    }
    // Something else took the screen (a notification, the Even menu): pause, don't lose the recording.
    if (any(T.FOREGROUND_EXIT_EVENT)) {
      // The Even menu can open with no hold reported: the tap just before it did not mean to change the
      // picture. Its view goes back now, but is only drawn once the glasses are back, not under the menu.
      if (this.screen === 'media') this.undoMediaTap(false)
      void this.pauseRecording()
      return
    }
    if (any(T.FOREGROUND_ENTER_EVENT)) {
      if (this.mediaRedraw) {
        this.mediaRedraw = false
        if (this.screen === 'media') void this.renderMedia()
      }
      void this.fleet.machine(this.current?.machineId ?? this.fleet.defaultMachine?.id)?.poll()
      return
    }

    if (any(T.DOUBLE_CLICK_EVENT)) {
      // Double taps while talking are usually dismissing notifications. Pause on the first; while
      // paused, ignore them so the recording survives a stack of notifications.
      if (this.recorder.recording || (this.recorder.busy && !this.recorder.paused)) void this.pauseRecording()
      else if (this.recorder.paused) return
      else if (this.fleet.state.phase === 'unpaired') void this.bridge.shutDownPageContainer(1)
      else if (this.screen === 'answer') void this.closeAnswer()
      else if (this.screen === 'generate') { if (this.gen) this.backFromGenerate(this.gen); else this.leaveGenerate(true) }
      else if (this.screen === 'media') {
        const ask = this.askShowing()
        if (ask) this.backFromAsk(ask)
        else if (!this.unzoomMedia()) void this.closeMedia()
      }
      else if (this.screen === 'thread') void this.closeThread()
      else if (this.screen === 'compose') { this.screen = 'list'; void this.renderList() }
      else if (this.armed) { this.armed = null; void this.renderList() }
      else if (this.page === 'usage' && this.usageDriver) { this.usageDriver = null; this.pageCursor = 0; this.pageTop = 0; void this.renderList() }
      else if (this.page !== this.fleet.state.settings.startPage) this.switchPage(this.fleet.state.settings.startPage)
      else void this.bridge.shutDownPageContainer(1)
      return
    }
    if (sys === T.LONG_PRESS_EVENT) {
      if (this.latched && !this.recorder.paused) return // hands-free: the touchpad is not held
      this.latched = false // holding to continue a paused hands-free recording goes back to push-to-talk
      // A picture is being looked at; hold to talk from the thread. Only a paused question about it resumes here.
      if (this.screen === 'media' && !(this.askShowing()?.phase === 'recording' && this.recorder.paused)) { this.undoMediaTap(); return }
      if (this.screen === 'list' && this.page && isThreadPage(this.page)) void this.startRecording()
      else if (this.screen === 'list') { if (this.page === 'pinned' || this.page === 'chats') this.jumpToTop() }
      else void this.startRecording()
      return
    }
    if (sys === T.LONG_PRESS_RELEASE_EVENT) {
      if (this.latched) return
      if (this.recorder.recording || (this.recorder.busy && !this.recorder.paused)) void this.stopAndSend()
      return
    }

    if (this.recorder.paused) {
      if (any(T.CLICK_EVENT)) void this.stopAndSend()
      else if (text === T.SCROLL_TOP_EVENT || text === T.SCROLL_BOTTOM_EVENT) void this.cancelRecording('Recording discarded.')
      return
    }

    // A hands-free recording: tap sends. Swipes are ignored so a stray one cannot lose it.
    if (this.latched && this.recorder.busy) {
      if (any(T.CLICK_EVENT)) void this.stopAndSend()
      return
    }

    if (any(T.CLICK_EVENT)) {
      if (this.screen === 'status' && this.fleet.state.phase === 'unpaired') { void this.fleet.startDemo(); return }
      if (this.screen === 'list' && this.page === 'usage') void this.tapUsage()
      else if (this.screen === 'list' && this.page === 'dashboard') void this.tapDashboard()
      else if (this.screen === 'list' && this.page === 'tasks') void this.tapTasks()
      else if (this.screen === 'list' && this.page && isThreadPage(this.page)) { this.pageTop = 0; void this.renderList() }
      else if (this.screen === 'list') this.openCursor()
      else if (this.screen === 'answer') { if (!this.sending) void this.chooseAnswer() }
      else if (this.screen === 'compose') {
        if (this.fleet.state.machines.length < 2 || this.composeLocked()) return
        this.composeField = this.composeField === 'machine' ? 'project' : 'machine'
        void this.renderCompose()
      }
      // Tap in a thread: answer what the agent is asking, or jump back to the newest message.
      else if (this.screen === 'thread') {
        const picture = this.visibleMedia()
        if (this.scroll.following && this.live.requests[0]) void this.openAnswer(this.live.requests[0])
        else if (picture !== null) this.openMedia(picture)
        else { this.scroll = jumpToBottom(this.scroll); void this.renderThread() }
      }
      // Tap on a picture that failed to load tries again.
      // The answer view: a tap does nothing (swipes scroll it, the menu acts on it).
      else if (this.screen === 'media' && this.askShowing()) return
      else if (this.screen === 'media' && this.viewer?.shown?.kind === 'error' && !this.composeLocked()) this.loadMedia()
      // Tap on a picture zooms in, or (zoomed) changes what a swipe does.
      else if (this.screen === 'media' && !this.composeLocked()) this.tapMedia()
      return
    }

    if (text === T.SCROLL_TOP_EVENT || text === T.SCROLL_BOTTOM_EVENT) {
      const up = text === T.SCROLL_TOP_EVENT
      if (this.screen === 'list' && (this.page === 'usage' || this.page === 'tasks' || this.page === 'dashboard')) {
        this.armed = null
        // Move the highlight when there is something to choose, otherwise scroll.
        if (this.choices(this.pageLines()).length) this.pageCursor = Math.max(0, this.pageCursor + (up ? -1 : 1))
        else this.pageTop = Math.max(0, this.pageTop + (up ? -1 : 1))
        void this.renderList()
      } else if (this.screen === 'list' && this.page && isThreadPage(this.page)) {
        this.pageTop = Math.max(0, this.pageTop + (up ? -1 : 1))
        void this.renderList()
      } else if (this.screen === 'list') this.moveCursor(up ? -1 : 1)
      else if (this.screen === 'answer' && this.answer) { this.answer.cursor += up ? -1 : 1; void this.renderAnswer() }
      else if (this.screen === 'media') { if (!this.composeLocked()) this.stepMedia(up ? -1 : 1) }
      else if (this.screen === 'compose' && !this.composeLocked()) {
        void (this.composeField === 'machine' && this.fleet.state.machines.length > 1 ? this.cycleComposeMachine(up ? -1 : 1) : this.cycleComposeProject(up ? -1 : 1))
      }
      else if (this.screen === 'thread') {
        const total = this.chat().length
        this.scroll = up ? scrollOlder(this.scroll, total, THREAD_BODY_ROWS) : scrollNewer(this.scroll, total, THREAD_BODY_ROWS)
        // Scrolling should feel immediate, not wait for the batched redraw.
        void this.renderThread()
      }
    }
  }
}
