import { describe, expect, it } from 'vitest'
import { THEME_DEFS, THEME_IDS, DEFAULT_THEME_ID, getThemeDef, resolveServerThemeId, contrastRatio } from './themes'
import { normalizeSettings, DEFAULT_SETTINGS, THEMES, APPEARANCES } from './settings'

describe('THEME_DEFS integrity', () => {
  it('every theme has a valid id and both light + dark tokens', () => {
    for (const theme of THEME_DEFS) {
      expect(theme.id).toBeTruthy()
      expect(theme.label).toBeTruthy()
      expect(theme.light.bg).toMatch(/^#[0-9a-f]{6}$/i)
      expect(theme.dark.bg).toMatch(/^#[0-9a-f]{6}$/i)
      expect(theme.light.accent).toMatch(/^#[0-9a-f]{6}$/i)
      expect(theme.dark.accent).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('every theme id is listed in THEMES options', () => {
    const themeOptionIds = THEMES.map(t => t.value)
    for (const id of THEME_IDS) {
      expect(themeOptionIds).toContain(id)
    }
    expect(themeOptionIds).toContain('follow-t3')
  })

  it('default theme id is in THEME_IDS', () => {
    expect(THEME_IDS).toContain(DEFAULT_THEME_ID)
  })
})

describe('getThemeDef', () => {
  it('returns the matching theme', () => {
    expect(getThemeDef('even').id).toBe('even')
    expect(getThemeDef('t3-code').id).toBe('t3-code')
    expect(getThemeDef('grove').id).toBe('grove')
  })

  it('falls back to the first theme for unknown ids', () => {
    expect(getThemeDef('unknown').id).toBe(THEME_DEFS[0].id)
    expect(getThemeDef('').id).toBe(THEME_DEFS[0].id)
  })
})

describe('resolveServerThemeId', () => {
  it('maps known T3 theme ids straight through', () => {
    expect(resolveServerThemeId('t3-code')).toBe('t3-code')
    expect(resolveServerThemeId('grove')).toBe('grove')
    expect(resolveServerThemeId('ocean')).toBe('ocean')
    expect(resolveServerThemeId('ember')).toBe('ember')
    expect(resolveServerThemeId('iris')).toBe('iris')
  })

  it('normalises the t3code alias used by some server configs', () => {
    expect(resolveServerThemeId('t3code')).toBe('t3-code')
  })

  it('falls back to default for empty or unknown ids', () => {
    expect(resolveServerThemeId('')).toBe(DEFAULT_THEME_ID)
    expect(resolveServerThemeId('nope')).toBe(DEFAULT_THEME_ID)
  })
})

describe('body-text contrast >= 4.5:1 (WCAG AA) for every theme', () => {
  for (const theme of THEME_DEFS) {
    it(`${theme.id} light: text on bg`, () => {
      const ratio = contrastRatio(theme.light.text, theme.light.bg)
      expect(ratio).toBeGreaterThanOrEqual(4.5)
    })

    it(`${theme.id} dark: text on bg`, () => {
      const ratio = contrastRatio(theme.dark.text, theme.dark.bg)
      expect(ratio).toBeGreaterThanOrEqual(4.5)
    })
  }
})

describe('accent-foreground contrast >= 4.5:1 on accent for every theme', () => {
  for (const theme of THEME_DEFS) {
    it(`${theme.id} light: textHighlight on accent`, () => {
      const ratio = contrastRatio(theme.light.textHighlight, theme.light.accent)
      expect(ratio).toBeGreaterThanOrEqual(4.5)
    })

    it(`${theme.id} dark: textHighlight on accent`, () => {
      const ratio = contrastRatio(theme.dark.textHighlight, theme.dark.accent)
      expect(ratio).toBeGreaterThanOrEqual(4.5)
    })
  }
})

describe('theme persistence through normalizeSettings', () => {
  it('defaults to even / system when missing', () => {
    const s = normalizeSettings({})
    expect(s.theme).toBe(DEFAULT_THEME_ID)
    expect(s.appearance).toBe('system')
  })

  it('preserves valid theme and appearance values', () => {
    expect(normalizeSettings({ theme: 't3-code', appearance: 'dark' })).toMatchObject({ theme: 't3-code', appearance: 'dark' })
    expect(normalizeSettings({ theme: 'grove', appearance: 'light' })).toMatchObject({ theme: 'grove', appearance: 'light' })
    expect(normalizeSettings({ theme: 'follow-t3', appearance: 'system' })).toMatchObject({ theme: 'follow-t3', appearance: 'system' })
  })

  it('rejects unknown theme ids and appearance values', () => {
    expect(normalizeSettings({ theme: 'neon-banana', appearance: 'auto' })).toMatchObject({
      theme: DEFAULT_THEME_ID,
      appearance: 'system',
    })
  })

  it('DEFAULT_SETTINGS has even / system', () => {
    expect(DEFAULT_SETTINGS.theme).toBe(DEFAULT_THEME_ID)
    expect(DEFAULT_SETTINGS.appearance).toBe('system')
  })
})

describe('APPEARANCES options', () => {
  it('contains system, light, and dark', () => {
    const vals = APPEARANCES.map(a => a.value)
    expect(vals).toContain('system')
    expect(vals).toContain('light')
    expect(vals).toContain('dark')
  })
})

describe('textMuted token is defined', () => {
  it('every theme has a valid hex textMuted in both light + dark', () => {
    for (const theme of THEME_DEFS) {
      expect(theme.light.textMuted).toMatch(/^#[0-9a-f]{6}$/i)
      expect(theme.dark.textMuted).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })
})

describe('negativeText >= 4.5:1 on bg and surface for every theme (WCAG AA)', () => {
  for (const theme of THEME_DEFS) {
    it(`${theme.id} light: negativeText on bg`, () => {
      expect(contrastRatio(theme.light.negativeText, theme.light.bg)).toBeGreaterThanOrEqual(4.5)
    })
    it(`${theme.id} light: negativeText on surface`, () => {
      expect(contrastRatio(theme.light.negativeText, theme.light.surface)).toBeGreaterThanOrEqual(4.5)
    })
    it(`${theme.id} dark: negativeText on bg`, () => {
      expect(contrastRatio(theme.dark.negativeText, theme.dark.bg)).toBeGreaterThanOrEqual(4.5)
    })
    it(`${theme.id} dark: negativeText on surface`, () => {
      expect(contrastRatio(theme.dark.negativeText, theme.dark.surface)).toBeGreaterThanOrEqual(4.5)
    })
  }
})

describe('contrastRatio', () => {
  it('black on white is ~21:1', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0)
  })

  it('white on white is 1:1', () => {
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 2)
  })

  it('is symmetric', () => {
    const a = contrastRatio('#1b4ed8', '#ffffff')
    const b = contrastRatio('#ffffff', '#1b4ed8')
    expect(a).toBeCloseTo(b, 10)
  })
})

describe('Even dark — neutral app palette (0.1.40)', () => {
  const dark = getThemeDef('even').dark

  it('bg matches Even app page background #232323', () => {
    expect(dark.bg).toBe('#232323')
  })

  it('surface matches Even app card colour #2e2e2e', () => {
    expect(dark.surface).toBe('#2e2e2e')
  })

  it('accent is light (#eeeeee) to match Even app selection colour', () => {
    expect(dark.accent).toBe('#eeeeee')
  })

  it('textHighlight is dark on the light accent', () => {
    // Must be dark so text on the #eeeeee accent button is readable.
    expect(contrastRatio(dark.textHighlight, dark.accent)).toBeGreaterThanOrEqual(4.5)
  })

  it('negative is Even app destructive red #ff453a', () => {
    expect(dark.negative).toBe('#ff453a')
  })

  it('negativeText >= 4.5:1 on surface (#2e2e2e)', () => {
    expect(contrastRatio(dark.negativeText, dark.surface)).toBeGreaterThanOrEqual(4.5)
  })

  it('textDim >= 4.5:1 on bg (#232323)', () => {
    // Secondary text must be legible on the page background.
    expect(contrastRatio(dark.textDim, dark.bg)).toBeGreaterThanOrEqual(4.5)
  })

  it('textDim >= 4.5:1 on surface (#2e2e2e)', () => {
    expect(contrastRatio(dark.textDim, dark.surface)).toBeGreaterThanOrEqual(4.5)
  })
})
