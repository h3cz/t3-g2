import type { AskMode } from './ask'
import type { ImageKind, RenderChoice, RenderInfo } from './raster'

/**
 * The glasses menu (tap, then hold) while a picture is full screen. Ids MENU_MEDIA .. MENU_MEDIA + 9
 * belong to it, one per item, so it never collides with the other screens' items and stays within the
 * firmware's 10 items. An item is an action: redraw the picture another way, or step through its
 * readable regions, or ask an agent about it (by voice, to read its text, or to two agents at once), or
 * have one generate a new picture.
 */
export const MENU_MEDIA = 60
export const MEDIA_MENU_MAX = 10

export type MediaAction = { type: 'render'; choice: RenderChoice } | { type: 'regions' } | { type: 'ask'; mode: AskMode } | { type: 'generate' }

/**
 * What the menu needs to know about the view besides how the picture is drawn: whether regions are being
 * stepped through, whether the machine offers both a Claude and a Codex model (for the council), and
 * whether Generate picture fits (it gives way to the view's own Show answer, to stay within 10 items).
 */
export interface MediaMenuState { regions: boolean; council?: boolean; generate?: boolean }

interface MediaMenuItem {
  /** The label (at most 32 bytes on the glasses), given how the picture is drawn and viewed now. */
  label(info: RenderInfo, state: MediaMenuState): string
  /** What picking it does, given the current choice; null when there is nothing to do. */
  pick(choice: RenderChoice): MediaAction | null
  /** Left out of the menu when false (its id stays reserved). */
  offered?(state: MediaMenuState): boolean
}

const KIND_NAMES: Record<ImageKind, string> = { diagram: 'Diagram', screenshot: 'Screenshot', photo: 'Photo' }
/** Marks the item in effect. */
const mark = (on: boolean, label: string) => (on ? `● ${label}` : label)
const render = (choice: RenderChoice): MediaAction => ({ type: 'render', choice })
const kindItem = (kind: ImageKind): MediaMenuItem => ({
  label: info => mark(info.choice.kind === kind, KIND_NAMES[kind]),
  pick: choice => render({ ...choice, kind }),
})

const ITEMS: MediaMenuItem[] = [
  { label: info => mark(info.choice.kind === 'auto', `Auto (${info.detected})`), pick: choice => render({ ...choice, kind: 'auto' }) },
  kindItem('diagram'),
  kindItem('screenshot'),
  kindItem('photo'),
  { label: info => `Invert: ${info.inverted ? 'on' : 'off'}`, pick: choice => render({ ...choice, invert: !choice.invert }) },
  // Steps through the picture's blocks with swipes; picked again, back to the whole picture.
  { label: (_info, state) => mark(state.regions, 'Regions'), pick: () => ({ type: 'regions' }) },
  // An agent on the picture's machine answers: a spoken question, a transcription, or two agents side by side.
  { label: () => 'Ask about it', pick: () => ({ type: 'ask', mode: 'ask' }) },
  { label: () => 'Read text', pick: () => ({ type: 'ask', mode: 'read' }) },
  { label: () => 'Ask council (A/B)', pick: () => ({ type: 'ask', mode: 'council' }), offered: state => !!state.council },
  // A new picture from a spoken brief, made by an agent; it opens here when it is ready.
  { label: () => 'Generate picture', pick: () => ({ type: 'generate' }), offered: state => !!state.generate },
]
if (ITEMS.length > MEDIA_MENU_MAX) throw new Error('the picture menu has more items than the glasses show')

/** The picture menu as [id, label] pairs, for a picture drawn as `info` says. */
export function mediaMenu(info: RenderInfo, state: MediaMenuState = { regions: false }): Array<[number, string]> {
  return ITEMS.flatMap((item, i): Array<[number, string]> => (item.offered && !item.offered(state) ? [] : [[MENU_MEDIA + i, item.label(info, state)]]))
}

export const isMediaMenuItem = (id: number) => id >= MENU_MEDIA && id < MENU_MEDIA + ITEMS.length

/** What a picked item does; null for an id that is not a picture item. */
export function mediaMenuAction(id: number, choice: RenderChoice): MediaAction | null {
  return isMediaMenuItem(id) ? ITEMS[id - MENU_MEDIA].pick(choice) : null
}
