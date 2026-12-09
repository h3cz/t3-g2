import { describe, expect, it } from 'vitest'
import { classifySwipe, ancestorScrollsHorizontally, isInteractiveTarget } from './swipe'

// ---------------------------------------------------------------------------
// classifySwipe
// ---------------------------------------------------------------------------
describe('classifySwipe', () => {
  it('returns 0 when horizontal travel is below the threshold', () => {
    expect(classifySwipe(0, 0)).toBe(0)
    expect(classifySwipe(59, 0)).toBe(0)
    expect(classifySwipe(-59, 0)).toBe(0)
  })

  it('returns 0 when the gesture is too vertical (|dx| <= 1.5 * |dy|)', () => {
    // dx=60, dy=40: 60 <= 1.5*40=60 — boundary: not strictly greater → 0
    expect(classifySwipe(60, 40)).toBe(0)
    // dx=90, dy=61: 90 <= 1.5*61=91.5 → 0
    expect(classifySwipe(90, 61)).toBe(0)
    // dx=-80, dy=55: 80 <= 1.5*55=82.5 → 0
    expect(classifySwipe(-80, 55)).toBe(0)
  })

  it('returns +1 (next tab) for a left swipe', () => {
    expect(classifySwipe(-80, 10)).toBe(1)
    expect(classifySwipe(-100, 0)).toBe(1)
  })

  it('returns -1 (prev tab) for a right swipe', () => {
    expect(classifySwipe(80, 10)).toBe(-1)
    expect(classifySwipe(100, 0)).toBe(-1)
  })

  it('passes exactly when |dx| > 1.5 * |dy|', () => {
    // dx=90, dy=59: 90 > 1.5*59=88.5 ✓
    expect(classifySwipe(90, 59)).toBe(-1)
    // dx=90, dy=60: 90 <= 1.5*60=90 — boundary: not strictly greater → 0
    expect(classifySwipe(90, 60)).toBe(0)
  })

  it('respects a custom minDx option', () => {
    expect(classifySwipe(40, 0, { minDx: 30 })).toBe(-1)
    expect(classifySwipe(40, 0, { minDx: 50 })).toBe(0)
  })

  it('handles negative dy (upward drag) the same as positive', () => {
    expect(classifySwipe(-80, -10)).toBe(1)
    expect(classifySwipe(80, -10)).toBe(-1)
  })
})

// ---------------------------------------------------------------------------
// ancestorScrollsHorizontally — tested with plain mock objects
// ---------------------------------------------------------------------------

/** Build a minimal Element-shaped chain for testing. */
function makeScrollEl(
  scrollWidth: number,
  clientWidth: number,
  parent: Element | null = null,
): Element {
  return { scrollWidth, clientWidth, parentElement: parent } as unknown as Element
}

describe('ancestorScrollsHorizontally', () => {
  it('returns false when no ancestor scrolls horizontally', () => {
    const root = makeScrollEl(100, 100)
    const child = makeScrollEl(80, 80, root)
    expect(ancestorScrollsHorizontally(child, root)).toBe(false)
  })

  it('returns false for null el', () => {
    const root = makeScrollEl(100, 100)
    expect(ancestorScrollsHorizontally(null, root)).toBe(false)
  })

  it('returns false when el === root (root is excluded from the check)', () => {
    const root = makeScrollEl(500, 100)  // root itself scrolls horizontally
    expect(ancestorScrollsHorizontally(root, root)).toBe(false)
  })

  it('returns true when the immediate parent scrolls horizontally', () => {
    const root = makeScrollEl(100, 100)
    const scrollParent = makeScrollEl(400, 100, root)
    const child = makeScrollEl(80, 80, scrollParent)
    expect(ancestorScrollsHorizontally(child, root)).toBe(true)
  })

  it('returns true when a distant ancestor scrolls horizontally', () => {
    const root = makeScrollEl(100, 100)
    const mid = makeScrollEl(100, 100, root)
    const scrollParent = makeScrollEl(400, 100, mid)
    const child = makeScrollEl(80, 80, scrollParent)
    expect(ancestorScrollsHorizontally(child, root)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// isInteractiveTarget — tested with plain mock objects
// ---------------------------------------------------------------------------

function makeTarget(tag: string, editable = false): Element {
  return {
    tagName: tag,
    closest: (sel: string) =>
      (sel === '[contenteditable]' && editable ? {} : null),
  } as unknown as Element
}

describe('isInteractiveTarget', () => {
  it('returns false for null', () => {
    expect(isInteractiveTarget(null)).toBe(false)
  })

  it('returns false for an object without a tagName', () => {
    expect(isInteractiveTarget({} as unknown as EventTarget)).toBe(false)
  })

  it('returns true for INPUT', () => {
    expect(isInteractiveTarget(makeTarget('INPUT'))).toBe(true)
  })

  it('returns true for TEXTAREA', () => {
    expect(isInteractiveTarget(makeTarget('TEXTAREA'))).toBe(true)
  })

  it('returns true for SELECT', () => {
    expect(isInteractiveTarget(makeTarget('SELECT'))).toBe(true)
  })

  it('returns false for a plain DIV', () => {
    expect(isInteractiveTarget(makeTarget('DIV'))).toBe(false)
  })

  it('returns true when the element is inside a contenteditable ancestor', () => {
    expect(isInteractiveTarget(makeTarget('SPAN', true))).toBe(true)
  })

  it('returns false when the element is not inside contenteditable', () => {
    expect(isInteractiveTarget(makeTarget('P', false))).toBe(false)
  })
})
