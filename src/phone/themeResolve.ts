/**
 * Pure theme-resolution helpers, extracted so they can be unit-tested without
 * pulling in the React component tree or even-toolkit.
 */
import { resolveServerThemeId, getThemeDef } from '../themes'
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

/**
 * Short note shown beneath the theme picker when "Follow T3" is selected.
 * When the T3 server has a theme configured, reports which one is active.
 * When the server has no theme set (or is unreachable), explains the fallback.
 */
export function followT3Note(serverTheme: FleetState['serverTheme']): string {
  if (serverTheme == null || !serverTheme.theme) {
    const fallbackLabel = getThemeDef(resolveServerThemeId('')).label
    return `Your T3 server has no theme set, so this shows ${fallbackLabel}. Set one in T3 to change it.`
  }
  const resolvedLabel = getThemeDef(resolveServerThemeId(serverTheme.theme)).label
  return `Following T3: ${resolvedLabel}`
}
