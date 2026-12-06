import { describe, expect, it } from 'vitest'
import type { Gray } from './raster'
import {
  drawRect, markView, MAX_ZOOM_SCALE, nextMode, panBy, pieces, pixelRect, regionWindow, roomAround, segmentRegions, viewport,
  ZOOM_MAX_PIXELS, ZOOM_MAX_SIDE, ZOOM_SCREEN, zoomBy, zoomCap, zoomSteps, type Rect, type View,
} from './zoom'

const flat = (w: number, h: number, v: number): Gray => ({ w, h, data: new Uint8Array(w * h).fill(v) })
const fill = (img: Gray, r: Rect, v: number) => {
  for (let y = r.y; y < r.y + r.h; y++) img.data.fill(v, y * img.w + r.x, y * img.w + r.x + r.w)
}
const contains = (outer: Rect, inner: Rect) =>
  outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h

describe('the zoom copy', () => {
  it('is the picture itself up to 2400 px on its long side and 4 MP; never enlarged', () => {
    expect(zoomCap({ w: 1200, h: 800 })).toEqual({ w: 1200, h: 800 })
    expect(zoomCap({ w: 4800, h: 1000 })).toEqual({ w: ZOOM_MAX_SIDE, h: 500 })
    const photo = zoomCap({ w: 4000, h: 3000 })
    expect(photo.w * photo.h).toBeLessThanOrEqual(ZOOM_MAX_PIXELS)
    expect(Math.max(photo.w, photo.h)).toBeLessThanOrEqual(ZOOM_MAX_SIDE)
    expect(photo.w / photo.h).toBeCloseTo(4 / 3, 2)
  })
})

describe('zoom levels', () => {
  it('a big picture offers Fit, 2x and Native, smallest first', () => {
    const steps = zoomSteps({ w: 2400, h: 1200 })
    expect(steps.map(s => s.level)).toEqual(['fit', '2x', 'native'])
    expect(steps[0].scale).toBeCloseTo(0.24)
    expect(steps[1].scale).toBeCloseTo(0.48)
    expect(steps[2].scale).toBe(1)
  })
  it('a picture smaller than the screen has no Native step (it would be smaller than Fit); a tiny one only Fit', () => {
    expect(zoomSteps({ w: 400, h: 200 }).map(s => s.level)).toEqual(['fit', '2x'])
    expect(zoomSteps({ w: 20, h: 10 }).map(s => s.level)).toEqual(['fit'])
  })
  it('leaves out a level too close to the one below (2x of a picture just over the screen is about Native)', () => {
    const steps = zoomSteps({ w: 1100, h: 550 })
    expect(steps.map(s => s.level)).toEqual(['fit', 'native'])
    for (const s of zoomSteps({ w: 50, h: 50 })) expect(s.scale).toBeLessThanOrEqual(Math.max(MAX_ZOOM_SCALE, 288 / 50))
  })
})

