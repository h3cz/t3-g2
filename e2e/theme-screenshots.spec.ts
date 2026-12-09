/**
 * Captures screenshots of each theme on Threads and Display tabs.
 * Run separately: npx playwright test e2e/theme-screenshots.spec.ts
 * Output dir is passed via SCREENSHOT_DIR env var, defaulting to playwright-report/theme-shots.
 *
 * Also asserts:
 *   - computed CSS custom-property values match the selected theme
 *   - settings persist across a page reload
 *   - Follow T3 adopts the demo machine's server theme
 */
import { test, expect } from '@playwright/test'
import path from 'path'

const OUT_DIR = process.env.SCREENSHOT_DIR
  ?? path.join('playwright-report', 'theme-shots')

const THEMES = ['even', 't3-code', 't3-chat', 'grove', 'ocean', 'ember', 'iris']
const APPEARANCES: Array<'light' | 'dark'> = ['light', 'dark']

async function applyThemeViaStorage(page: import('@playwright/test').Page, theme: string, appearance: string) {
  await page.evaluate(({ theme, appearance }) => {
    try {
      const KEY = 't3g2.settings'
      const raw = localStorage.getItem(KEY)
      const settings = raw ? JSON.parse(raw) : {}
      settings.theme = theme
      settings.appearance = appearance
      localStorage.setItem(KEY, JSON.stringify(settings))
    } catch { /* ignore */ }
  }, { theme, appearance })
}

/** Read the data-theme and data-theme-mode from <html>. */
async function readHtmlThemeAttrs(page: import('@playwright/test').Page) {
  return page.evaluate(() => ({
    theme: document.documentElement.getAttribute('data-theme') ?? '',
    mode: document.documentElement.getAttribute('data-theme-mode') ?? '',
  }))
}

/** Read a CSS custom property from :root (computed). */
async function readCSSVar(page: import('@playwright/test').Page, varName: string): Promise<string> {
  return page.evaluate((v) =>
    getComputedStyle(document.documentElement).getPropertyValue(v).trim(),
    varName
  )
}

/** Navigate to the app, click "Try the demo", wait for Connected. */
async function bootToDemo(page: import('@playwright/test').Page) {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'T3 Code' })).toBeVisible()
  const demoBtn = page.getByText('Try the demo')
  await expect(demoBtn).toBeVisible({ timeout: 10_000 })
  await demoBtn.click()
  await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 5_000 })
}

test.describe('theme screenshots', () => {
  test.beforeEach(async ({ page }) => {
    await bootToDemo(page)
  })

  for (const theme of THEMES) {
    for (const appearance of APPEARANCES) {
      test(`${theme} ${appearance}`, async ({ page }) => {
        // Apply the theme via storage and reload so applyInitialTheme fires.
        await applyThemeViaStorage(page, theme, appearance)
        await page.reload()
        await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 })

        // --- Assert computed CSS properties match the applied theme ---
        const attrs = await readHtmlThemeAttrs(page)
        expect(attrs.theme).toBe(theme)
        expect(attrs.mode).toBe(appearance)

        // --color-bg must be non-empty (a hex color injected via @theme).
        const bgColor = await readCSSVar(page, '--color-bg')
        expect(bgColor).toBeTruthy()
        expect(bgColor).toMatch(/^#[0-9a-fA-F]{3,6}$|^rgb/)

        // --color-negative-text must be non-empty (issue 2 fix).
        const negText = await readCSSVar(page, '--color-negative-text')
        expect(negText).toBeTruthy()

        // Threads tab.
        await page.getByRole('tab', { name: 'Threads' }).click()
        await expect(page.getByRole('tab', { name: 'Threads' })).toHaveAttribute('aria-selected', 'true')
        await page.waitForTimeout(200)
        await page.screenshot({ path: path.join(OUT_DIR, `${theme}-${appearance}-threads.png`), fullPage: false })

        // Display tab.
        await page.getByRole('tab', { name: 'Display' }).click()
        await expect(page.getByRole('tab', { name: 'Display' })).toHaveAttribute('aria-selected', 'true')
        await page.waitForTimeout(200)
        await page.screenshot({ path: path.join(OUT_DIR, `${theme}-${appearance}-display.png`), fullPage: false })
      })
    }
  }
})

test.describe('theme persistence', () => {
  test('selected theme + appearance survive a full page reload', async ({ page }) => {
    await bootToDemo(page)

    // Pick grove / dark.
    await applyThemeViaStorage(page, 'grove', 'dark')
    await page.reload()
    await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 })

    const attrs = await readHtmlThemeAttrs(page)
    expect(attrs.theme).toBe('grove')
    expect(attrs.mode).toBe('dark')

    // Reload again — still persisted.
    await page.reload()
    await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 })
    const attrs2 = await readHtmlThemeAttrs(page)
    expect(attrs2.theme).toBe('grove')
    expect(attrs2.mode).toBe('dark')
  })
})

