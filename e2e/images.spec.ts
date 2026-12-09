import type { Page } from '@playwright/test'
import { expect, test, type Glasses } from './glasses'

test('a picture in a reply shows as ▣ image; a tap pushes it to the glasses in tiles, double tap goes back', async ({ page, glasses }) => {
  await page.getByText('Try the demo').click()
  await page.getByText('Why did CI get slow?').click()
  await glasses.expectText('head', 'Why did CI get slow?')
  await glasses.expectText('body', '▣ image: ci-build-times.png')
  await glasses.expectText('status', 'tap: view image')

  await glasses.tap()
  await glasses.expectText('head', '▣ image: ci-build-times.png')
  // The demo chart is 480 x 240: fitted to the 576 x 257 area below the header it needs 2 x 2 containers.
  await expect.poll(() => page.evaluate(() => window.__glasses.images.length)).toBe(4)
  const { containers, images } = await page.evaluate(() => ({ containers: window.__glasses.imageContainers, images: window.__glasses.images }))
  expect(containers).toHaveLength(4)
  for (const c of containers) {
    expect(c.width).toBeLessThanOrEqual(288)
    expect(c.height).toBeLessThanOrEqual(144)
  }
  // Each push is a real PNG the size of its container.
  for (const image of images) {
    const container = containers.find(c => c.containerID === image.containerID)!
    expect(container).toBeTruthy()
    expect({ w: image.width, h: image.height }).toEqual({ w: container.width, h: container.height })
  }

  await glasses.doubleTap()
  await glasses.expectText('head', 'Why did CI get slow?')
  await glasses.expectText('body', '▣ image: ci-build-times.png')
  // Opening it again uses the cached picture: it is pushed again, but nothing new is fetched or decoded.
  await glasses.tap()
  await expect.poll(() => page.evaluate(() => window.__glasses.images.length)).toBe(8)
})

test('the picture menu (tap, then hold) redraws it as another kind or inverted', async ({ page, glasses }) => {
  const PHOTO = 63
  const INVERT = 64
  const menu = () => page.evaluate(() => window.__glasses.menu)
  const pushed = () => page.evaluate(() => window.__glasses.images.length)
  await page.getByText('Try the demo').click()
  await page.getByText('Why did CI get slow?').click()
  await glasses.expectText('body', '▣ image: ci-build-times.png')
  await glasses.tap()
  await expect.poll(pushed).toBe(4)

  // The demo bar chart (flat bars on a dark ground) is detected as a diagram, and not inverted: its ground is already dark.
  expect(await menu()).toEqual(['● Auto (diagram)', 'Diagram', 'Screenshot', 'Photo', 'Invert: off', 'Regions', 'Ask about it', 'Read text', 'Generate picture'])
  await glasses.expectText('side', 'diagram')

  await glasses.menu(PHOTO)
  await expect.poll(pushed).toBe(8)
  await expect.poll(menu).toContain('● Photo')
  await glasses.expectText('side', 'photo')

  await glasses.menu(INVERT)
  await expect.poll(pushed).toBe(12)
  await expect.poll(menu).toContain('Invert: on')
  await glasses.expectText('side', 'photo inv')
  // Every push is still a PNG the size of its container.
  const { containers, images } = await page.evaluate(() => ({ containers: window.__glasses.imageContainers, images: window.__glasses.images.slice(-4) }))
  for (const image of images) {
    const container = containers.find(c => c.containerID === image.containerID)!
    expect({ w: image.width, h: image.height }).toEqual({ w: container.width, h: container.height })
  }
})

