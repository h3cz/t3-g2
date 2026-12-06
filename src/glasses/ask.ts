/**
 * Ask about a picture, or read its text, from the glasses.
 *
 * The question (spoken, or a fixed transcription request) goes to a new agent thread on the machine the
 * picture came from, with the picture referenced: a file on that machine by its path, anything else
 * attached. The agent is asked for a short answer that fits the glasses, and may add a small trailer the
 * glasses read: regions of the picture to zoom to (normalized boxes with labels) and a simple SVG redraw.
 *
 * Plain text handling, so all of it is tested without a browser or a server.
 */
import type { ThreadLive } from '../t3/activity'
import type { ServerConfig } from '../t3/serverConfig'
import type { ThreadMessage } from '../t3/types'
import type { MediaSource } from './media'
import { extractSvg, safeSvg } from './svgImage'
import type { Rect } from './zoom'

export type AskMode = 'ask' | 'read' | 'council'

/** How long the glasses wait for an answer before giving up on it (the thread keeps going on the machine). */
export const ASK_TIMEOUT_MS = 60_000
/** After this long the waiting screen says the agent is taking a while. */
export const ASK_SLOW_MS = 10_000
/** Regions kept from one answer; the answer view's menu has room for these plus its own items. */
export const MAX_REGIONS = 6
/** A region label on the glasses menu ("Zoom to: " + label stays within 32 bytes). */
export const MAX_LABEL = 20
/** The fenced block the agent puts its regions in. */
export const TRAILER_TAG = 'glasses-json'

/** A part of the picture an answer points at, as fractions of its width and height from the top left. */
export interface AskRegion { label: string; x: number; y: number; w: number; h: number }

export interface ParsedAnswer {
  /** The answer as the glasses show it, without the trailer or the SVG. */
  text: string
  regions: AskRegion[]
  /** A redraw the safe SVG path accepts, or null. */
  svg: string | null
}

/**
 * Whether the prompt can name the picture by its file path. Only a plain absolute path qualifies: a relative
 * one was written for the workspace of the thread it came from, and the new thread may start in another
 * (a worktree), and a path is model output, so one that could break out of its backticks is not trusted.
 * Anything else goes along as an attachment, fetched through the thread the picture is from.
 */
