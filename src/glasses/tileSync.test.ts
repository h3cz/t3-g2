import { describe, expect, it } from 'vitest'
import { centreOf, changedTiles, focusOf, sendOrder, type TileRect } from './tileSync'

/** The zoomed view: four 288 x 144 containers over the whole 576 x 288 screen. */
const QUAD: TileRect[] = [
  { x: 0, y: 0, w: 288, h: 144 }, { x: 288, y: 0, w: 288, h: 144 },
  { x: 0, y: 144, w: 288, h: 144 }, { x: 288, y: 144, w: 288, h: 144 },
]

describe('changedTiles', () => {
  it('lists only the containers whose key differs from what the glasses took', () => {
    expect(changedTiles(['a', 'b', 'c', 'd'], ['a', 'B', 'c', 'D'])).toEqual([1, 3])
    expect(changedTiles(['a', 'b'], ['a', 'b'])).toEqual([])
  })

  it('resends a container whose last upload is unknown (refused or cut short) and containers never sent', () => {
    expect(changedTiles(['a', ''], ['a', 'b'])).toEqual([1])
    expect(changedTiles([], ['a', 'b'])).toEqual([0, 1])
  })
})

describe('send order', () => {
  it('centre first: a strip of three sends the middle tile, then the outer ones in order', () => {
    const strip: TileRect[] = [{ x: 20, y: 40, w: 180, h: 144 }, { x: 200, y: 40, w: 180, h: 144 }, { x: 380, y: 40, w: 180, h: 144 }]
    expect(centreOf(strip)).toEqual({ x: 290, y: 112 })
    expect(sendOrder(strip, [0, 1, 2])).toEqual([1, 0, 2])
  })

  it('tiles as near as each other keep their order', () => {
    expect(sendOrder(QUAD, [3, 2, 1, 0])).toEqual([0, 1, 2, 3])
  })

  it('after a pan the tiles on the side new content came in from go first', () => {
    expect(sendOrder(QUAD, [0, 1, 2, 3], focusOf(QUAD, { dx: 1, dy: 0 }))).toEqual([1, 3, 0, 2])
    expect(sendOrder(QUAD, [0, 1, 2, 3], focusOf(QUAD, { dx: -1, dy: 0 }))).toEqual([0, 2, 1, 3])
    expect(sendOrder(QUAD, [0, 1, 2, 3], focusOf(QUAD, { dx: 0, dy: 1 }))).toEqual([2, 3, 0, 1])
    expect(sendOrder(QUAD, [0, 1, 2, 3], focusOf(QUAD, { dx: 0, dy: -1 }))).toEqual([0, 1, 2, 3])
  })

  it('only orders the tiles asked for, and ignores indices outside the picture', () => {
    expect(sendOrder(QUAD, [2, 9, 1], focusOf(QUAD, { dx: 1, dy: 0 }))).toEqual([1, 2])
    expect(sendOrder([], [0])).toEqual([])
  })

  it('no lead is the centre', () => {
    expect(focusOf(QUAD, null)).toEqual({ x: 288, y: 144 })
    expect(focusOf(QUAD, { dx: 0, dy: 0 })).toEqual({ x: 288, y: 144 })
  })
})
