import { describe, expect, it } from 'vitest'
import { resolveMode, resolveTheme } from './themeResolve'
import { DEFAULT_SETTINGS } from '../settings'

const noServer = null

// Provide a minimal matchMedia stub for the Node test environment.
function withMatchMedia(prefersDark: boolean, fn: () => void) {
  const original = (globalThis as Record<string, unknown>).window
  const win = { matchMedia: (q: string) => ({ matches: prefersDark && q.includes('dark') }) }
  ;(globalThis as Record<string, unknown>).window = win
  try { fn() } finally { ;(globalThis as Record<string, unknown>).window = original }
}

describe('resolveMode — issue 4: server appearance "system" must not be used as a signal', () => {
  it('server appearance "system" with follow-t3 falls through to OS preference (light)', () => {
    withMatchMedia(false, () => {
      const mode = resolveMode('system', { theme: 'even', appearance: 'system' }, 'follow-t3')
      expect(mode).toBe('light')
    })
  })

  it('server appearance "system" with follow-t3 falls through to OS preference (dark)', () => {
    withMatchMedia(true, () => {
      const mode = resolveMode('system', { theme: 'even', appearance: 'system' }, 'follow-t3')
      expect(mode).toBe('dark')
    })
  })

  it('server appearance "" with follow-t3 falls through to OS preference', () => {
    withMatchMedia(false, () => {
      const mode = resolveMode('system', { theme: 'even', appearance: '' }, 'follow-t3')
      expect(mode).toBe('light')
    })
  })

  it('server appearance "dark" with follow-t3 returns dark', () => {
    withMatchMedia(false, () => {
      const mode = resolveMode('system', { theme: 'even', appearance: 'dark' }, 'follow-t3')
      expect(mode).toBe('dark')
    })
  })

  it('server appearance "light" with follow-t3 returns light', () => {
    withMatchMedia(true, () => {
      const mode = resolveMode('system', { theme: 'even', appearance: 'light' }, 'follow-t3')
      expect(mode).toBe('light')
    })
  })

  it('server appearance "dark" is ignored when theme is not follow-t3', () => {
    withMatchMedia(false, () => {
      const mode = resolveMode('system', { theme: 'even', appearance: 'dark' }, 'even')
      expect(mode).toBe('light') // OS says light, server is not consulted
    })
  })

  it('explicit "dark" appearance overrides everything', () => {
    withMatchMedia(false, () => {
      const mode = resolveMode('dark', noServer, 'even')
      expect(mode).toBe('dark')
    })
  })

  it('explicit "light" appearance overrides everything', () => {
    withMatchMedia(true, () => {
      const mode = resolveMode('light', noServer, 'follow-t3')
      expect(mode).toBe('light')
    })
  })
})

describe('resolveTheme', () => {
  it('returns the settings theme when it is not follow-t3', () => {
    const settings = { ...DEFAULT_SETTINGS, theme: 't3-code' }
    expect(resolveTheme(settings, null)).toBe('t3-code')
  })

  it('follow-t3 resolves to serverTheme when set', () => {
    const settings = { ...DEFAULT_SETTINGS, theme: 'follow-t3' }
    expect(resolveTheme(settings, { theme: 'grove', appearance: 'dark' })).toBe('grove')
  })

  it('follow-t3 falls back to even when serverTheme is null', () => {
    const settings = { ...DEFAULT_SETTINGS, theme: 'follow-t3' }
    expect(resolveTheme(settings, null)).toBe('even')
  })

  it('follow-t3 normalises the t3code alias', () => {
    const settings = { ...DEFAULT_SETTINGS, theme: 'follow-t3' }
    expect(resolveTheme(settings, { theme: 't3code', appearance: '' })).toBe('t3-code')
  })
})
