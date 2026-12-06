import type { Net } from '../net'
import type { MediaSource } from '../glasses/media'
import { AuthError, uploadUrl } from './http'
import { rpc } from './rpc'
import type { Session } from './session'

/** Bigger files are not downloaded to the phone for a 576 x 288 grey picture. */
export const MAX_MEDIA_BYTES = 12 * 1024 * 1024

export interface FetchedMedia { bytes: Uint8Array; mimeType: string }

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
    const absolute = source.path.startsWith('/') || /^[a-z]:[\\/]/i.test(source.path)
    return absolute ? { _tag: 'media-file', threadId, path: source.path } : { _tag: 'workspace-file', threadId, path: source.path }
  }
  return null
}

function base64Bytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/** Reads a response body, giving up past `max` bytes so a huge file cannot exhaust the phone. */
async function readCapped(response: Response, max: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'))
  if (declared > max) throw new Error('Too big to show on the glasses.')
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > max) throw new Error('Too big to show on the glasses.')
    return bytes
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) { void reader.cancel(); throw new Error('Too big to show on the glasses.') }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
  return out
}

/**
 * The bytes of a picture or HTML file in a thread. Only ever contacts the paired server: the signed
 * path T3 returns is checked to be a plain path on `session.origin` before it is fetched. Data URIs
 * are decoded locally; external links are refused.
 */
export async function fetchMedia(net: Net, session: Session, threadId: string, source: MediaSource, max = MAX_MEDIA_BYTES): Promise<FetchedMedia> {
  if (source.type === 'data') {
    const bytes = base64Bytes(source.base64)
    if (bytes.length > max) throw new Error('Too big to show on the glasses.')
    return { bytes, mimeType: source.mimeType }
  }
  if (source.type === 'attachment' && source.sizeBytes !== undefined && source.sizeBytes > max) throw new Error('Too big to show on the glasses.')
  const resource = assetResource(threadId, source)
  if (!resource) throw new Error('Open it on your phone.')
  const minted = await rpc<{ relativeUrl?: unknown }>(net, session, 'assets.createUrl', { resource })
  if (typeof minted?.relativeUrl !== 'string' || !minted.relativeUrl.startsWith('/api/assets/')) throw new Error('T3 did not give a link to the file.')
  // Same-origin check shared with uploads: rejects `//host`, `@host`, schemes and backslashes.
  let url: string
  try { url = uploadUrl(session.origin, minted.relativeUrl) } catch { throw new Error('T3 gave a link to another host; not fetched.') }
  const response = await net.fetch(url, { credentials: 'omit', redirect: 'error' })
  if (response.status === 401 || response.status === 403) throw new AuthError()
  if (!response.ok) throw new Error(response.status === 404 ? 'The file is gone or the link expired.' : `T3 server returned ${response.status}.`)
  const bytes = await readCapped(response, max)
  const mimeType = (response.headers.get('content-type') ?? (source.type === 'attachment' ? source.mimeType : '')).split(';')[0].trim().toLowerCase()
  return { bytes, mimeType }
}
