import type { Page, Route, WebSocketRoute } from '@playwright/test'

/**
 * Fake T3 servers for end-to-end tests: the app's own HTTP and WebSocket traffic to each machine's
 * origin is answered here, in the protocol the app speaks (pairing, shell and thread snapshots, the
 * RPC socket). Nothing leaves the test browser. Every request is recorded so a test can assert what
 * the app actually sent, and to whom.
 */

export interface FakeThread {
  id: string
  title: string
  projectId: string
  status?: string
  /** An open approval or question on the thread; the shell marks the thread as needing input. */
  request?: FakeApproval
  /** The assistant's latest reply. */
  reply?: string
}

export interface FakeApproval {
  requestId: string
  prompt: string
  requestKind?: string
  /** Exactly what the server offers; omitted means the app's own fallback list. */
  options?: Array<{ decision: string; label: string }>
}

export interface FakeMachine {
  origin: string
  environmentId: string
  label: string
  projects: Array<{ id: string; title: string }>
  threads: FakeThread[]
  /** Models offered by this machine, as `instanceId/slug`. The first is the server default. */
  models: string[]
  /** What `attachments.createUploadUrl` hands back as the upload path. */
  uploadPath?: string
  /** The scopes a pairing is granted; operate access by default. */
  scope?: string
}

export interface Recorded {
  origin: string
  method: string
  path: string
}

export interface RpcCall {
  origin: string
  tag: string
  payload: Record<string, unknown>
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
}

const ISO = '2026-12-01T12:00:00.000Z'

function shellThread(t: FakeThread) {
  return {
    id: t.id, projectId: t.projectId, title: t.title, status: t.status ?? (t.request ? 'waiting' : 'idle'),
    pinnedAt: ISO, pinOrderKey: null, createdAt: ISO, updatedAt: ISO, archivedAt: null, deletedAt: null,
    pendingRuntimeRequest: t.request ? { kind: 'approval' } : null, lineage: {},
  }
}

function threadSnapshot(t: FakeThread) {
  const messages = t.reply ? [{ id: `${t.id}-m1`, role: 'assistant', text: t.reply, streaming: false, createdAt: ISO }] : []
  const visibleTurnItems = t.request ? [{
    item: {
      id: `${t.id}-req`, type: 'approval_request', status: 'pending', requestId: t.request.requestId,
      requestKind: t.request.requestKind ?? 'command', prompt: t.request.prompt,
      ...(t.request.options ? { options: t.request.options } : {}),
    },
  }] : []
  return { snapshotSequence: 1, projection: { messages, visibleTurnItems } }
}

export class FakeT3 {
  /** Every HTTP request the app made to a fake origin (or to `elsewhere` origins). */
  readonly http: Recorded[] = []
  /** Every RPC request sent over a socket. */
  readonly rpcs: RpcCall[] = []
  /** The bytes of every attachment uploaded, by upload path. */
  readonly uploads: Array<{ origin: string; path: string; bytes: Buffer }> = []

  /** RPC tags whose answers are held back until released (to catch the app mid-request). */
  private gates = new Map<string, Promise<void>>()
  /** Threads the app started, by id: they load like any other thread. */
  private launched = new Map<string, FakeThread>()
  /** The reply a started thread gives, from what it was started with; none leaves it without one. */
  private answer: ((launch: Record<string, unknown>) => string | undefined) | null = null

  /** Open thread subscriptions, by machine origin and thread id: where `pushMessage` sends its events. */
  private threadStreams = new Map<string, (values: unknown[]) => void>()
  private eventSequence = 1

  /** The machine's server announces a new or changed message on a thread the app has open. */
  pushMessage(origin: string, threadId: string, message: { id: string; role: 'user' | 'assistant'; text: string; streaming?: boolean }) {
    const send = this.threadStreams.get(`${origin} ${threadId}`)
    if (!send) throw new Error(`thread ${threadId} is not open on ${origin}`)
    this.eventSequence += 1
    send([{ kind: 'event', sequence: this.eventSequence, event: { type: 'message.updated', payload: { streaming: false, createdAt: ISO, ...message } } }])
  }

  /** Whether the app has a thread subscription open on this machine. */
  watching(origin: string, threadId: string) {
    return this.threadStreams.has(`${origin} ${threadId}`)
  }

