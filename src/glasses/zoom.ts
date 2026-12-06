/**
 * Zooming into a picture on the glasses, and jumping between its readable regions.
 *
 * The media view keeps a grey copy of the picture (composited, not inverted) at up to ZOOM_MAX_SIDE on
 * its long side, so a zoom or pan is a crop and a redraw: never a second download or decode. A zoomed
 * view uses the whole 576 x 288 screen (four image containers, no header), and draws small marks into
 * the picture itself to say what a swipe does: a "+" with one tick per zoom step, or arrows on the sides
 * it can still pan to.
 *
 * Plain arithmetic on byte arrays, like raster.ts, so all of it is tested without a browser.
 */
import { crop, dominant, drawGray, TILE_MIN, type Gray, type ImageKind, type Size } from './raster'

/** The whole display: a zoomed view drops the header row. */
export const ZOOM_SCREEN: Size = { w: 576, h: 288 }
/** The kept copy is at most this long on its long side... */
export const ZOOM_MAX_SIDE = 2400
/** ...and at most this many pixels (one byte each). */
export const ZOOM_MAX_PIXELS = 4_000_000
/** Never enlarge a picture's pixels more than this. */
export const MAX_ZOOM_SCALE = 4

export interface Rect { x: number; y: number; w: number; h: number }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** The size the zoom copy is kept at: the picture's own, shrunk to the caps (never enlarged). */
export function zoomCap(natural: Size): Size {
  const k = Math.min(1, ZOOM_MAX_SIDE / Math.max(natural.w, natural.h), Math.sqrt(ZOOM_MAX_PIXELS / (natural.w * natural.h)))
  return { w: Math.max(1, Math.round(natural.w * k)), h: Math.max(1, Math.round(natural.h * k)) }
}

// --- zoom levels and the viewport ----------------------------------------------------------------

export type ZoomLevel = 'fit' | '2x' | 'native'
/** One zoom level: screen pixels per pixel of the kept copy. */
export interface ZoomStep { level: ZoomLevel; scale: number }
/** A level is only offered when it is this much bigger than the one before. */
const DISTINCT = 1.15

/**
 * The zoom levels a picture offers, smallest first: Fit (the whole picture on the screen), 2x that, and
 * Native (1:1 with the kept copy). A level not clearly bigger than the one below it is left out, so a
 * small picture may offer only Fit and 2x, and a tiny one only Fit.
 */
export function zoomSteps(src: Size, screen: Size = ZOOM_SCREEN): ZoomStep[] {
  const fit = Math.min(screen.w / src.w, screen.h / src.h)
  const steps: ZoomStep[] = [{ level: 'fit', scale: fit }]
  const more: ZoomStep[] = [{ level: '2x', scale: Math.min(2 * fit, MAX_ZOOM_SCALE) }, { level: 'native', scale: 1 }]
  more.sort((a, b) => a.scale - b.scale)
  for (const step of more) if (step.scale >= steps[steps.length - 1].scale * DISTINCT) steps.push(step)
  return steps
}

/** Where a zoomed view is: its level (an index into zoomSteps) and the picture point at its centre. */
export interface View { step: number; cx: number; cy: number }

/** The part of the picture a view shows, in the kept copy's pixels: never past its edges. */
export function viewport(src: Size, scale: number, cx: number, cy: number, screen: Size = ZOOM_SCREEN): Rect {
  const w = Math.min(src.w, screen.w / scale)
  const h = Math.min(src.h, screen.h / scale)
  return { x: clamp(cx - w / 2, 0, src.w - w), y: clamp(cy - h / 2, 0, src.h - h), w, h }
}

/** The view with its centre moved back to where the viewport actually is, so panning never drifts past an edge. */
function settle(src: Size, steps: ZoomStep[], view: View, screen: Size): View {
  const r = viewport(src, steps[view.step].scale, view.cx, view.cy, screen)
  return { step: view.step, cx: r.x + r.w / 2, cy: r.y + r.h / 2 }
}

/** The view one or more levels in (positive) or out, keeping the same centre. Stops at Fit and the last level. */
export function zoomBy(src: Size, steps: ZoomStep[], view: View, delta: number, screen: Size = ZOOM_SCREEN): View {
  return settle(src, steps, { ...view, step: clamp(view.step + delta, 0, steps.length - 1) }, screen)
}

/** A pan moves this share of the screen, so each view overlaps the last by the rest. */
export const PAN_STEP = 0.5

/** The view moved along one axis by `delta` pan steps (positive: right or down). */
export function panBy(src: Size, steps: ZoomStep[], view: View, axis: 'x' | 'y', delta: number, screen: Size = ZOOM_SCREEN): View {
  const r = viewport(src, steps[view.step].scale, view.cx, view.cy, screen)
  const move = (axis === 'x' ? r.w : r.h) * PAN_STEP * delta
  return settle(src, steps, axis === 'x' ? { ...view, cx: view.cx + move } : { ...view, cy: view.cy + move }, screen)
}

