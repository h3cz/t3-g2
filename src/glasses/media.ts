import type { ChatAttachment, ThreadMessage } from '../t3/types'
import { hashText } from './svgImage'

/**
 * Pictures and HTML an agent put in a reply. T3 gives them three ways:
 *
 * - `attachments` on the message (an id; the bytes are fetched through a signed asset URL the paired
 *   server mints with `assets.createUrl`),
 * - a markdown image, `![alt](path)`, whose path is a file on the server's machine (fetched the same
 *   way, as a `media-file` or `workspace-file` asset),
 * - a markdown image whose target is a `data:image/...;base64,` URI, decoded on the phone.
 *
 * A markdown image pointing at any other host is never fetched: the app only talks to the paired server.
 */
export type MediaSource =
  | { type: 'attachment'; id: string; mimeType: string; name: string; sizeBytes?: number }
  | { type: 'path'; path: string }
  | { type: 'data'; mimeType: string; base64: string }
  | { type: 'external' }

export interface Media {
  /**
   * Stable across re-renders and different whenever the file could be: it names the message and the
   * attachment id, path or a hash of the data. The viewer adds the pairing and thread before caching.
   */
  key: string
  kind: 'image' | 'html' | 'external'
  name: string
  source: MediaSource
}

export const MEDIA_MARK = '▣'

/** A file on the server's machine: a workspace-relative path, a POSIX path or a drive path. Never a URL. */
export function isServerPath(path: string): boolean {
  if (!path || /[\0\r\n]/.test(path)) return false
  if (/^[a-z]:[\\/]/i.test(path)) return true // C:\ or C:/
  if (path.startsWith('//') || path.startsWith('\\\\')) return false // protocol-relative URL or UNC share
  return !/^[a-z][a-z0-9+.-]*:/i.test(path) // file:, http:, and every other scheme
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i
const HTML_EXT = /\.html?$/i

/** `![alt](target "title")`, with the `<...>` form T3 itself writes for paths with spaces. */
const MD_IMAGE = /!\[([^\]\n]*)\]\(\s*(?:<([^>\n]*)>|([^)\s]+))(?:\s+"[^"\n]*")?\s*\)/g

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

function decode(target: string): string {
  try { return decodeURIComponent(target) } catch { return target }
}

function fromAttachment(a: ChatAttachment, messageId: string | number): Media | null {
  const mime = (a.mimeType ?? '').toLowerCase()
  const name = a.name || 'attachment'
  const key = `att:${messageId}:${a.id}:${name}:${a.sizeBytes ?? ''}`
  const source = { type: 'attachment' as const, id: a.id, mimeType: a.mimeType, name, sizeBytes: a.sizeBytes }
  if (a.type === 'image' || mime.startsWith('image/') || IMAGE_EXT.test(name)) return { key, kind: 'image', name, source }
  if (mime === 'text/html' || HTML_EXT.test(name)) return { key, kind: 'html', name, source }
  return null
}

function fromMarkdown(alt: string, rawTarget: string, messageId: string | number, index: number): Media {
  const target = rawTarget.trim()
  const key = `md:${messageId}:${index}`
  const data = /^data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(target)
  if (data) return { key: `${key}:data:${hashText(data[2])}:${data[2].length}`, kind: 'image', name: alt || 'image', source: { type: 'data', mimeType: data[1].toLowerCase(), base64: data[2].replace(/\s+/g, '') } }
  // A URL of any scheme (file: included), a protocol-relative `//host/...` or a network share is not a
  // file T3 serves; it is listed but never signed or fetched.
  const path = decode(target)
  if (!isServerPath(target) || !isServerPath(path)) return { key: `${key}:external`, kind: 'external', name: alt || 'image', source: { type: 'external' } }
  return { key: `${key}:path:${path}`, kind: HTML_EXT.test(path) ? 'html' : 'image', name: alt || baseName(path), source: { type: 'path', path } }
}

/** The pictures and HTML in one message, in reading order: inline images first, then attachments. */
export function mediaOf(message: Pick<ThreadMessage, 'id' | 'role' | 'text' | 'attachments'>): Media[] {
  if (message.role !== 'assistant') return []
  const found: Media[] = []
  let i = 0
  for (const m of (message.text ?? '').matchAll(MD_IMAGE)) found.push(fromMarkdown(m[1], m[2] ?? m[3] ?? '', message.id, i++))
  for (const a of message.attachments ?? []) {
    const media = fromAttachment(a, message.id)
    if (media && !found.some(f => f.key === media.key)) found.push(media)
  }
  return found
}

/** The message text with its markdown images taken out (each gets its own line instead). */
export const stripImages = (text: string) => text.replace(MD_IMAGE, '').replace(/\n{3,}/g, '\n\n')

/** The chat line that stands for a picture or an HTML render. */
export function mediaLine(media: Media): string {
  if (media.kind === 'html') return `${MEDIA_MARK} HTML: ${media.name}`
  if (media.kind === 'external') return `${MEDIA_MARK} image (link, open on phone): ${media.name}`
  return `${MEDIA_MARK} image: ${media.name}`
}

// --- HTML ----------------------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', middot: '·' }

function unescape(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''
    }
    return ENTITIES[code.toLowerCase()] ?? whole
  })
}

const MAX_OUTLINE = 200

/**
 * A text outline of an HTML page: its title, headings, paragraphs, list items and table rows, in order.
 * Read with regular expressions, never parsed into a live document, so nothing in it runs or loads.
 * Empty when the page has no readable text (a canvas app, say): the caller says to open it on the phone.
 */
export function htmlOutline(html: string): string[] {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|svg|canvas|iframe|object|head)\b[\s\S]*?<\/\1\s*>/gi, (block, tag: string) => {
      if (tag.toLowerCase() !== 'head') return ' '
      const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(block)?.[1]
      return title ? `<h1>${title}</h1>` : ' '
    })
  const lines: string[] = []
  const clean = (s: string) => unescape(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
  const blocks = /<(h[1-6]|p|li|tr|caption|figcaption|blockquote|pre|dt|dd|button|label|td|th)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi
  for (const m of body.matchAll(blocks)) {
    const tag = m[1].toLowerCase()
    if ((tag === 'td' || tag === 'th') && /<\/tr/i.test(body)) continue // rows are read whole
    const text = tag === 'tr' ? [...m[2].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/gi)].map(c => clean(c[1])).filter(Boolean).join(' │ ') : clean(m[2])
    if (!text) continue
    const prefix = /^h[12]$/.test(tag) ? '# ' : /^h[3-6]$/.test(tag) ? '## ' : tag === 'li' || tag === 'dd' ? '· ' : ''
    if (lines.at(-1) !== prefix + text) lines.push(prefix + text)
    if (lines.length >= MAX_OUTLINE) break
  }
  // No block structure at all: fall back to the visible text.
  if (!lines.length) {
    const text = clean(body)
    if (text) lines.push(text)
  }
  return lines
}
