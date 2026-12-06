import { deflateSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import { pairOnPhone, type FakeMachine, type FakeT3 } from './fake-t3'
import { expect, test, type Glasses } from './glasses'

/**
 * Generate picture from the glasses: the list menu (or the picture menu) records a spoken brief, a Codex
 * thread is started on the chosen machine with the image prompt, and once its reply links the saved file
 * under generated/, the glasses download it from the paired server and open it in the viewer.
 */

/** List menu id (controller MENU_GENERATE) and the picture menu's Generate picture (MENU_MEDIA 60 + 9). */
const GENERATE = 17
const GENERATE_ON_PICTURE = 69

/** A real PNG, as the agent's image tool would save: a bright ring on black, 3:2 like Codex's 1536x1024. */
function ringPng(w = 192, h = 128): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body))
    return Buffer.concat([len, body, sum])
  }
  const raw = Buffer.alloc((w + 1) * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - w / 2, y - h / 2)
      raw[y * (w + 1) + 1 + x] = Math.abs(d - h / 3) < 6 ? 255 : 0
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 288"><rect x="0" y="0" width="576" height="288" fill="#000"/><circle cx="288" cy="144" r="100" fill="none" stroke="#fff" stroke-width="12"/></svg>'

const machine = (patch: Partial<FakeMachine> = {}): FakeMachine => ({
  origin: 'http://gamma.test',
  environmentId: 'env-gamma',
  label: 'Gamma',
  projects: [{ id: 'p-api', title: 'api' }],
  threads: [{ id: 'g1', title: 'Gamma chores', projectId: 'p-api', reply: 'Done.' }],
  models: ['claudeAgent/opus', 'codex/gpt-img'],
  ...patch,
})

const NAS = machine({ origin: 'http://nas.test', environmentId: 'env-nas', label: 'MysteryBuggy', threads: [] })

function launches(t3: FakeT3, m: FakeMachine) {
  return t3.rpcsTo(m.origin, 'orchestration.launchThread').map(c => c.payload as {
    threadId: string; projectId: string; title: string
    modelSelection: { instanceId: string; model: string }
    initialMessage: { text: string; attachments: Array<{ type: string; mimeType: string }> }
  })
}

/** Generate picture from the list menu: say the brief, tap, then send it now with a swipe. */
async function brief(glasses: Glasses) {
  await glasses.menu(GENERATE)
  await glasses.expectText('head', 'Generate picture')
  await glasses.expectText('body', 'Say what to draw')
  await glasses.speak()
  await glasses.expectText('status', '● REC')
  await glasses.tap()
  await glasses.expectText('status', 'sending in')
  await glasses.swipe()
}

const pushed = (page: Page) => page.evaluate(() => window.__glasses.images.length)

test.describe('one machine', () => {
  const GAMMA = machine()
  test.use({ servers: { machines: [GAMMA] } })

  test('the brief starts a Codex thread with the image prompt; the saved PNG opens in the viewer and zooms', async ({ page, glasses, t3 }) => {
    t3.serveFile('generated/harbor.png', ringPng(), 'image/png')
    t3.answerLaunches(() => 'Here it is.\n\n![harbor](generated/harbor.png)')
    await pairOnPhone(page, GAMMA)
    await glasses.expectText('body', 'Gamma chores')
    await expect.poll(() => page.evaluate(() => window.__glasses.menu)).toContain('Generate picture')

    await brief(glasses)
    await expect.poll(() => launches(t3, GAMMA).length).toBe(1)
    const [launch] = launches(t3, GAMMA)
    expect(launch.modelSelection).toEqual({ instanceId: 'codex', model: 'gpt-img' })
    expect(launch.initialMessage.text).toContain('image_generation')
    expect(launch.initialMessage.text).toContain('./generated/')
    expect(launch.initialMessage.text).toContain('Glasses mode')
    expect(launch.initialMessage.attachments.map(a => a.mimeType)).toEqual(['audio/wav'])

    // The reply's link is signed on the paired server for the new thread's workspace, then downloaded and shown.
    await glasses.expectText('head', '▣ image: harbor', 10_000)
    const signed = t3.rpcsTo(GAMMA.origin, 'assets.createUrl').map(c => c.payload.resource)
    expect(signed).toEqual([{ _tag: 'workspace-file', threadId: launch.threadId, path: 'generated/harbor.png' }])
    await expect.poll(() => pushed(page)).toBeGreaterThan(0)
    expect(t3.httpTo(GAMMA.origin).some(r => r.method === 'GET' && r.path.startsWith('/api/assets/'))).toBe(true)
    await glasses.expectText('side', 'diagram') // Glasses mode: drawn as line art
    await glasses.expectText('side', 'tap: zoom')

    const before = await pushed(page)
    await glasses.tap()
    await expect.poll(() => pushed(page)).toBeGreaterThan(before)
    const top = await page.evaluate(() => Math.min(...window.__glasses.imageContainers.map(c => c.yPosition ?? 0)))
    expect(top).toBeLessThan(20) // zoomed: the whole screen
  })

  test('double tap while it generates stops waiting and goes back to the list', async ({ page, glasses, t3 }) => {
    await pairOnPhone(page, GAMMA) // no answer is set up: the thread never replies
    await glasses.expectText('body', 'Gamma chores')
    await brief(glasses)
    await expect.poll(() => launches(t3, GAMMA).length).toBe(1)
    await glasses.expectText('status', 'generating')
    await glasses.expectText('status', 'double tap: cancel')
    await glasses.doubleTap()
    await glasses.expectText('head', 'Stopped waiting')
    await glasses.expectText('body', 'Gamma chores')
  })

  test('the phone has the Generate picture settings', async ({ page, glasses }) => {
    void glasses
    await pairOnPhone(page, GAMMA)
    await page.getByRole('tab', { name: 'Voice' }).click()
    await expect(page.getByText('Generate picture')).toBeVisible()
    await expect(page.getByText('Glasses mode')).toBeVisible()
  })
})

