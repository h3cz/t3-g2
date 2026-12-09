import { expect, test as plain } from '@playwright/test'
import { test } from './glasses'

plain('without the Even app, the phone page still renders and offers pairing', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'G2 for T3 Code' })).toBeVisible()
  // The bridge wait gives up after 2.5 s and the page falls back to browser storage.
  await expect(page.getByText('Not connected')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('Try the demo')).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(0)
})

test('unpaired, the phone shows pairing and the glasses offer the demo', async ({ page, glasses }) => {
  await expect(page.getByText('Not connected')).toBeVisible()
  await expect(page.getByText('Try the demo')).toBeVisible()
  expect(await glasses.text('head')).toBe('G2 for T3 Code')
  await glasses.expectText('body', 'Not connected.')
})

test('the demo from the phone fills the threads, and every tab opens', async ({ page, glasses }) => {
  await page.getByText('Try the demo').click()
  await expect(page.getByText('Connected', { exact: true })).toBeVisible()

  const content = page.locator('main.px-3')
  await expect(page.getByRole('tab', { name: 'Threads' })).toHaveAttribute('aria-selected', 'true')
  await expect(content.getByText('Migrate billing to v2 API')).toBeVisible()

  const tabs: [string, string][] = [
    ['Pages', 'Pages on the glasses'],
    ['Display', 'Glasses display'],
    ['Alerts', 'Tell me on the glasses when'],
    ['Voice', 'Time to cancel'],
    ['Machines', 'Add a machine by address'],
    ['Threads', 'Pinned · tap to open on your glasses'],
  ]
  for (const [tab, marker] of tabs) {
    await page.getByRole('tab', { name: tab }).click()
    await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true')
    await expect(content.getByText(marker).first()).toBeVisible()
  }

  // The glasses list the same pinned threads.
  await glasses.expectText('body', 'Migrate billing to v2 API')
  await glasses.expectText('head', 'need you')
})

test('swipe left advances to the next tab; swipe right goes back', async ({ page, glasses: _glasses }) => {
  await page.getByText('Try the demo').click()
  await expect(page.getByText('Connected', { exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Threads' })).toHaveAttribute('aria-selected', 'true')

  const viewport = page.viewportSize()!
  // Use the middle of the screen (below the tab bar) so the gesture starts in <main>.
  const y = Math.round(viewport.height * 0.5)
  const leftX = Math.round(viewport.width * 0.2)
  const rightX = Math.round(viewport.width * 0.8)

  // Swipe left (finger moves left = next tab = Pages).
  await page.mouse.move(rightX, y)
  await page.mouse.down()
  await page.mouse.move(leftX, y, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByRole('tab', { name: 'Pages' })).toHaveAttribute('aria-selected', 'true')

  // Swipe right (finger moves right = previous tab = Threads).
  await page.mouse.move(leftX, y)
  await page.mouse.down()
  await page.mouse.move(rightX, y, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByRole('tab', { name: 'Threads' })).toHaveAttribute('aria-selected', 'true')

  // No wrap: swipe right on the first tab stays on Threads.
  await page.mouse.move(leftX, y)
  await page.mouse.down()
  await page.mouse.move(rightX, y, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByRole('tab', { name: 'Threads' })).toHaveAttribute('aria-selected', 'true')
})

plain('About & licences shows the MIT licence and NOTICE shipped in the package', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Built on open-source T3 Code G2 (MIT)')).toBeVisible()
  const licences = page.getByRole('button', { name: 'Licences' })
  await expect(licences).toHaveAttribute('aria-expanded', 'false')
  await licences.click()
  const text = page.getByLabel('Licence text')
  // Read from the built package's LICENSE.txt (public/ is copied into dist/), not the short fallback.
  await expect(text).toContainText('Permission is hereby granted, free of charge')
  await expect(text).toContainText('Copyright (c) 2026 Raj Sharma')
  await expect(text).toContainText('github.com/xrehpicx/t3-g2')
  await licences.click()
  await expect(text).toHaveCount(0)
  const served = await page.request.get('/LICENSE.txt')
  expect(served.ok()).toBe(true)
  expect(await served.text()).toContain('MIT License')
})

test('unpaired, double tap exits the app (B1)', async ({ glasses }) => {
  await glasses.expectText('head', 'G2 for T3 Code')
  await glasses.expectText('body', 'Not connected.')
  await glasses.doubleTap()
  const calls = await glasses.calls()
  expect(calls).toContain('shutDownPageContainer')
})
