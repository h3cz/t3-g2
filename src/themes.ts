/**
 * Phone UI theme definitions.
 *
 * Colors are stored as hex strings so they work in any browser WebView without
 * requiring oklch() support (iOS Safari 15.4+, Chromium 111+).
 *
 * Token names match the even-toolkit Tailwind tokens defined in theme.css:
 * bg, surface, surface-light, surface-lighter, border, border-light,
 * text, text-dim, text-muted, text-highlight,
 * accent, accent-alpha, input-bg,
 * positive, positive-alpha, negative, negative-alpha,
 * accent-warning, overlay.
 */

export interface ThemeTokens {
  bg: string
  surface: string
  surfaceLight: string
  surfaceLighter: string
  border: string
  borderLight: string
  text: string
  textDim: string
  /** Alias for textDim — same value, available as a distinct token. */
  textMuted: string
  textHighlight: string
  accent: string
  accentAlpha: string
  inputBg: string
  positive: string
  positiveAlpha: string
  negative: string
  negativeAlpha: string
  /**
   * Readable negative colour for use as text (>= 4.5:1 on bg and surface).
   * Differs from `negative` in light themes (where the vivid negative fails contrast)
   * and in some dark themes (e.g. T3 Chat dark, Grove dark).
   */
  negativeText: string
  accentWarning: string
  overlay: string
}

export interface ThemeDef {
  id: string
  label: string
  /** Light-mode swatch color (accent) for the UI picker. */
  swatchLight: string
  /** Dark-mode swatch color (accent) for the UI picker. */
  swatchDark: string
  light: ThemeTokens
  dark: ThemeTokens
}

/** Make an rgba string from a hex color and opacity (0–1). */
function hex2rgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return `rgba(${r},${g},${b},${alpha})`
}

function mk(
  bg: string, surface: string, surfaceLight: string, surfaceLighter: string,
  border: string, borderLight: string,
  text: string, textDim: string, textHighlight: string,
  accent: string,
  positive: string, negative: string,
  negativeText: string,
): ThemeTokens {
  return {
    bg, surface, surfaceLight, surfaceLighter, border, borderLight,
    text, textDim, textMuted: textDim, textHighlight, accent,
    accentAlpha: hex2rgba(accent, 0.08),
    inputBg: hex2rgba(accent, 0.08),
    positive,
    positiveAlpha: hex2rgba(positive, 0.15),
    negative,
    negativeAlpha: hex2rgba(negative, 0.15),
    negativeText,
    accentWarning: '#fef991',
    overlay: 'rgba(0,0,0,0.5)',
  }
}