export function namedByPath(source: MediaSource): source is Extract<MediaSource, { type: 'path' }> {
  if (source.type !== 'path') return false
  const path = source.path
  return path.length <= MAX_PATH && /^(\/|[A-Za-z]:[\\/])/.test(path) && !/[`\u0000-\u001f\u007f]/.test(path)
}

const MAX_PATH = 512

/** How the prompt names the picture: a file on the machine by its path, or the attachment that goes with it. */
export function imageReference(source: MediaSource, name: string): string {
  if (namedByPath(source)) return `The picture is the file \`${source.path}\` on this machine. Open it and look at it.`
  return `The picture${name ? ` (${name})` : ''} is attached to this message.`
}

const FORMAT = [
  'Answer for a 576x288 monochrome display: plain text, at most 8 short lines, the answer first, no tables or code blocks.',
  `If parts of the picture matter, end with one fenced block tagged ${TRAILER_TAG}, like this:`,
  '```' + TRAILER_TAG,
  '{"regions":[{"label":"short name","box":[0.1,0.2,0.3,0.25]}]}',
  '```',
  `Each box is [x, y, width, height] as fractions (0 to 1) of the picture's width and height from its top left. At most ${MAX_REGIONS} regions, labels under ${MAX_LABEL} characters.`,
  'Only if a simple drawing would explain it better, add one ```svg block: a single <svg viewBox="0 0 576 288"> using only g, line, polyline, polygon, rect, circle, ellipse, path and text, with light strokes on black. No images, links, styles, scripts or entities.',
].join('\n')

/** The message sent with the question. `spoken` is the voice instructions (the WAV holds the question). */
export function askPrompt(mode: AskMode, reference: string, spoken?: string): string {
  if (mode === 'read') {
    return [
      'Read the text in a picture I am looking at on my glasses.',
      reference,
      'Transcribe the readable text in reading order, as plain lines, without commentary. Mark unreadable parts with […].',
      `If the text sits in separate blocks, end with one fenced block tagged ${TRAILER_TAG} listing them as regions, like this:`,
      '```' + TRAILER_TAG,
      '{"regions":[{"label":"heading","box":[0.05,0.02,0.9,0.12]}]}',
      '```',
      `Each box is [x, y, width, height] as fractions (0 to 1) of the picture from its top left. At most ${MAX_REGIONS} regions, labels under ${MAX_LABEL} characters.`,
    ].join('\n')
  }
  return [
    ...(spoken ? [spoken, ''] : []),
    'My spoken question (the attached WAV) is about a picture I am looking at on my glasses.',
    reference,
    '',
    FORMAT,
  ].join('\n')
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

/** One region from the trailer, or null when it is not a usable box. */
function regionOf(raw: unknown, index: number): AskRegion | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const box = Array.isArray(o.box) ? o.box : [o.x, o.y, o.w ?? o.width, o.h ?? o.height]
  if (box.length !== 4 || !box.every(v => typeof v === 'number' && Number.isFinite(v))) return null
  const [bx, by, bw, bh] = box as number[]
  const x = clamp01(bx)
  const y = clamp01(by)
  // What is left of the box once its start is pulled inside the picture, never past the far edge.
  const fit = (start: number, length: number) => (start + length > 1 + 1e-9 ? 1 - start : length)
  const w = fit(x, bw - (x - bx))
  const h = fit(y, bh - (y - by))
  if (w < 0.01 || h < 0.01) return null
  const name = typeof o.label === 'string' ? o.label.replace(/\s+/g, ' ').trim() : ''
  const label = ([...name].length > MAX_LABEL ? `${[...name].slice(0, MAX_LABEL - 1).join('').trimEnd()}…` : name) || `Region ${index + 1}`
  return { label, x, y, w, h }
}

const BLOCK = /```[ \t]*([\w-]*)[ \t]*\n([\s\S]*?)```/g

/**
 * Splits an agent's answer into what the glasses show, the regions it points at, and a redraw. A trailer
 * that is not valid JSON, a box outside the picture and an SVG the safe path refuses are dropped.
 */
export function parseAnswer(reply: string): ParsedAnswer {
  let regions: AskRegion[] = []
  let text = reply
  for (const m of reply.matchAll(BLOCK)) {
    const tag = m[1].toLowerCase()
    if (tag !== TRAILER_TAG && tag !== 'json') continue
    let data: unknown
    try { data = JSON.parse(m[2]) } catch { continue }
    const list = data && typeof data === 'object' ? (data as { regions?: unknown }).regions : undefined
    if (!Array.isArray(list)) continue
    regions = list.map(regionOf).filter((r): r is AskRegion => r !== null).slice(0, MAX_REGIONS)
    text = text.replace(m[0], '')
    break
  }
  const split = extractSvg(text)
  const svg = split.svg && safeSvg(split.svg) ? split.svg : null
  return { text: split.text.replace(/\n{3,}/g, '\n\n').trim(), regions, svg }
}

export type AnswerState =
  | { state: 'waiting' }
  /** The agent stopped to ask for an approval or an answer: the glasses cannot give it. */
  | { state: 'blocked' }
  | { state: 'done'; text: string }

/**
 * Whether the thread has answered: its newest assistant reply after the question, finished (not
 * streaming), with no step still running, no open request, and the thread no longer busy when that is
 * known (`busy` null: the thread is not in the feed yet).
 */
export function answerOf(live: ThreadLive, busy: boolean | null): AnswerState {
  if (live.requests.length) return { state: 'blocked' }
  if (busy) return { state: 'waiting' }
  if (live.steps.some(s => s.status === 'running')) return { state: 'waiting' }
  const lastUser = live.messages.findLastIndex(m => m.role === 'user')
  const reply = live.messages.slice(lastUser + 1).findLast((m: ThreadMessage) => m.role === 'assistant' && m.text.trim())
  if (!reply || reply.streaming) return { state: 'waiting' }
  return { state: 'done', text: reply.text }
}

/** A model to ask, and what the glasses call its answer. */
export interface AskModel { instanceId: string; model: string; label: string }

const isClaude = (s: string) => /claude/i.test(s)
const isCodex = (s: string) => /codex/i.test(s)

/**
 * The two models a council asks: one Claude and one Codex, each the server default when that is the
 * provider's, else its first model. Null unless the machine offers both.
 */
export function pickCouncil(config: ServerConfig | null): [AskModel, AskModel] | null {
  if (!config) return null
  const pick = (test: (s: string) => boolean, label: string): AskModel | null => {
    const offered = config.models.filter(m => test(`${m.instanceId} ${m.provider}`))
    if (!offered.length) return null
    const preferred = offered.find(m => m.instanceId === config.defaultModel?.instanceId && m.slug === config.defaultModel?.model) ?? offered[0]
    return { instanceId: preferred.instanceId, model: preferred.slug, label }
  }
  const a = pick(isClaude, 'A · Claude')
  const b = pick(s => isCodex(s) && !isClaude(s), 'B · Codex')
  return a && b && a.instanceId !== b.instanceId ? [a, b] : null
}

/** A region as a rectangle in the pixels of a picture `size` big (at least a few pixels each way). */
export function regionRect(region: AskRegion, size: { w: number; h: number }): Rect {
  const w = Math.max(4, Math.min(size.w, region.w * size.w))
  const h = Math.max(4, Math.min(size.h, region.h * size.h))
  return { x: Math.min(size.w - w, region.x * size.w), y: Math.min(size.h - h, region.y * size.h), w, h }
}

/** Base64 of a short text (an SVG redraw), for a data source the media view can load. */
export function textBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
