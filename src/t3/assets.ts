import type { Net } from '../net'
import { isServerPath, type MediaSource } from '../glasses/media'
import { AuthError } from './http'
import { rpc, RpcError } from './rpc'
import type { Session } from './session'

/** Bigger files are not downloaded to the phone for a 576 x 288 grey picture. */
export const MAX_MEDIA_BYTES = 12 * 1024 * 1024

export interface FetchedMedia { bytes: Uint8Array; mimeType: string }

/**
 * The fixed messages a download can fail with. They never include the signed URL (it carries the
 * permission) or anything the server or the network stack said, so it cannot reach a notice or a log.
 */
export const MEDIA_ERRORS = {
  tooBig: 'Too big to show on the glasses.',
  openOnPhone: 'Open it on your phone.',
  noLink: 'T3 did not give a usable link to the file.',
  gone: 'The file is gone or the link expired.',
  refused: 'T3 refused the file link. Try again.',
  sign: 'T3 could not make a link to the file.',
  notFound: 'T3 could not find that file, or will not share it.',
  needsFiles: 'This pairing cannot read files. Pair again with filesystem:read.',
  fileType: 'T3 will not preview this kind of file.',
  serverTooOld: 'Update T3 on that computer to show this file.',
  failed: 'Could not download the file.',
} as const

/**
 * The fixed message for a failed `assets.createUrl`, picked by the server's error type only. What the
 * server said (which can name private paths) never reaches the screen.
 */
export function signingError(error: unknown): string {
  if (!(error instanceof RpcError)) return MEDIA_ERRORS.sign
  switch (error.tag) {
    case 'EnvironmentAuthorizationError': return MEDIA_ERRORS.needsFiles
    case 'AssetWorkspaceAssetNotFoundError':
    case 'AssetAttachmentNotFoundError':
    case 'AssetWorkspaceContextNotFoundError':
    case 'AssetWorkspacePathValidationError': return MEDIA_ERRORS.notFound
    case 'AssetPreviewTypeValidationError': return MEDIA_ERRORS.fileType
    // The server could not decode the request: a T3 from before this kind of link.
    case 'Die': return /^Expected\b/.test(error.message) ? MEDIA_ERRORS.serverTooOld : MEDIA_ERRORS.sign
    default: return MEDIA_ERRORS.sign
  }
}

/** A signed asset route is exactly `/api/assets/<token>/<name>`: no query, fragment, dot segments or encoding tricks. */
const ASSET_ROUTE = /^\/api\/assets\/[A-Za-z0-9._~-]+\/[\w.~%!$&'()*+,;=:-]+$/

/** The absolute URL for a signed route on the paired origin, or null if it is anything else. */
export function signedAssetUrl(origin: string, relativeUrl: unknown): string | null {
  if (typeof relativeUrl !== 'string' || !ASSET_ROUTE.test(relativeUrl)) return null
  if (relativeUrl.split('/').some(part => part === '.' || part === '..') || /%(2e|2f|5c|00)/i.test(relativeUrl)) return null
  let base: URL
  let target: URL
  try { base = new URL(origin); target = new URL(relativeUrl, base) } catch { return null }
  // Normalizing must not have moved it: same origin, same path, nothing added.
  if (target.origin !== base.origin || target.pathname !== relativeUrl || target.search || target.hash) return null
  return target.toString()
}

/**
 * The resource `assets.createUrl` signs for a piece of media. T3 answers with a path under
 * `/api/assets/<signed token>/<name>` on the same server; the token carries the permission, so the
 * download itself needs no bearer header.
 */
export function assetResource(threadId: string, source: MediaSource): Record<string, unknown> | null {
  if (source.type === 'attachment') {
    return { _tag: 'attachment', attachmentId: source.id, fileName: source.name, mimeType: source.mimeType, disposition: 'inline' }
  }
  if (source.type === 'path') {
    if (!isServerPath(source.path)) return null
    const absolute = source.path.startsWith('/') || /^[a-z]:[\\/]/i.test(source.path)
    return absolute ? { _tag: 'media-file', threadId, path: source.path } : { _tag: 'workspace-file', threadId, path: source.path }
  }
  return null
}

function base64Bytes(base64: string, max: number): Uint8Array {
  // Checked on the encoded text, before atob allocates the decoded copy.
  if (Math.floor((base64.length * 3) / 4) > max + 2) throw new Error(MEDIA_ERRORS.tooBig)
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/** Stops a body that will not be read, so the connection does not keep downloading it. */
function discard(response: Response) {
  void response.body?.cancel().catch(() => {})
}

/** Reads a response body, giving up past `max` bytes so a huge file cannot exhaust the phone. */
async function readCapped(response: Response, max: number, signal?: AbortSignal): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'))
  if (declared > max) { discard(response); throw new Error(MEDIA_ERRORS.tooBig) }
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > max) throw new Error(MEDIA_ERRORS.tooBig)
    return bytes
  }
  const reader = response.body.getReader()
  // Aborting stops the stream too, not just the request: a body that stalls mid-way is cancelled.
  const stop = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', stop, { once: true })
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      if (signal?.aborted) throw new Error(MEDIA_ERRORS.failed)
      const { done, value } = await reader.read()
      if (signal?.aborted) throw new Error(MEDIA_ERRORS.failed)
      if (done) break
      total += value.length
      if (total > max) { stop(); throw new Error(MEDIA_ERRORS.tooBig) }
      chunks.push(value)
    }
  } finally {
    signal?.removeEventListener('abort', stop)
  }
  const out = new Uint8Array(total)
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
  return out
}