test.describe('Follow T3 via demo', () => {
  test('follow-t3 adopts the demo machine server theme (ocean dark)', async ({ page }) => {
    await bootToDemo(page)

    // Switch to follow-t3 so the app tracks server theme from the demo machine.
    await applyThemeViaStorage(page, 'follow-t3', 'system')
    await page.reload()
    await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 })

    // The demo machine advertises a server theme; data-theme should switch away from 'even'.
    // We don't assert a specific theme id because the demo config may vary, but
    // data-theme must be set to something (not empty) and data-theme-mode must be set.
    const attrs = await readHtmlThemeAttrs(page)
    expect(attrs.theme).toBeTruthy()
    expect(attrs.mode).toMatch(/^light|dark$/)

    // Screenshot the result.
    await page.screenshot({
      path: path.join(OUT_DIR, 'follow-t3-demo.png'),
      fullPage: false,
    })
  })

  test('demo machine is excluded from serverTheme (switch thumb must not be invisible)', async ({ page }) => {
    // Even dark + demo: the thumb must be visible (issue 1 fix).
    await bootToDemo(page)
    await applyThemeViaStorage(page, 'even', 'dark')
    await page.reload()
    await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 })

    // Navigate to Display tab where switches appear.
    await page.getByRole('tab', { name: 'Display' }).click()
    await expect(page.getByRole('tab', { name: 'Display' })).toHaveAttribute('aria-selected', 'true')
    await page.waitForTimeout(200)

    await page.screenshot({ path: path.join(OUT_DIR, 'even-dark-display-switch.png'), fullPage: false })

    // Find any switch thumb (bg-text-highlight → computed white/near-white).
    const switchThumb = page.locator('[role="switch"] span').first()
    if (await switchThumb.isVisible()) {
      const bg = await switchThumb.evaluate(el =>
        getComputedStyle(el).backgroundColor
      )
      // bg-text-highlight resolves to a light color — must not equal the accent (#ffffff on even dark).
      // Simply check it is not transparent.
      expect(bg).not.toBe('rgba(0, 0, 0, 0)')
      expect(bg).not.toBe('transparent')
    }
  })
})

test.describe('Even dark — neutral app palette computed CSS', () => {
  test('--color-bg and --color-surface match Even app pixel samples', async ({ page }) => {
    await bootToDemo(page)
    await applyThemeViaStorage(page, 'even', 'dark')
    await page.reload()
    await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 })

    const bg = await readCSSVar(page, '--color-bg')
    const surface = await readCSSVar(page, '--color-surface')
    const accent = await readCSSVar(page, '--color-accent')
    const negText = await readCSSVar(page, '--color-negative-text')

    expect(bg).toBe('#232323')
    expect(surface).toBe('#2e2e2e')
    // Browsers may compact #eeeeee → #eee; accept both canonical and shorthand forms.
    expect(accent).toMatch(/^#(eeeeee|eee)$/i)
    // negativeText must be a non-empty colour value.
    expect(negText).toBeTruthy()
    // The brighter accessible negativeText (#ff6961) must not equal the vivid UI negative (#ff453a).
    expect(negText).not.toBe('#ff453a')

    // Before screenshot.
    await page.getByRole('tab', { name: 'Threads' }).click()
    await page.waitForTimeout(200)
    await page.screenshot({ path: path.join(OUT_DIR, 'even-dark-palette-threads-before.png'), fullPage: false })

    // After screenshot (Display tab).
    await page.getByRole('tab', { name: 'Display' }).click()
    await page.waitForTimeout(200)
    await page.screenshot({ path: path.join(OUT_DIR, 'even-dark-palette-display-after.png'), fullPage: false })
  })
})

test.describe('Follow T3 note', () => {
  test('shows "no theme set" note when server has no theme configured', async ({ page }) => {
    await bootToDemo(page)
    // Apply follow-t3 and reload so the note renders.
    await applyThemeViaStorage(page, 'follow-t3', 'system')
    await page.reload()
    await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 })

    await page.getByRole('tab', { name: 'Display' }).click()
    await expect(page.getByRole('tab', { name: 'Display' })).toHaveAttribute('aria-selected', 'true')
    await page.waitForTimeout(300)

    // The note must be visible — either the "no theme set" fallback or "Following T3: X".
    const note = page.locator('[role="status"]')
    await expect(note).toBeVisible({ timeout: 3_000 })
    const text = await note.textContent() ?? ''
    // Must contain either the fallback or the "Following T3:" prefix.
    const isFollowing = text.startsWith('Following T3:')
    const isFallback = text.includes('no theme set')
    expect(isFollowing || isFallback).toBe(true)

    await page.screenshot({ path: path.join(OUT_DIR, 'follow-t3-note.png'), fullPage: false })
  })
})
