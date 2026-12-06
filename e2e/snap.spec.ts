import { ALPHA, pairOnPhone, type FakeT3 } from './fake-t3'
import { expect, test, type Glasses } from './glasses'

/** Snap & Ask: a photo from the phone camera and a spoken question, sent together to the paired machine. */
test.use({ servers: { machines: [ALPHA] } })

const MENU_SNAP = 16

/** Width and height from a JPEG's start-of-frame marker. */
function jpegSize(bytes: Buffer): { w: number; h: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let at = 2
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]
    const length = bytes.readUInt16BE(at + 2)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: bytes.readUInt16BE(at + 5), w: bytes.readUInt16BE(at + 7) }
    }
    at += 2 + length
  }
  return null
}

async function openAlphaThread(page: import('@playwright/test').Page, glasses: Glasses) {
  await pairOnPhone(page, ALPHA)
  await glasses.expectText('body', 'Alpha chores')
  // On the glasses: + New thread is selected after pairing; the thread is the next row.
  await glasses.expectText('selected', '+ New thread')
  await glasses.swipe()
  await glasses.expectText('selected', 'Alpha chores')
  await glasses.tap()
  await glasses.expectText('head', 'Alpha chores')
}

function dispatched(t3: FakeT3) {
  return t3.rpcsTo(ALPHA.origin, 'orchestration.dispatchCommand').map(c => c.payload as { type: string; text: string; attachments: Array<{ type: string; id: string; mimeType: string; sizeBytes: number }> })
}

test('Snap & Ask sends the downscaled photo and the voice WAV together to the thread', async ({ page, glasses, t3 }) => {
  await openAlphaThread(page, glasses)
  await expect.poll(() => page.evaluate(() => window.__glasses.menu)).toContain('Snap & Ask')

  await glasses.menu(MENU_SNAP)
  // The photo is taken; the question records hands-free.
  await glasses.speak()
  await glasses.expectText('status', /📷 ● REC/)
  await glasses.tap()
  await glasses.expectText('status', '📷 photo + voice sending in')
  await glasses.swipe() // send now

  await expect.poll(() => dispatched(t3).length).toBe(1)
  const [message] = dispatched(t3)
  expect(message.type).toBe('message.dispatch')
  expect(message.text).toContain('photo')
  expect(message.attachments.map(a => [a.type, a.mimeType])).toEqual([['image', 'image/jpeg'], ['file', 'audio/wav']])

  // The upload URLs were asked for as an image and a file, at the sizes uploaded.
  const created = t3.rpcsTo(ALPHA.origin, 'attachments.createUploadUrl').map(c => c.payload)
  expect(created.map(c => c.type).sort()).toEqual(['file', 'image'])
  // Only to the paired machine, and the photo went up downscaled on the phone: 1600 px on its longest side.
  expect(t3.uploads).toHaveLength(2)
  expect(t3.uploads.every(u => u.origin === ALPHA.origin)).toBe(true)
  const photo = t3.uploads.map(u => ({ size: jpegSize(u.bytes), bytes: u.bytes.length })).find(u => u.size)
  expect(photo?.size).toEqual({ w: 1600, h: 1200 })
  expect(photo!.bytes).toBe(message.attachments[0].sizeBytes)
  await glasses.expectText('status', '📷 photo +')
})

test('when the camera returns nothing (as in the simulator) the glasses say so and nothing is recorded or sent', async ({ page, glasses, t3 }) => {
  await openAlphaThread(page, glasses)
  await page.evaluate(() => { window.__glasses.camera = 'none' })
  await glasses.menu(MENU_SNAP)
  await glasses.expectText('status', 'No photo returned.')
  await glasses.speak()
  await glasses.tap()
  await page.waitForTimeout(500)
  expect(dispatched(t3)).toHaveLength(0)
  expect(t3.uploads).toHaveLength(0)
})

test('from + New thread, the launch carries the photo and the voice in its first message', async ({ page, glasses, t3 }) => {
  await pairOnPhone(page, ALPHA)
  await glasses.expectText('selected', '+ New thread')
  await glasses.tap()
  await glasses.expectText('head', '+ New thread')
  await expect.poll(() => page.evaluate(() => window.__glasses.menu)).toContain('Snap & Ask')
  await glasses.menu(MENU_SNAP)
  await glasses.speak()
  await glasses.expectText('status', /📷 ● REC/)
  await glasses.tap()
  await glasses.swipe()
  await expect.poll(() => t3.rpcsTo(ALPHA.origin, 'orchestration.launchThread').length).toBe(1)
  const launch = t3.rpcsTo(ALPHA.origin, 'orchestration.launchThread')[0].payload as { initialMessage: { text: string; attachments: Array<{ type: string; mimeType: string }> } }
  expect(launch.initialMessage.attachments.map(a => [a.type, a.mimeType])).toEqual([['image', 'image/jpeg'], ['file', 'audio/wav']])
  expect(launch.initialMessage.text).toContain('photo')
})
