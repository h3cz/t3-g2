/**
 * Horizontal swipe-gesture detection for phone tab switching.
 *
 * Pure functions are exported and unit-tested; the hook wires them to the DOM.
 *
 * Rules:
 *  - Only primary pointer (no pinch/multi-touch)
 *  - |dx| >= minDx and |dx| > 1.5 * |dy| (horizontal intent)
 *  - Ignores gestures starting inside inputs, textareas, selects, contenteditable
 *  - Ignores gestures starting inside a horizontally-scrollable ancestor
 *  - All listeners are passive; vertical scrolling is never interrupted
 */

import { useEffect, useRef } from 'react'

// ---------------------------------------------------------------------------
// Pure helpers — unit-testable in any environment
// ---------------------------------------------------------------------------

export interface SwipeOptions {
  /** Minimum horizontal travel (px) to register as a swipe. Default: 60. */
  minDx?: number
}

/**
 * Classify a completed drag gesture.
 * Returns +1 (swipe left → next tab), -1 (swipe right → prev tab), or 0 (not a tab-swipe).
 */
export function classifySwipe(dx: number, dy: number, options?: SwipeOptions): 0 | 1 | -1 {
  const minDx = options?.minDx ?? 60
  const adx = Math.abs(dx)
  const ady = Math.abs(dy)
  if (adx < minDx) return 0
  // Horizontal intent: |dx| must exceed 1.5 × |dy|
  if (adx <= 1.5 * ady) return 0
  return dx < 0 ? 1 : -1
}

/**
 * Returns true when any element in the ancestor chain (from `el` up to, but not
 * including, `root`) scrolls horizontally.  Walking stops at `root` so we never
 * look outside the gesture container.
 */
export function ancestorScrollsHorizontally(el: Element | null, root: Element): boolean {
  let cur = el
  while (cur && cur !== root) {
    if (cur.scrollWidth > cur.clientWidth) return true
    cur = cur.parentElement
  }
  return false
}

/**
 * Returns true when the event target is a form control or contenteditable element
 * that might need horizontal interaction itself.
 *
 * Uses duck typing (checks for `tagName`) rather than `instanceof Element` so the
 * function is testable in a plain Node.js environment with mock objects.
 */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  // Duck-type check: a real Element has a string tagName.
  if (target === null || typeof (target as { tagName?: unknown }).tagName !== 'string') return false
  const el = target as Element
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return typeof el.closest === 'function' && !!el.closest('[contenteditable]')
}

// ---------------------------------------------------------------------------
// React hook — thin wrapper that attaches pointer events to the document
// ---------------------------------------------------------------------------

/**
 * Attach a swipe-to-change-tab gesture to `containerRef`.
 * Calls `onSwipe(+1)` for a left swipe (next tab) and `onSwipe(-1)` for a right
 * swipe (prev tab).  Pass `enabled = false` to disable (e.g. while unpaired).
 */
export function useSwipeTabs(
  containerRef: { readonly current: HTMLElement | null },
  onSwipe: (direction: 1 | -1) => void,
  enabled: boolean,
): void {
  // Keep a stable ref to the callback so the effect doesn't re-run on every render.
  const handler = useRef(onSwipe)
  handler.current = onSwipe

  useEffect(() => {
    if (!enabled) return

    let startX = 0
    let startY = 0
    let tracking = false

    const onDown = (e: PointerEvent) => {
      if (!e.isPrimary) return
      const container = containerRef.current
      if (!container) return
      // Only track gestures that start inside the container.
      if (!(e.target instanceof Node) || !container.contains(e.target)) return
      if (isInteractiveTarget(e.target)) return
      if (e.target instanceof Element && ancestorScrollsHorizontally(e.target, container)) return
      startX = e.clientX
      startY = e.clientY
      tracking = true
    }

    const onUp = (e: PointerEvent) => {
      if (!e.isPrimary || !tracking) return
      tracking = false
      const direction = classifySwipe(e.clientX - startX, e.clientY - startY)
      if (direction !== 0) handler.current(direction)
    }

    const onCancel = () => { tracking = false }

    document.addEventListener('pointerdown', onDown, { passive: true })
    document.addEventListener('pointerup', onUp, { passive: true })
    document.addEventListener('pointercancel', onCancel, { passive: true })

    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onCancel)
    }
  }, [enabled, containerRef])
}