  /** Files in a thread's workspace that `assets.createUrl` signs and the asset route serves, by workspace path. */
  private files = new Map<string, { body: Buffer; mimeType: string }>()
  /** Signed asset tokens handed out, to the workspace path each one serves. */
  private tokens = new Map<string, string>()

  /** A file the agent "saved": a workspace-relative path the app can sign and download. */
  serveFile(path: string, body: Buffer, mimeType: string) {
    this.files.set(path, { body, mimeType })
  }

  /** Threads the app starts from now on reply as `answer` says. */
  answerLaunches(answer: (launch: Record<string, unknown>) => string | undefined) {
    this.answer = answer
  }

  private constructor(readonly machines: FakeMachine[]) {}

  /** Hold every answer to this RPC until the returned function is called. */
  holdRpc(tag: string): () => void {
    let release!: () => void
    this.gates.set(tag, new Promise<void>(resolve => { release = resolve }))
    return () => { this.gates.delete(tag); release() }
  }

  /**
   * Route each machine's origin, plus `elsewhere` origins that must never be contacted (recorded and
   * refused), before the page loads.
   */
  static async install(page: Page, machines: FakeMachine[], elsewhere: string[] = []) {
    const fake = new FakeT3(machines)
    for (const m of machines) {
      await page.route(`${m.origin}/**`, route => fake.onHttp(m, route))
      const ws = m.origin.replace(/^http/, 'ws')
      await page.routeWebSocket(url => url.toString().startsWith(`${ws}/ws`), socket => fake.onSocket(m, socket))
    }
    for (const origin of elsewhere) {
      await page.route(`${origin}/**`, route => {
        const url = new URL(route.request().url())
        fake.http.push({ origin, method: route.request().method(), path: url.pathname })
        return route.fulfill({ status: 500, headers: CORS, body: 'not here' })
      })
    }
    return fake
  }

  rpcsTo(origin: string, tag?: string) {
    return this.rpcs.filter(c => c.origin === origin && (!tag || c.tag === tag))
  }

  httpTo(origin: string) {
    return this.http.filter(r => r.origin === origin)
  }

  private async onHttp(m: FakeMachine, route: Route) {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    this.http.push({ origin: m.origin, method, path: url.pathname })
    const json = (body: unknown, status = 200) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    const path = url.pathname
    if (path === '/.well-known/t3/environment') return json({ environmentId: m.environmentId, label: m.label })
    if (path === '/oauth/token') {
      return json({ access_token: `token-${m.environmentId}`, expires_in: 3600, scope: m.scope ?? 'orchestration:read orchestration:operate' })
    }
    if (path === '/api/auth/websocket-ticket') return json({ ticket: `ticket-${m.environmentId}` })
    if (path === '/api/orchestration/shell') return json({ threads: m.threads.map(shellThread), projects: m.projects })
    const thread = /^\/api\/orchestration\/threads\/([^/]+)\/bounded$/.exec(path)
    if (thread) {
      const id = decodeURIComponent(thread[1])
      const t = m.threads.find(x => x.id === id) ?? this.launched.get(id)
      return t ? json(threadSnapshot(t)) : json({ error: 'no such thread' }, 404)
    }
    const asset = /^\/api\/assets\/([^/]+)\/[^/]+$/.exec(path)
    if (asset && method === 'GET') {
      const file = this.files.get(this.tokens.get(asset[1]) ?? '')
      return file ? route.fulfill({ status: 200, headers: { ...CORS, 'content-type': file.mimeType }, body: file.body }) : json({ error: 'gone' }, 404)
    }
    if (method === 'POST' && path.startsWith('/api/attachments/')) {
      this.uploads.push({ origin: m.origin, path, bytes: request.postDataBuffer() ?? Buffer.alloc(0) })
      return json({})
    }
    return json({ error: 'not faked' }, 404)
  }

