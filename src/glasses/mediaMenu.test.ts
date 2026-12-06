import { describe, expect, it } from 'vitest'
import { isMediaMenuItem, MEDIA_MENU_MAX, MENU_MEDIA, mediaMenu, mediaMenuAction } from './mediaMenu'
import { AUTO, type RenderInfo } from './raster'

const info = (patch: Partial<RenderInfo> = {}): RenderInfo => ({ detected: 'screenshot', kind: 'screenshot', inverted: true, choice: AUTO, ...patch })
const bytes = (s: string) => new TextEncoder().encode(s).length

describe('the picture menu', () => {
  it('fits the firmware: at most 10 items of at most 32 bytes, ids in its own range', () => {
    const menu = mediaMenu(info())
    expect(menu.length).toBeLessThanOrEqual(MEDIA_MENU_MAX)
    for (const [id, label] of menu) {
      expect(id).toBeGreaterThanOrEqual(MENU_MEDIA)
      expect(id).toBeLessThan(MENU_MEDIA + MEDIA_MENU_MAX)
      expect(isMediaMenuItem(id)).toBe(true)
      expect(bytes(label)).toBeLessThanOrEqual(32)
    }
    expect(isMediaMenuItem(MENU_MEDIA - 1)).toBe(false)
    expect(isMediaMenuItem(MENU_MEDIA + menu.length)).toBe(false)
  })

  it('offers Auto (saying what was detected), each kind, Invert and Regions, marking the ones in effect', () => {
    expect(mediaMenu(info()).map(([, label]) => label)).toEqual(['● Auto (screenshot)', 'Diagram', 'Screenshot', 'Photo', 'Invert: on', 'Regions'])
    const manual = mediaMenu(info({ kind: 'photo', inverted: false, choice: { kind: 'photo', invert: false } }), { regions: true }).map(([, label]) => label)
    expect(manual).toEqual(['Auto (screenshot)', 'Diagram', 'Screenshot', '● Photo', 'Invert: off', '● Regions'])
  })

  it('a kind sets the kind and keeps the invert flip; Invert toggles the flip; Auto goes back to detection', () => {
    const [auto, diagram, , photo, invert] = mediaMenu(info()).map(([id]) => id)
    expect(mediaMenuAction(diagram, AUTO)).toEqual({ type: 'render', choice: { kind: 'diagram', invert: false } })
    expect(mediaMenuAction(photo, { kind: 'diagram', invert: true })).toEqual({ type: 'render', choice: { kind: 'photo', invert: true } })
    expect(mediaMenuAction(invert, { kind: 'photo', invert: true })).toEqual({ type: 'render', choice: { kind: 'photo', invert: false } })
    expect(mediaMenuAction(auto, { kind: 'photo', invert: false })).toEqual({ type: 'render', choice: { kind: 'auto', invert: false } })
    expect(mediaMenuAction(15, AUTO)).toBeNull()
  })

  it('Regions asks for the region view (picked again, the controller goes back to Fit)', () => {
    const regions = mediaMenu(info()).find(([, label]) => label === 'Regions')![0]
    expect(mediaMenuAction(regions, AUTO)).toEqual({ type: 'regions' })
  })
})