test('zoom: a tap zooms to the whole screen, taps change what a swipe does, swipes pan; Regions steps through; double tap goes back', async ({ page, glasses }) => {
  const REGIONS = 65
  const pushed = () => page.evaluate(() => window.__glasses.images.length)
  const rebuilds = () => page.evaluate(() => window.__glasses.calls.filter(c => c.method === 'rebuildPageContainer').length)
  const containers = () => page.evaluate(() => window.__glasses.imageContainers.map(c => [c.xPosition, c.yPosition, c.width, c.height]))
  await page.getByText('Try the demo').click()
  await page.getByText('Why did CI get slow?').click()
  await glasses.expectText('body', '▣ image: ci-build-times.png')
  await glasses.tap()
  await expect.poll(pushed).toBe(4)
  await glasses.expectText('side', 'tap: zoom')

  // Zoomed: no header, the four containers cover the whole 576 x 288 screen.
  await glasses.tap()
  await expect.poll(pushed).toBe(8)
  await expect.poll(containers).toEqual([[0, 0, 288, 144], [288, 0, 288, 144], [0, 144, 288, 144], [288, 144, 288, 144]])
  expect(await glasses.text('head')).toBe('')
  const zoomedRebuilds = await rebuilds()

  // Pan across: the marks change in two tiles; only those are sent, and the page is not rebuilt.
  await glasses.tap()
  await expect.poll(pushed).toBe(10)
  // A swipe pans half a screen: new tiles, same page.
  await glasses.swipe()
  await expect.poll(pushed).toBeGreaterThan(10)
  expect(await rebuilds()).toBe(zoomedRebuilds)
  const images = await page.evaluate(() => window.__glasses.images.slice(-2))
  for (const image of images) expect({ w: image.width, h: image.height }).toEqual({ w: 288, h: 144 })

  // Double tap: back to Fit, header and all.
  await glasses.doubleTap()
  await glasses.expectText('head', '▣ image: ci-build-times.png')

  // Regions from the menu: the whole screen again, and a swipe goes to the next region.
  await glasses.menu(REGIONS)
  await expect.poll(() => page.evaluate(() => window.__glasses.menu)).toContain('● Regions')
  expect(await glasses.text('head')).toBe('')
  const before = await pushed()
  await glasses.swipe()
  await expect.poll(pushed).toBeGreaterThan(before)

  await glasses.doubleTap()
  await glasses.expectText('head', '▣ image: ci-build-times.png')
  await glasses.doubleTap()
  await glasses.expectText('head', 'Why did CI get slow?')
})

test.describe('fast pan', () => {
  const pushed = (page: Page) => page.evaluate(() => window.__glasses.images.length)
  const count = (page: Page, method: string) => page.evaluate(m => window.__glasses.calls.filter(c => c.method === m).length, method)

  /** The demo chart zoomed in, in Pan across, with every tile up. */
  async function panning(page: Page, glasses: Glasses) {
    await page.getByText('Try the demo').click()
    await page.getByText('Why did CI get slow?').click()
    await glasses.expectText('body', '▣ image: ci-build-times.png')
    await glasses.tap()
    await expect.poll(() => pushed(page)).toBe(4)
    await glasses.tap()
    await expect.poll(() => pushed(page)).toBe(8)
    await glasses.tap()
    await expect.poll(() => pushed(page)).toBe(10)
  }

  test('swipes made while tiles upload send only the newest view, with no page rebuilds', async ({ page, glasses }) => {
    await panning(page, glasses)
    // Uploads as slow as BLE, then three pans in a row before the first one's tiles are up.
    await page.evaluate(() => { window.__glasses.imageDelayMs = 400 })
    const rebuilds = await count(page, 'rebuildPageContainer')
    const updates = await count(page, 'updateImageRawData')
    await glasses.swipe()
    await glasses.swipeUp()
    await glasses.swipe()
    await expect.poll(() => count(page, 'updateImageRawData')).toBeGreaterThan(updates)
    // Let every upload still in flight finish.
    await page.waitForTimeout(2500)
    // Without coalescing each of the three views would send its four tiles (12 calls).
    expect(await count(page, 'updateImageRawData') - updates).toBeLessThanOrEqual(4)
    expect(await count(page, 'rebuildPageContainer')).toBe(rebuilds)
  })

  test('if the glasses refuse a picture swapped into a container, panning rebuilds the page instead and still shows the picture', async ({ page, glasses }) => {
    await page.getByText('Try the demo').click()
    await page.getByText('Why did CI get slow?').click()
    await glasses.expectText('body', '▣ image: ci-build-times.png')
    await page.evaluate(() => { window.__glasses.refuseSwap = true })
    await glasses.tap()
    await expect.poll(() => pushed(page)).toBe(4)
    await glasses.tap()
    await expect.poll(() => pushed(page)).toBe(8)
    const rebuilds = await count(page, 'rebuildPageContainer')

    // Pan across: the swapped tile is refused, so the page is rebuilt and all four go out.
    await glasses.tap()
    await expect.poll(() => count(page, 'rebuildPageContainer')).toBe(rebuilds + 1)
    await expect.poll(() => pushed(page)).toBe(12)
    expect(await glasses.text('body')).not.toContain('did not take')
    expect(await glasses.text('head')).toBe('')

    // Remembered: the next pan rebuilds straight away, with no refused swap first.
    const updates = await count(page, 'updateImageRawData')
    await glasses.swipe()
    await expect.poll(() => count(page, 'rebuildPageContainer')).toBe(rebuilds + 2)
    await expect.poll(() => pushed(page)).toBe(16)
    expect(await count(page, 'updateImageRawData') - updates).toBe(4)
  })
})
