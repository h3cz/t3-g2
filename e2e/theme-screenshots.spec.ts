/**
 * Captures screenshots of each theme on Threads and Display tabs.
 * Run separately: npx playwright test e2e/theme-screenshots.spec.ts
 * Output dir is passed via SCREENSHOT_DIR env var, defaulting to playwright-report/theme-shots.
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

test.describe('theme screenshots', () => {
  test.beforeEach(async ({ page }) => {
    // Load page and start the demo so tabs are visible.
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'T3 Code' })).toBeVisible()
    // The bridge wait takes up to 2.5 s; skip to demo immediately.
    const demoBtn = page.getByText('Try the demo')
    await expect(demoBtn).toBeVisible({ timeout: 10_000 })
    await demoBtn.click()
    await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 5_000 })
  })

  for (const theme of THEMES) {
    for (const appearance of APPEARANCES) {
      test(`${theme} ${appearance}`, async ({ page }) => {
        // Apply the theme via storage and reload so applyInitialTheme fires.
        await applyThemeViaStorage(page, theme, appearance)
        await page.reload()
        await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 })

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