  private onSocket(m: FakeMachine, socket: WebSocketRoute) {
    socket.onMessage(async raw => {
      let frame: { _tag: string; id?: string; tag?: string; payload?: Record<string, unknown> }
      try { frame = JSON.parse(String(raw)) } catch { return }
      if (frame._tag !== 'Request' || !frame.tag) return
      const id = frame.id!
      const payload = frame.payload ?? {}
      this.rpcs.push({ origin: m.origin, tag: frame.tag, payload })
      await this.gates.get(frame.tag)
      const ok = (value: unknown) => socket.send(JSON.stringify({ _tag: 'Exit', requestId: id, exit: { _tag: 'Success', value } }))
      const chunk = (values: unknown[]) => socket.send(JSON.stringify({ _tag: 'Chunk', requestId: id, values }))
      switch (frame.tag) {
        case 'orchestration.subscribeShell':
          return chunk([{ kind: 'snapshot', snapshot: { threads: m.threads.map(shellThread), projects: m.projects, snapshotSequence: 1 } }])
        case 'orchestration.subscribeThread':
          this.threadStreams.set(`${m.origin} ${String(payload.threadId)}`, chunk)
          return chunk([])
        case 'server.getConfig': {
          const byInstance = new Map<string, string[]>()
          for (const model of m.models) {
            const [instanceId, slug] = model.split('/')
            byInstance.set(instanceId, [...(byInstance.get(instanceId) ?? []), slug])
          }
          const [defaultInstance, defaultSlug] = m.models[0].split('/')
          return ok({
            providers: [...byInstance].map(([instanceId, slugs]) => ({ instanceId, displayName: instanceId, models: slugs.map(slug => ({ slug })) })),
            settings: { defaultModelSelection: { instanceId: defaultInstance, model: defaultSlug } },
          })
        }
        case 'attachments.createUploadUrl':
          return ok({ attachmentId: `att-${this.rpcs.length}`, relativeUrl: m.uploadPath ?? `/api/attachments/upload-${this.rpcs.length}` })
        case 'projects.ensureScratch':
          return ok({ projectId: `scratch-${m.environmentId}` })
        case 'orchestration.launchThread': {
          const threadId = String(payload.threadId)
          this.launched.set(threadId, { id: threadId, title: String(payload.title), projectId: String(payload.projectId), reply: this.answer?.(payload) })
          return ok({ threadId })
        }
        case 'orchestration.dispatchCommand':
          return ok({ sequence: 2 })
        case 'assets.createUrl': {
          const resource = (payload.resource ?? {}) as { _tag?: string; path?: string }
          const file = resource._tag === 'workspace-file' && resource.path ? this.files.get(resource.path) : undefined
          if (!file) return socket.send(JSON.stringify({ _tag: 'Exit', requestId: id, exit: { _tag: 'Failure', cause: [{ _tag: 'Fail', error: { _tag: 'AssetWorkspaceAssetNotFoundError', message: 'not found' } }] } }))
          const token = `tok${this.tokens.size + 1}`
          this.tokens.set(token, resource.path!)
          return ok({ relativeUrl: `/api/assets/${token}/${resource.path!.split('/').at(-1)}` })
        }
        default:
          return socket.send(JSON.stringify({ _tag: 'Exit', requestId: id, exit: { _tag: 'Failure', cause: [{ _tag: 'Fail', error: { message: `not faked: ${frame.tag}` } }] } }))
      }
    })
  }
}

/** Pairs a fake machine through the phone page, exactly as a user types it. */
export async function pairOnPhone(page: Page, m: FakeMachine) {
  // Once something is paired, the phone shows tabs and pairing lives under Machines.
  const tab = page.getByRole('tab', { name: 'Machines' })
  if (await tab.isVisible()) {
    await tab.click()
    await page.getByText('Add a machine by address').click()
  }
  await page.getByLabel('Server address or pairing link').fill(m.origin)
  await page.getByLabel('Pairing code').fill('PAIR-CODE')
  await page.getByRole('button', { name: 'Connect' }).click()
}

export const ALPHA: FakeMachine = {
  origin: 'http://alpha.test',
  environmentId: 'env-alpha',
  label: 'Alpha',
  projects: [{ id: 'p-api', title: 'api' }, { id: 'p-web', title: 'web' }],
  threads: [{ id: 'a1', title: 'Alpha chores', projectId: 'p-api', reply: 'All done on alpha.' }],
  models: ['claude/alpha-model', 'codex/shared-model'],
}

export const BETA: FakeMachine = {
  origin: 'http://beta.test',
  environmentId: 'env-beta',
  label: 'Beta',
  projects: [{ id: 'p-infra', title: 'infra' }],
  threads: [{ id: 'b1', title: 'Beta chores', projectId: 'p-infra', reply: 'All done on beta.' }],
  models: ['claude/beta-model'],
}
