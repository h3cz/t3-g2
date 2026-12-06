/**
 * Which picture tiles go to the glasses, and in what order.
 *
 * A picture is up to four image containers, and the glasses take one tile over BLE in about a second. When
 * a zoomed picture pans, the containers stay where they are and only the tiles whose content changed are
 * sent; the one the eye goes to first is sent first, so the view settles where it matters before the rest.
 */

export interface TileRect { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }
/** Which way the view just moved, per axis: -1, 0 or 1. */
export interface Lead { dx: number; dy: number }

/**
 * The tiles whose content key differs from what the glasses last took in that container. `sent` holds the
 * key each container showed ('' or missing when unknown, such as after a refused or interrupted upload).
 */
export function changedTiles(sent: readonly string[], keys: readonly string[]): number[] {
  return keys.flatMap((key, i) => (sent[i] === key ? [] : [i]))
}

/** The centre of the box around all the tiles (the picture's centre on screen). */
export function centreOf(tiles: readonly TileRect[]): Point {
  if (!tiles.length) return { x: 0, y: 0 }
  const left = Math.min(...tiles.map(t => t.x))
  const top = Math.min(...tiles.map(t => t.y))
  const right = Math.max(...tiles.map(t => t.x + t.w))
  const bottom = Math.max(...tiles.map(t => t.y + t.h))
  return { x: (left + right) / 2, y: (top + bottom) / 2 }
}

/**
 * Where the eye goes after the view moved: from the picture's centre a quarter of the way toward the edge
 * the new content came in from (panning right brings it in on the right). With no movement, the centre.
 */
export function focusOf(tiles: readonly TileRect[], lead?: Lead | null): Point {
  const centre = centreOf(tiles)
  if (!lead || !tiles.length) return centre
  const w = Math.max(...tiles.map(t => t.x + t.w)) - Math.min(...tiles.map(t => t.x))
  const h = Math.max(...tiles.map(t => t.y + t.h)) - Math.min(...tiles.map(t => t.y))
  return { x: centre.x + Math.sign(lead.dx) * (w / 4), y: centre.y + Math.sign(lead.dy) * (h / 4) }
}

/**
 * `indices` (into `tiles`) in the order to send them: nearest the focus first, by each tile's centre;
 * tiles as near as each other keep their order. The focus defaults to the picture's centre.
 */
export function sendOrder(tiles: readonly TileRect[], indices: readonly number[], focus: Point = centreOf(tiles)): number[] {
  const distance = (i: number) => {
    const t = tiles[i]
    return Math.hypot(t.x + t.w / 2 - focus.x, t.y + t.h / 2 - focus.y)
  }
  return indices
    .filter(i => i >= 0 && i < tiles.length)
    .map(i => ({ i, d: distance(i) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map(({ i }) => i)
}