/**
 * The bytes of a picture or HTML file in a thread. Only ever contacts the paired server: the signed
 * route T3 returns must be exactly `/api/assets/<token>/<name>` on `session.origin` before it is fetched.
 * Data URIs are decoded locally; external links, `file:` URLs and network paths are refused before
 * anything is signed. `signal` aborts the download and its body stream.
 */
export async function fetchMedia(net: Net, session: Session, threadId: string, source: MediaSource, max = MAX_MEDIA_BYTES, signal?: AbortSignal): Promise<FetchedMedia> {
  if (source.type === 'data') {
    const bytes = base64Bytes(source.base64, max)
    if (bytes.length > max) throw new Error(MEDIA_ERRORS.tooBig)
    return { bytes, mimeType: source.mimeType }
  }
  if (source.type === 'attachment' && source.sizeBytes !== undefined && source.sizeBytes > max) throw new Error(MEDIA_ERRORS.tooBig)
  const resource = assetResource(threadId, source)
  if (!resource) throw new Error(MEDIA_ERRORS.openOnPhone)
  let minted: { relativeUrl?: unknown } | undefined
  try {
    minted = await rpc<{ relativeUrl?: unknown }>(net, session, 'assets.createUrl', { resource })
  } catch (error) {
    // The session itself was refused: kept typed so the pairing is handled. Anything else the server
    // said is replaced by a fixed message.
    if (error instanceof AuthError) throw error
    throw new Error(signingError(error))
  }
  signal?.throwIfAborted()
  const url = signedAssetUrl(session.origin, minted?.relativeUrl)
  if (!url) throw new Error(MEDIA_ERRORS.noLink)
  let response: Response
  try {
    response = await net.fetch(url, { credentials: 'omit', redirect: 'error', ...(signal ? { signal } : {}) })
  } catch {
    // A network error's message can carry the URL; say nothing specific.
    throw new Error(MEDIA_ERRORS.failed)
  }
  // The signed route carries its own permission, not the session's: a refusal there is a problem with
  // this file's link, never a reason to drop the pairing.
  if (!response.ok) {
    discard(response)
    throw new Error(response.status === 404 ? MEDIA_ERRORS.gone : response.status === 401 || response.status === 403 ? MEDIA_ERRORS.refused : MEDIA_ERRORS.failed)
  }
  let bytes: Uint8Array
  try { bytes = await readCapped(response, max, signal) } catch (error) {
    throw new Error(error instanceof Error && error.message === MEDIA_ERRORS.tooBig ? MEDIA_ERRORS.tooBig : MEDIA_ERRORS.failed)
  }
  const mimeType = (response.headers.get('content-type') ?? (source.type === 'attachment' ? source.mimeType : '')).split(';')[0].trim().toLowerCase()
  return { bytes, mimeType }
}
