import { expect, test } from './glasses'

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
  expect(await menu()).toEqual(['● Auto (diagram)', 'Diagram', 'Screenshot', 'Photo', 'Invert: off'])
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
