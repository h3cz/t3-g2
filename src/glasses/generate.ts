/**
 * Generate a picture from the glasses: a spoken brief goes to a new agent thread (a Codex model when the
 * machine offers one), which makes the image with its image generation tool, saves it under the project's
 * ./generated/ folder and replies with a markdown link to it. The glasses then open the picture.
 *
 * Plain text and choices, so all of it is tested without a browser or a server.
 */
import type { ThreadLive } from '../t3/activity'
import type { ServerConfig } from '../t3/serverConfig'
import { mediaOf, type Media } from './media'

/** How long the glasses wait for the picture (generating one takes a while); the thread keeps going after. */
export const GENERATE_TIMEOUT_MS = 5 * 60_000
/** After this long the waiting screen says it is taking a while. */
export const GENERATE_SLOW_MS = 45_000
/** Where the agent saves what it makes, relative to the thread's workspace. */
export const GENERATED_DIR = 'generated'

/** Added to the brief when Glasses mode is on: a picture that reads on a 576x288 green monochrome display. */
export const GLASSES_MODE_TEXT = [
  'Glasses mode: the picture is shown on a 576x288 monochrome green display, so design for it.',
  'Pure black background; thick, bright, high-contrast lines and shapes; no fine texture, gradients, shading or small text.',
  'Wide 2:1 composition: if the tool only offers 3:2 (1536x1024), keep the subject inside the middle band so a 2:1 crop loses nothing.',
].join('\n')

/** The safe SVG elements the glasses draw (see svgImage.ts). */
const SVG_FALLBACK = `If you cannot generate or save a raster image, draw it instead as one SVG file saved as ./${GENERATED_DIR}/<name>.svg: a single <svg viewBox="0 0 576 288"> using only g, line, polyline, polygon, rect, circle, ellipse, path and text, with bright strokes on a black background, and no images, links, styles, scripts or entities. Link that file the same way.`

/** The message that goes with the spoken brief (the WAV attached to it). */
export function generatePrompt(glassesMode: boolean, spoken?: string): string {
  return [
    ...(spoken ? [spoken, ''] : []),
    'My spoken brief (the attached WAV) describes an image I want to see on my glasses.',
    'Use your image generation tool (image_generation) to make it.',
    `Save the result as a PNG under ./${GENERATED_DIR}/ in this workspace (create the folder if needed), with a short kebab-case file name, e.g. ./${GENERATED_DIR}/harbor-at-night.png.`,
    `Reply with one markdown image link to the saved file by its workspace-relative path, e.g. ![harbor at night](${GENERATED_DIR}/harbor-at-night.png), and at most one short line besides. No other images or links.`,
    SVG_FALLBACK,
    ...(glassesMode ? ['', GLASSES_MODE_TEXT] : []),
  ].join('\n')
}

const isCodex = (s: string) => /codex/i.test(s) && !/claude/i.test(s)

/**
 * The Codex model to generate with: the server default when it is a Codex one, else the first Codex model.
 * Null when the machine offers none (the saved model is used instead) or its models are unknown.
 */
export function codexModel(config: ServerConfig | null): { instanceId: string; model: string } | null {
  if (!config) return null
  const offered = config.models.filter(m => isCodex(`${m.instanceId} ${m.provider}`))
  if (!offered.length) return null
  const preferred = offered.find(m => m.instanceId === config.defaultModel?.instanceId && m.slug === config.defaultModel?.model) ?? offered[0]
  return { instanceId: preferred.instanceId, model: preferred.slug }
}

/** What the setting needs to know about each paired machine. */
export interface GenerateCandidate { id: string; label: string; canOperate: boolean }

/** The machine Auto prefers when there is a choice: a machine whose label contains "NAS" or "server". */
const PREFERRED = /\b(nas|server)\b/i

/**
 * Which machine a picture is generated on. `setting` is a machine id, or '' for Auto. A machine that is
 * no longer paired falls back to Auto. Auto: the only machine; with several, a machine labelled "NAS" or
 * "server" when it can operate, else `current` (the open thread's machine, or the default one), else the
 * first that can operate.
 */
export function pickGenerateMachine(machines: readonly GenerateCandidate[], setting: string, current: string | null): string | null {
  if (!machines.length) return null
  const chosen = setting ? machines.find(m => m.id === setting) : undefined
  if (chosen) return chosen.id
  if (machines.length === 1) return machines[0].id
  const preferred = machines.find(m => m.canOperate && PREFERRED.test(m.label))
  if (preferred) return preferred.id
  const here = machines.find(m => m.id === current)
  if (here) return here.id
  return (machines.find(m => m.canOperate) ?? machines[0]).id
}

export type GenerateState =
  | { state: 'waiting' }
  /** The agent stopped for an approval or a question: the glasses cannot give it. */
  | { state: 'blocked' }
  /** The finished reply: its pictures (none when it made nothing the glasses can show) and its text. */
  | { state: 'done'; media: Media[]; text: string }

/**
 * Where a generate thread is: the newest assistant reply after the brief, once it is not streaming, no
 * step is running and the thread is not busy. A reply that links a picture counts even while the thread
 * is not in the feed yet (`busy` null); one without needs the thread known idle (`busy` false), since a
 * message before a tool call is not the answer.
 */
export function generatedOf(live: ThreadLive, busy: boolean | null): GenerateState {
  if (live.requests.length) return { state: 'blocked' }
  const lastUser = live.messages.findLastIndex(m => m.role === 'user')
  const reply = live.messages.slice(lastUser + 1).findLast(m => m.role === 'assistant' && m.text.trim())
  if (!reply || reply.streaming || busy || live.steps.some(s => s.status === 'running')) return { state: 'waiting' }
  const media = mediaOf(reply).filter(m => m.kind === 'image')
  if (media.length) return { state: 'done', media, text: reply.text }
  if (busy === null) return { state: 'waiting' }
  return { state: 'done', media: [], text: reply.text }
}
