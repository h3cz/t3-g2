import type { Gray, Rgba } from './raster'

/**
 * Synthetic pictures for the render tests: one of each kind the media view tells apart, drawn in code so
 * the tests need no image files and no browser decoder.
 */

/** An RGBA picture from a function of each pixel. */
export function rgbaOf(w: number, h: number, pixel: (x: number, y: number) => [number, number, number, number]): Rgba {
  const data = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) data.set(pixel(x, y), (y * w + x) * 4)
  }
  return { w, h, data }
}

/** A grey picture as opaque RGBA. */
export function rgbaFromGray(img: Gray): Rgba {
  return rgbaOf(img.w, img.h, (x, y) => {
    const v = img.data[y * img.w + x]
    return [v, v, v, 255]
  })
}

const inRect = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x < x1 && y >= y0 && y < y1
/** On the outline (2 px thick) of a rectangle. */
const onOutline = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) =>
  inRect(x, y, x0, y0, x1, y1) && !inRect(x, y, x0 + 2, y0 + 2, x1 - 2, y1 - 2)

/** A flowchart on white: two boxes and the connector between them, in 2 px black strokes. */
export function diagramOnWhite(w = 900, h = 600): Rgba {
  return rgbaOf(w, h, (x, y) => {
    const ink = onOutline(x, y, 100, 100, 350, 250) || onOutline(x, y, 550, 350, 800, 500)
      || inRect(x, y, 350, 174, 676, 176) || inRect(x, y, 674, 174, 676, 350)
    return ink ? [0, 0, 0, 255] : [255, 255, 255, 255]
  })
}

/** Where `transparentLines` draws its lines: every this many pixels, across and down. */
export const LINE_EVERY = 60

/** Black lines one pixel wide on a fully transparent sheet: the kind of PNG that vanishes over black. */
export function transparentLines(w = 1200, h = 600): Rgba {
  return rgbaOf(w, h, (x, y) => (x % LINE_EVERY === 30 || y % LINE_EVERY === 30 ? [0, 0, 0, 255] : [0, 0, 0, 0]))
}

/** A smooth, photo-like picture: a diagonal gradient with soft ripples, every grey in use. */
export function photoGradient(w = 800, h = 500): Rgba {
  return rgbaOf(w, h, (x, y) => {
    const v = Math.max(0, Math.min(255, Math.round(255 * (0.6 * (x / w) + 0.4 * (y / h)) + 18 * Math.sin(x / 23) * Math.cos(y / 31))))
    return [v, Math.round(v * 0.9), Math.round(v * 0.8), 255]
  })
}

/** A light interface: white page, light grey sidebar, dark title bar, and rows of dark "text". */
export function lightScreenshot(w = 1280, h = 800): Rgba {
  return rgbaOf(w, h, (x, y) => {
    if (y < 60) return [40, 44, 52, 255] // title bar
    if (x < 240) return inRect(x, y, 24, 100, 200, 112) || inRect(x, y, 24, 140, 160, 152) ? [90, 90, 90, 255] : [236, 236, 236, 255]
    // Lines of text: words of dark strokes, 14 px rows every 32 px.
    const row = (y - 100) % 32
    const word = (x - 280) % 90
    if (y >= 100 && row < 14 && x >= 280 && x < w - 80 && word < 70 && (x + y) % 3 !== 0) return [30, 30, 30, 255]
    return [255, 255, 255, 255]
  })
}