/** Which ways a viewport can still pan. */
export interface Room { left: boolean; right: boolean; up: boolean; down: boolean }
export function roomAround(src: Size, r: Rect): Room {
  return { left: r.x > 0.5, right: r.x + r.w < src.w - 0.5, up: r.y > 0.5, down: r.y + r.h < src.h - 0.5 }
}

export const sameView = (a: View, b: View) => a.step === b.step && Math.abs(a.cx - b.cx) < 0.5 && Math.abs(a.cy - b.cy) < 0.5

// --- what a swipe does while zoomed --------------------------------------------------------------

/** Zoom: a swipe zooms. Pan X / Pan Y: a swipe moves the view across or down. A tap moves to the next. */
export type ViewMode = 'zoom' | 'panX' | 'panY'
export const VIEW_MODES: readonly ViewMode[] = ['zoom', 'panX', 'panY']
export const nextMode = (mode: ViewMode): ViewMode => VIEW_MODES[(VIEW_MODES.indexOf(mode) + 1) % VIEW_MODES.length]

/** The picture's state beyond Fit: zoomed in somewhere, or stepping through its regions. Fit is null. */
export type ZoomState =
  | { kind: 'zoom'; view: View; mode: ViewMode }
  | { kind: 'regions'; regions: Rect[]; index: number }

// --- drawing a part of the picture ---------------------------------------------------------------

/** How the whole picture is drawn (raster's RenderInfo), which every part of it follows. */
export interface Look { kind: ImageKind; inverted: boolean }

/** A finished (display-grey) image and where it sits on the screen. */
export interface Placed { img: Gray; x: number; y: number }

/** A viewport snapped to whole pixels inside the picture. */
export function pixelRect(r: Rect, src: Size): Rect {
  const x = clamp(Math.floor(r.x), 0, src.w - 1)
  const y = clamp(Math.floor(r.y), 0, src.h - 1)
  return { x, y, w: clamp(Math.round(r.w), 1, src.w - x), h: clamp(Math.round(r.h), 1, src.h - y) }
}

/** The scale that fits a rectangle of the picture on the screen (a region), never enlarging past MAX_ZOOM_SCALE. */
export const fitScale = (r: Size, screen: Size = ZOOM_SCREEN) => Math.min(screen.w / r.w, screen.h / r.h, MAX_ZOOM_SCALE)

/** Part `rect` of the kept copy drawn at `scale`, centred on the screen. */
export function drawRect(gray: Gray, rect: Rect, scale: number, look: Look, screen: Size = ZOOM_SCREEN): Placed {
  const r = pixelRect(rect, gray)
  const size = { w: clamp(Math.round(r.w * scale), TILE_MIN, screen.w), h: clamp(Math.round(r.h * scale), TILE_MIN, screen.h) }
  const img = drawGray(crop(gray, r), size, look.kind, look.inverted)
  return { img, x: Math.floor((screen.w - size.w) / 2), y: Math.floor((screen.h - size.h) / 2) }
}

// --- marks drawn into the picture ----------------------------------------------------------------

const ON = 255
/** An arrow for a way the view cannot go any further: still there, so the mode reads, but dim. */
const OFF = 85
const ARROW_LEN = 9
const ARROW_HALF = 7

function set(img: Gray, x: number, y: number, v: number) {
  if (x >= 0 && y >= 0 && x < img.w && y < img.h) img.data[y * img.w + x] = v
}

/** An arrow on a black patch, its tip on the edge it points to; `at` is its position along that edge. */
function arrow(img: Gray, side: 'left' | 'right' | 'up' | 'down', at: number, on: boolean) {
  const put = (along: number, across: number, v: number) => {
    const c = Math.round(at) + across
    if (side === 'left') set(img, along, c, v)
    else if (side === 'right') set(img, img.w - 1 - along, c, v)
    else if (side === 'up') set(img, c, along, v)
    else set(img, c, img.h - 1 - along, v)
  }
  for (let a = 0; a <= ARROW_LEN + 2; a++) for (let c = -ARROW_HALF - 2; c <= ARROW_HALF + 2; c++) put(a, c, 0)
  for (let a = 1; a <= ARROW_LEN + 1; a++) {
    const half = Math.round(((a - 1) * ARROW_HALF) / ARROW_LEN)
    for (let c = -half; c <= half; c++) put(a, c, on ? ON : OFF)
  }
}

/** A "+" in the top-left corner, with one tick for each level past Fit. */
function zoomMark(img: Gray, step: number) {
  const right = 18 + step * 6
  for (let y = 2; y <= 16; y++) for (let x = 2; x <= right; x++) set(img, x, y, 0)
  for (let i = 4; i <= 14; i++) for (let t = 8; t <= 10; t++) { set(img, i, t, ON); set(img, t, i, ON) }
  for (let s = 0; s < step; s++) for (let y = 5; y <= 13; y++) for (let x = 18 + s * 6; x < 21 + s * 6; x++) set(img, x, y, ON)
}

/**
 * The marks that say what a swipe does now, drawn into a copy of the finished view. Arrows sit a quarter
 * of the way along their edge (pan across: the top row's tiles; pan down: the left column's), so changing
 * mode changes as few of the four tiles as it can.
 */
