/**
 * Pure theme-resolution helpers, extracted so they can be unit-tested without
 * pulling in the React component tree or even-toolkit.
 */
import { resolveServerThemeId } from '../themes'
import type { FleetState } from '../fleet'

/** Resolve the effective theme id, handling 'follow-t3' by falling back to serverTheme. */
export function resolveTheme(settings: FleetState['settings'], serverTheme: FleetState['serverTheme']): string {
  if (settings.theme === 'follow-t3') {
    return resolveServerThemeId(serverTheme?.theme ?? '')
  }
  return settings.theme
}

/**
 * Resolve appearance → 'light' | 'dark', using system media query for 'system'.
 * When the user picks "Follow T3" + "System" the server's configured appearance
 * is honoured — but only when it is explicitly 'light' or 'dark'. A server value
 * of 'system' (or empty) falls through to the OS preference so the phone's own
 * dark-mode setting governs.
 */
export function resolveMode(
  appearance: FleetState['settings']['appearance'],
  serverTheme: FleetState['serverTheme'],
  rawTheme: string,
): 'light' | 'dark' {
  if (appearance === 'system' && rawTheme === 'follow-t3' &&
      (serverTheme?.appearance === 'light' || serverTheme?.appearance === 'dark')) {
    return serverTheme.appearance
  }
  if (appearance === 'system') {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark' : 'light'
  }
  if (appearance === 'dark') return 'dark'
  return 'light'
}