test.describe('two machines', () => {
  const GAMMA = machine({ models: ['claudeAgent/opus'] })
  test.use({ servers: { machines: [GAMMA, NAS] } })

  test('Auto picks the NAS (MysteryBuggy); an SVG the agent drew instead opens through the safe path', async ({ page, glasses, t3 }) => {
    t3.serveFile('generated/ring.svg', Buffer.from(SVG), 'image/svg+xml')
    t3.answerLaunches(() => '![ring](generated/ring.svg)')
    await pairOnPhone(page, GAMMA)
    await glasses.expectText('body', 'Gamma chores')
    await pairOnPhone(page, NAS)
    // Connect only starts the pairing; Auto chooses among the machines paired when the brief starts. NAS has
    // no threads, so the glasses list does not change: wait for the phone to show it live with operate access
    // ("Read-only" would be appended otherwise), or the brief races the pairing and goes to Gamma.
    await expect(page.getByText('nas.test · Connected', { exact: true })).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.__glasses.menu)).toContain('Generate picture')

    await brief(glasses)
    await expect.poll(() => launches(t3, NAS).length).toBe(1)
    expect(launches(t3, GAMMA)).toHaveLength(0)
    expect(launches(t3, NAS)[0].modelSelection.instanceId).toBe('codex')
    await glasses.expectText('head', '▣ image: ring', 10_000)
    await expect.poll(() => pushed(page)).toBeGreaterThan(0)
  })
})

test.describe('from a picture', () => {
  const PIC = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 240" width="480" height="240"><rect x="0" y="0" width="480" height="240" fill="#000"/><rect x="40" y="40" width="400" height="160" fill="none" stroke="#fff" stroke-width="8"/></svg>'
  const GAMMA = machine({ threads: [{ id: 'g1', title: 'Gamma charts', projectId: 'p-api', reply: `Chart.\n\n![build chart](data:image/svg+xml;base64,${Buffer.from(PIC).toString('base64')})` }] })
  test.use({ servers: { machines: [GAMMA] } })

  test('the picture menu offers it; the new picture is made in the same project and opens', async ({ page, glasses, t3 }) => {
    t3.serveFile('generated/redo.png', ringPng(), 'image/png')
    t3.answerLaunches(() => '![redo](generated/redo.png)')
    await pairOnPhone(page, GAMMA)
    await glasses.expectText('body', 'Gamma charts')
    await glasses.swipe()
    await glasses.expectText('selected', 'Gamma charts')
    await glasses.tap()
    await glasses.expectText('body', '▣ image: build chart')
    await glasses.tap()
    await glasses.expectText('head', '▣ image: build chart')
    await expect.poll(() => page.evaluate(() => window.__glasses.menu)).toContain('Generate picture')

    await glasses.menu(GENERATE_ON_PICTURE)
    await glasses.expectText('head', 'Generate picture')
    await glasses.speak()
    await glasses.tap()
    await glasses.expectText('status', 'sending in')
    await glasses.swipe()
    await expect.poll(() => launches(t3, GAMMA).length).toBe(1)
    expect(launches(t3, GAMMA)[0].projectId).toBe('p-api')
    await glasses.expectText('head', '▣ image: redo', 10_000)
    await glasses.doubleTap()
    await glasses.expectText('body', '▣ image: build chart') // back in the thread the picture came from
  })
})