export function markView(img: Gray, mode: ViewMode, step: number, room: Room): Gray {
  const out: Gray = { w: img.w, h: img.h, data: img.data.slice() }
  if (mode === 'panX') {
    arrow(out, 'left', out.h / 4, room.left)
    arrow(out, 'right', out.h / 4, room.right)
  } else if (mode === 'panY') {
    arrow(out, 'up', out.w / 4, room.up)
    arrow(out, 'down', out.w / 4, room.down)
  } else zoomMark(out, step)
  return out
}

// --- readable regions ----------------------------------------------------------------------------

/** A pixel this far from the ground grey counts as ink. */
const INK = 40

/**
 * The part of the picture one region may cover: what the screen shows at the first zoom level past Fit
 * (2x), or the whole picture when it offers no zoom.
 */
export function regionWindow(src: Size, screen: Size = ZOOM_SCREEN): Size {
  const steps = zoomSteps(src, screen)
  const scale = (steps[1] ?? steps[0]).scale
  return { w: Math.min(src.w, screen.w / scale), h: Math.min(src.h, screen.h / scale) }
}

/** Start and length of the pieces a span is cut into: windows of `win`, evenly spread, overlapping by at least `overlap` of one. */
export function pieces(start: number, length: number, win: number, overlap: number): Array<[number, number]> {
  if (length <= win) return [[start, length]]
  const stride = win * (1 - overlap)
  const n = Math.ceil((length - win) / stride) + 1
  return Array.from({ length: n }, (_, i) => [start + Math.round((i * (length - win)) / (n - 1)), Math.round(win)] as [number, number])
}

const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

/**
 * Splits a picture into regions that read well at the 2x zoom, in reading order: a page of text becomes
 * its paragraphs and blocks, a photo a grid of overlapping windows.
 *
 * Whitespace finds the blocks (a projection profile): rows with next to no ink separate bands of content,
 * each band is trimmed to the columns that have ink, and neighbouring bands are packed together while
 * they still fit one window. A block bigger than a window is cut into overlapping windows; a small one is
 * grown to at least half a window, so a single short line is not blown up past twice the 2x zoom.
 */
export function segmentRegions(gray: Gray, window: Size, overlap = 0.15): Rect[] {
  const { w, h, data } = gray
  const ground = dominant(gray)
  const rows = new Uint32Array(h)
  for (let y = 0; y < h; y++) {
    let n = 0
    for (let x = 0, i = y * w; x < w; x++, i++) if (Math.abs(data[i] - ground) > INK) n++
    rows[y] = n
  }
  const rowMin = Math.max(1, Math.floor(w * 0.002))
  // Gaps this small (the dot over an i, a hairline) do not split a band.
  const gapMin = Math.max(2, Math.round(window.h * 0.02))
  const bands: Array<[number, number]> = []
  for (let y = 0; y < h;) {
    if (rows[y] < rowMin) { y++; continue }
    const start = y
    while (y < h && rows[y] >= rowMin) y++
    const last = bands[bands.length - 1]
    if (last && start - last[1] < gapMin) last[1] = y
    else bands.push([start, y])
  }
  const blocks: Rect[] = bands.map(([y0, y1]) => {
    const colMin = Math.max(1, Math.floor((y1 - y0) * 0.01))
    let x0 = -1
    let x1 = -1
    for (let x = 0; x < w; x++) {
      let n = 0
      for (let y = y0; y < y1; y++) if (Math.abs(data[y * w + x] - ground) > INK) n++
      if (n >= colMin) { if (x0 < 0) x0 = x; x1 = x + 1 }
    }
    return x0 < 0 ? { x: 0, y: y0, w, h: y1 - y0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  })
  if (!blocks.length) blocks.push({ x: 0, y: 0, w, h })

  const groups: Rect[] = []
  let current: Rect | null = null
  for (const block of blocks) {
    const joined: Rect | null = current ? union(current, block) : null
    if (joined && joined.w <= window.w && joined.h <= window.h) current = joined
    else {
      if (current) groups.push(current)
      current = block
    }
  }
  if (current) groups.push(current)

  const pad = Math.max(4, Math.round(Math.min(window.w, window.h) * 0.04))
  const regions: Rect[] = []
  for (const g of groups) {
    // Padded, then grown to at least half a window, both kept inside the picture.
    const pw = Math.min(w, Math.max(g.w + 2 * pad, window.w / 2))
    const ph = Math.min(h, Math.max(g.h + 2 * pad, window.h / 2))
    const x = clamp(g.x + g.w / 2 - pw / 2, 0, w - pw)
    const y = clamp(g.y + g.h / 2 - ph / 2, 0, h - ph)
    for (const [ry, rh] of pieces(Math.round(y), Math.round(ph), window.h, overlap)) {
      for (const [rx, rw] of pieces(Math.round(x), Math.round(pw), window.w, overlap)) {
        regions.push(pixelRect({ x: rx, y: ry, w: rw, h: rh }, gray))
      }
    }
  }
  return regions
}
