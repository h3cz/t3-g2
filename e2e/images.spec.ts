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