describe('the viewport', () => {
  const src = { w: 2400, h: 1200 }
  const steps = zoomSteps(src)
  const centre: View = { step: 0, cx: 1200, cy: 600 }

  it('shows the screen\'s worth of the picture at that scale, kept inside the picture', () => {
    expect(viewport(src, 0.5, 1200, 600)).toEqual({ x: 624, y: 312, w: 1152, h: 576 })
    expect(viewport(src, 1, 0, 0)).toEqual({ x: 0, y: 0, w: 576, h: 288 })
    expect(viewport(src, 1, 99_999, 99_999)).toEqual({ x: 2400 - 576, y: 1200 - 288, w: 576, h: 288 })
    // At Fit, the whole picture.
    expect(viewport(src, steps[0].scale, 0, 0)).toEqual({ x: 0, y: 0, w: 2400, h: 1200 })
  })

  it('zooms one level at a time about the same centre, stopping at Fit and Native', () => {
    const in1 = zoomBy(src, steps, centre, 1)
    expect(in1).toEqual({ step: 1, cx: 1200, cy: 600 })
    const in2 = zoomBy(src, steps, in1, 1)
    expect(in2.step).toBe(2)
    expect(zoomBy(src, steps, in2, 1)).toEqual(in2)
    expect(zoomBy(src, steps, in1, -1).step).toBe(0)
    expect(zoomBy(src, steps, centre, -1)).toEqual(centre)
  })

  it('a zoom near an edge moves the centre so the view stays on the picture', () => {
    const corner = zoomBy(src, steps, { step: 0, cx: 0, cy: 0 }, 2)
    expect(corner).toEqual({ step: 2, cx: 288, cy: 144 })
  })

  it('pans half a screen at a time, so each view overlaps the last by half, and stops at the edge', () => {
    let view = zoomBy(src, steps, { step: 0, cx: 0, cy: 600 }, 2) // Native, at the left edge
    const xs = [viewport(src, 1, view.cx, view.cy).x]
    for (let i = 0; i < 20; i++) {
      view = panBy(src, steps, view, 'x', 1)
      xs.push(viewport(src, 1, view.cx, view.cy).x)
    }
    expect(xs.slice(0, 4)).toEqual([0, 288, 576, 864])
    expect(Math.max(...xs)).toBe(2400 - 576)
    expect(xs[xs.length - 1]).toBe(2400 - 576)
    // Back up by one step from the right edge.
    const back = panBy(src, steps, view, 'x', -1)
    expect(viewport(src, 1, back.cx, back.cy).x).toBe(2400 - 576 - 288)
    // Down moves by half the view's height.
    const down = panBy(src, steps, { step: 2, cx: 288, cy: 144 }, 'y', 1)
    expect(down.cy).toBe(144 + 144)
  })

  it('knows which ways it can still pan', () => {
    expect(roomAround(src, { x: 0, y: 0, w: 576, h: 288 })).toEqual({ left: false, right: true, up: false, down: true })
    expect(roomAround(src, { x: 1824, y: 912, w: 576, h: 288 })).toEqual({ left: true, right: false, up: true, down: false })
    expect(roomAround(src, { x: 0, y: 0, w: 2400, h: 1200 })).toEqual({ left: false, right: false, up: false, down: false })
  })

  it('snaps to whole pixels inside the picture', () => {
    expect(pixelRect({ x: 10.7, y: 3.2, w: 100.4, h: 50.6 }, src)).toEqual({ x: 10, y: 3, w: 100, h: 51 })
    expect(pixelRect({ x: 2390, y: 1190, w: 100, h: 100 }, src)).toEqual({ x: 2390, y: 1190, w: 10, h: 10 })
  })

  it('modes cycle Zoom, Pan across, Pan down', () => {
    expect([nextMode('zoom'), nextMode('panX'), nextMode('panY')]).toEqual(['panX', 'panY', 'zoom'])
  })
})

describe('drawing a part of the picture', () => {
  it('fills the whole screen when the part is the screen\'s shape, and centres a narrower one', () => {
    const src = flat(2400, 1200, 200)
    const full = drawRect(src, { x: 600, y: 300, w: 1200, h: 600 }, 0.48, { kind: 'photo', inverted: false })
    expect({ w: full.img.w, h: full.img.h, x: full.x, y: full.y }).toEqual({ w: 576, h: 288, x: 0, y: 0 })
    const tall = drawRect(flat(100, 400, 50), { x: 0, y: 0, w: 100, h: 400 }, 0.72, { kind: 'diagram', inverted: true })
    expect({ w: tall.img.w, h: tall.img.h, x: tall.x, y: tall.y }).toEqual({ w: 72, h: 288, x: 252, y: 0 })
  })

  it('enlarging repeats pixels, so a one-pixel line stays one hard line twice as wide', () => {
    const src = flat(288, 144, 0)
    fill(src, { x: 100, y: 0, w: 1, h: 144 }, 255)
    const out = drawRect(src, { x: 0, y: 0, w: 288, h: 144 }, 2, { kind: 'diagram', inverted: false })
    expect(out.img.w).toBe(576)
    const row = Array.from(out.img.data.subarray(10 * 576 + 198, 10 * 576 + 204))
    expect(row).toEqual([0, 0, 255, 255, 0, 0])
  })
})

describe('marks for what a swipe does', () => {
  const base = flat(576, 288, 120)
  const changed = (a: Gray, b: Gray) => {
    const at: Array<[number, number]> = []
    for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) at.push([i % a.w, Math.floor(i / a.w)])
    return at
  }
  const tilesTouched = (points: Array<[number, number]>) => new Set(points.map(([x, y]) => `${x < 288 ? 'L' : 'R'}${y < 144 ? 'T' : 'B'}`))

  it('Zoom: a + in the top-left corner with a tick per level, in one tile', () => {
    const one = markView(base, 'zoom', 1, { left: true, right: true, up: true, down: true })
    const two = markView(base, 'zoom', 2, { left: true, right: true, up: true, down: true })
    expect(tilesTouched(changed(base, one))).toEqual(new Set(['LT']))
    expect(changed(base, two).length).toBeGreaterThan(changed(base, one).length)
    expect(base.data[0]).toBe(120) // the input is not touched
  })

  it('Pan across: arrows at the left and right edges, bright only where there is more picture', () => {
    const marked = markView(base, 'panX', 1, { left: false, right: true, up: false, down: false })
    expect(tilesTouched(changed(base, marked))).toEqual(new Set(['LT', 'RT']))
    const y = 72
    expect(marked.data[y * 576 + 575 - 3]).toBe(255) // right: more to see
    expect(marked.data[y * 576 + 3]).toBe(85) // left: at the edge, dim
  })

  it('Pan down: arrows at the top and bottom edges, in the left column', () => {
    const marked = markView(base, 'panY', 1, { left: false, right: false, up: true, down: true })
    expect(tilesTouched(changed(base, marked))).toEqual(new Set(['LT', 'LB']))
    expect(marked.data[3 * 576 + 144]).toBe(255)
    expect(marked.data[(287 - 3) * 576 + 144]).toBe(255)
  })
})