export const THEME_DEFS: ThemeDef[] = [
  {
    id: 'even',
    label: 'Even',
    swatchLight: '#232323',
    swatchDark: '#eeeeee',
    light: mk(
      '#eeeeee', '#ffffff', '#f6f6f6', '#e4e4e4',
      '#e4e4e4', '#eeeeee',
      '#232323', '#7b7b7b', '#ffffff',
      '#232323',
      '#4bb956', '#ff453a',
      '#b91c1c',
    ),
    // Dark: neutral Even app palette (#232323 bg / #2e2e2e surface / #3e3e3e raised).
    // Accent is light (#eeeeee) with dark text on it, matching the Even app's selection colour.
    // textDim (#969696) targets bg/surface contrast (5.31:1 / 4.59:1 ≥ 4.5:1 WCAG AA).
    // Contrast on surfaceLight/surfaceLighter (3.85:1 / 3.62:1) mirrors Even app's own design;
    // textDim is not used for body text on raised controls.
    dark: mk(
      '#232323', '#2e2e2e', '#3a3a3a', '#3e3e3e',
      '#3e3e3e', '#3a3a3a',
      '#eeeeee', '#969696', '#232323',
      '#eeeeee',
      '#26a69a', '#ff453a',
      '#ff6961',
    ),
  },
  {
    id: 't3-code',
    label: 'T3 Code',
    swatchLight: '#1b4ed8',
    swatchDark: '#346bf1',
    light: mk(
      '#fcfcfc', '#ffffff', '#f4f4f5', '#e4e4e7',
      '#e4e4e7', '#f4f4f5',
      '#27272a', '#71717b', '#ffffff',
      '#1b4ed8',
      '#4bb956', '#fb2c36',
      '#b91c1c',
    ),
    dark: mk(
      '#0a0a0a', '#111111', '#171717', '#191919',
      '#191919', '#171717',
      '#f5f5f5', '#818181', '#ffffff',
      '#346bf1',
      '#26a69a', '#fb414a',
      '#f87171',
    ),
  },
  {
    id: 't3-chat',
    label: 'T3 Chat',
    swatchLight: '#db2777',
    swatchDark: '#a3004c',
    light: mk(
      '#fdf7fd', '#faf3fb', '#f7eef8', '#eee1ed',
      '#eee1ed', '#f7eef8',
      '#501854', '#8c4a6e', '#ffffff',
      '#db2777',
      '#4bb956', '#f7086c',
      '#b91c1c',
    ),
    dark: mk(
      '#1f1a24', '#29232d', '#302a35', '#27242c',
      '#27242c', '#302a35',
      '#f9f8fb', '#e7d0dd', '#fbd0e8',
      '#a3004c',
      '#26a69a', '#9d174d',
      '#f87171',
    ),
  },
  {
    id: 'grove',
    label: 'Grove',
    swatchLight: '#1b7d50',
    swatchDark: '#69d69a',
    light: mk(
      '#f3f7f4', '#f3f7f4', '#eef3ef', '#cbd5d1',
      '#cbd5d1', '#eef3ef',
      '#241523', '#746c73', '#ffffff',
      '#1b7d50',
      '#4bb956', '#fb2c36',
      '#b91c1c',
    ),
    dark: mk(
      '#1b2821', '#1b2821', '#222f29', '#415f4f',
      '#415f4f', '#222f29',
      '#fffaff', '#919594', '#241523',
      '#69d69a',
      '#26a69a', '#fb414a',
      '#f87171',
    ),
  },
  {
    id: 'ocean',
    label: 'Ocean',
    swatchLight: '#2672af',
    swatchDark: '#70b9ee',
    light: mk(
      '#f5f7f8', '#f5f7f8', '#eef2f5', '#cdd4dc',
      '#cdd4dc', '#eef2f5',
      '#241523', '#746c75', '#ffffff',
      '#2672af',
      '#4bb956', '#fb2c36',
      '#b91c1c',
    ),
    dark: mk(
      '#17212b', '#17212b', '#1e2a35', '#405567',
      '#405567', '#1e2a35',
      '#fffaff', '#8d8f97', '#241523',
      '#70b9ee',
      '#26a69a', '#fb414a',
      '#f87171',
    ),
  },
  {
    id: 'ember',
    label: 'Ember',
    swatchLight: '#ae552a',
    swatchDark: '#f09a64',
    light: mk(
      '#f9f7f5', '#f9f7f5', '#f4f1ee', '#ddd2ce',
      '#ddd2ce', '#f4f1ee',
      '#241523', '#766c74', '#ffffff',
      '#ae552a',
      '#4bb956', '#fb2c36',
      '#b91c1c',
    ),
    dark: mk(
      '#291e1a', '#291e1a', '#342620', '#664c3f',
      '#664c3f', '#342620',
      '#fffaff', '#968e8f', '#241523',
      '#f09a64',
      '#26a69a', '#fb414a',
      '#f87171',
    ),
  },
  {
    id: 'iris',
    label: 'Iris',
    swatchLight: '#7253b9',
    swatchDark: '#9d7df2',
    light: mk(
      '#f8f7f9', '#f8f7f9', '#f3f1f6', '#d6d1de',
      '#d6d1de', '#f3f1f6',
      '#241523', '#766c76', '#ffffff',
      '#7253b9',
      '#4bb956', '#fb2c36',
      '#b91c1c',
    ),
    dark: mk(
      '#1d1929', '#1d1929', '#252032', '#4d4366',
      '#4d4366', '#252032',
      '#fffaff', '#8e8a95', '#241523',
      '#9d7df2',
      '#26a69a', '#fb414a',
      '#f87171',
    ),
  },
]

export const THEME_IDS = THEME_DEFS.map(t => t.id)
export const DEFAULT_THEME_ID = 'even'

/** Resolve a "follow-t3" server theme id to one of our built-in ids (or fall back to even). */
export function resolveServerThemeId(serverThemeId: string): string {
  if (!serverThemeId) return DEFAULT_THEME_ID
  // T3 Code uses "t3-code" (or empty for default) and built-in ids like "t3-chat", "grove", etc.
  const normalised = serverThemeId === 't3code' ? 't3-code' : serverThemeId
  return THEME_IDS.includes(normalised) ? normalised : DEFAULT_THEME_ID
}

export function getThemeDef(id: string): ThemeDef {
  return THEME_DEFS.find(t => t.id === id) ?? THEME_DEFS[0]
}

/** Contrast ratio between two sRGB hex colors (WCAG 2.1 formula). */
export function contrastRatio(fg: string, bg: string): number {
  const lum = (hex: string) => {
    const r = parseInt(hex.slice(1, 3), 16) / 255
    const g = parseInt(hex.slice(3, 5), 16) / 255
    const b = parseInt(hex.slice(5, 7), 16) / 255
    const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  }
  const l1 = lum(fg); const l2 = lum(bg)
  const lighter = Math.max(l1, l2); const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}