describe('readable regions', () => {
  it('cuts a span into evenly spread windows that overlap by at least the share asked', () => {
    expect(pieces(0, 300, 400, 0.15)).toEqual([[0, 300]])
    const cut = pieces(0, 1000, 400, 0.15)
    expect(cut).toEqual([[0, 400], [300, 400], [600, 400]])
    for (let i = 1; i < cut.length; i++) expect(cut[i - 1][0] + 400 - cut[i][0]).toBeGreaterThanOrEqual(400 * 0.15)
    expect(cut[cut.length - 1][0] + 400).toBe(1000)
  })

  it('finds the blocks of a page between its white space, in reading order', () => {
    const page = flat(1200, 1800, 255)
    const blocks = [{ x: 100, y: 100, w: 1000, h: 200 }, { x: 150, y: 700, w: 600, h: 150 }, { x: 100, y: 1400, w: 900, h: 250 }]
    for (const b of blocks) fill(page, b, 0)
    const window = { w: 1200, h: 400 }
    const regions = segmentRegions(page, window)
    expect(regions).toHaveLength(3)
    regions.forEach((r, i) => {
      expect(contains(r, blocks[i])).toBe(true)
      expect(r.h).toBeLessThanOrEqual(window.h)
    })
    expect(regions[0].y).toBeLessThan(regions[1].y)
    expect(regions[1].y).toBeLessThan(regions[2].y)
  })

  it('packs lines close together into one region while they fit a window', () => {
    const page = flat(1200, 600, 255)
    const lines = [0, 1, 2, 3].map(i => ({ x: 50, y: 50 + i * 40, w: 1000, h: 20 }))
    for (const l of lines) fill(page, l, 0)
    const regions = segmentRegions(page, { w: 1200, h: 400 })
    expect(regions).toHaveLength(1)
    for (const l of lines) expect(contains(regions[0], l)).toBe(true)
  })

  it('a block bigger than a window becomes overlapping windows covering all of it', () => {
    const page = flat(1200, 1000, 255)
    const block = { x: 800, y: 0, w: 400, h: 1000 }
    fill(page, block, 0) // one band: every row has ink
    const regions = segmentRegions(page, { w: 600, h: 300 })
    expect(regions.length).toBeGreaterThan(1)
    for (const r of regions) {
      expect(r.w).toBeLessThanOrEqual(600)
      expect(r.h).toBeLessThanOrEqual(300)
      expect(contains({ x: 0, y: 0, w: 1200, h: 1000 }, r)).toBe(true)
    }
    // Every ink pixel is in some region.
    for (const [x, y] of [[800, 0], [1199, 999], [1000, 500]]) expect(regions.some(r => contains(r, { x, y, w: 1, h: 1 }))).toBe(true)
  })

  it('a blank picture is one region; a short line is grown to at least half a window', () => {
    expect(segmentRegions(flat(400, 200, 255), { w: 400, h: 200 })).toEqual([{ x: 0, y: 0, w: 400, h: 200 }])
    const page = flat(2400, 1200, 255)
    fill(page, { x: 1000, y: 600, w: 40, h: 10 }, 0)
    const [region] = segmentRegions(page, { w: 1200, h: 600 })
    expect(region.w).toBeGreaterThanOrEqual(600)
    expect(region.h).toBeGreaterThanOrEqual(300)
    expect(contains(region, { x: 1000, y: 600, w: 40, h: 10 })).toBe(true)
  })

  it('a region covers what the screen shows at 2x (or the whole of a picture with no zoom)', () => {
    expect(regionWindow({ w: 2400, h: 1200 })).toEqual({ w: 1200, h: 600 })
    expect(regionWindow({ w: 20, h: 10 })).toEqual({ w: 20, h: 10 })
    expect(ZOOM_SCREEN).toEqual({ w: 576, h: 288 })
  })
})
