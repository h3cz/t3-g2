import type { Page } from '@playwright/test'
import { pairOnPhone, type FakeMachine, type FakeT3 } from './fake-t3'
import { expect, test, type Glasses } from './glasses'

/**
 * Asking about a picture from the glasses: the picture menu's Ask about it, Read text and Ask council
 * start threads on the picture's machine and show their answers, with Zoom to for the regions they name.
 */

/** Picture menu ids (mediaMenu.ts): MENU_MEDIA 60 + the item's place. */
const ASK = 66
const READ = 67
const COUNCIL = 68
/** Answer view: Zoom to the first region (controller MENU_ASK_ZOOM). */
const ZOOM_TO = 80

/** A picture the agent put in its reply as a data URI: a light frame and a label on black. */
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 240" width="480" height="240"><rect x="0" y="0" width="480" height="240" fill="#000"/><rect x="20" y="20" width="440" height="200" fill="none" stroke="#fff" stroke-width="6"/><rect x="60" y="60" width="160" height="120" fill="#fff"/><text x="260" y="130" fill="#fff" font-size="40">May</text></svg>'
const REPLY = `Here is the chart.\n\n![build chart](data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')})`
const TRAILER = '```glasses-json\n{"regions":[{"label":"May spike","box":[0.5,0.1,0.4,0.6]},{"label":"legend","box":[0.05,0.2,0.4,0.6]}]}\n```'

const machine = (patch: Partial<FakeMachine> = {}): FakeMachine => ({
  origin: 'http://gamma.test',
  environmentId: 'env-gamma',
  label: 'Gamma',
  projects: [{ id: 'p-api', title: 'api' }],
  threads: [{ id: 'g1', title: 'Gamma charts', projectId: 'p-api', reply: REPLY }],
  models: ['claudeAgent/opus'],
  ...patch,
})

const menu = (page: Page) => page.evaluate(() => window.__glasses.menu)

/** Pairs the machine, opens its thread and the picture in it. */
async function openPicture(page: Page, glasses: Glasses, m: FakeMachine) {
  await pairOnPhone(page, m)
  await glasses.expectText('body', 'Gamma charts')
  await glasses.expectText('selected', '+ New thread')
  await glasses.swipe()
  await glasses.expectText('selected', 'Gamma charts')
  await glasses.tap()
  await glasses.expectText('body', '▣ image: build chart')
  await glasses.tap()
  await glasses.expectText('head', '▣ image: build chart')
  await expect.poll(() => page.evaluate(() => window.__glasses.images.length)).toBeGreaterThan(0)
}

function launches(t3: FakeT3, m: FakeMachine) {
  return t3.rpcsTo(m.origin, 'orchestration.launchThread').map(c => c.payload as {
    projectId: string; title: string
    modelSelection: { instanceId: string; model: string }
    initialMessage: { text: string; attachments: Array<{ type: string; mimeType: string; name: string }> }
  })
}

test.describe('one agent', () => {
  const GAMMA = machine()
  test.use({ servers: { machines: [GAMMA] } })

  test('Ask about it: a spoken question goes with the picture to a new thread; the answer shows, and Zoom to jumps there', async ({ page, glasses, t3 }) => {
    t3.answerLaunches(() => `Build time doubled in May.\nThe legend is on the left.\n\n${TRAILER}`)
    await openPicture(page, glasses, GAMMA)
    await expect.poll(() => menu(page)).toEqual(expect.arrayContaining(['Ask about it', 'Read text']))
    expect(await menu(page)).not.toContain('Ask council (A/B)')

    await glasses.menu(ASK)
    await glasses.expectText('head', 'Ask: build chart')
    await glasses.speak()
    await glasses.expectText('status', '● REC')
    await glasses.tap()
    await glasses.expectText('status', 'sending in')
    await glasses.swipe() // send now

    await expect.poll(() => launches(t3, GAMMA).length).toBe(1)
    const [launch] = launches(t3, GAMMA)
    expect(launch.projectId).toBe('p-api') // the project of the thread the picture is in
    expect(launch.initialMessage.text).toContain('My spoken question (the attached WAV) is about a picture')
    expect(launch.initialMessage.text).toContain('glasses-json')
    // The picture (a data URI, so not a file on the machine) goes first, then the question.
    expect(launch.initialMessage.attachments.map(a => [a.type, a.mimeType])).toEqual([['file', 'image/svg+xml'], ['file', 'audio/wav']])
    expect(t3.rpcsTo(GAMMA.origin, 'orchestration.dispatchCommand')).toHaveLength(0) // the picture's own thread is left alone

    await glasses.expectText('body', 'Build time doubled in May.', 10_000)
    await glasses.expectText('body', '2 regions')
    expect(await glasses.text('body')).not.toContain('glasses-json')
    await expect.poll(() => menu(page)).toEqual(['Zoom to: May spike', 'Zoom to: legend', 'Back to picture'])

    const pushed = await page.evaluate(() => window.__glasses.images.length)
    await glasses.menu(ZOOM_TO)
    await expect.poll(() => page.evaluate(() => window.__glasses.images.length)).toBeGreaterThan(pushed)
    await expect.poll(() => menu(page)).toContain('Show answer')
    // Zoomed to a region: the picture takes the whole screen, from the top row.
    const top = await page.evaluate(() => Math.min(...window.__glasses.imageContainers.map(c => c.yPosition ?? 0)))
    expect(top).toBeLessThan(20)
  })

  test('Read text sends at once with a transcription prompt; double tap while waiting cancels', async ({ page, glasses, t3 }) => {
    await openPicture(page, glasses, GAMMA) // no answer is set up: the thread never replies
    await glasses.menu(READ)
    await glasses.expectText('head', 'Read text: build chart')
    await expect.poll(() => launches(t3, GAMMA).length).toBe(1)
    const [launch] = launches(t3, GAMMA)
    expect(launch.initialMessage.text).toContain('Transcribe the readable text')
    expect(launch.initialMessage.attachments.map(a => a.mimeType)).toEqual(['image/svg+xml'])
    await glasses.expectText('status', 'waiting for the answer')
    await glasses.expectText('status', 'double tap: cancel')

    await glasses.doubleTap()
    await glasses.expectText('head', 'Stopped waiting')
    await glasses.expectText('head', '▣ image: build chart', 8000)
  })
})

test.describe('council', () => {
  const COUNCIL_MACHINE = machine({ models: ['claudeAgent/opus', 'codex/gpt-6'] })
  test.use({ servers: { machines: [COUNCIL_MACHINE] } })

  test('Ask council asks a Claude and a Codex thread and shows answers A and B', async ({ page, glasses, t3 }) => {
    t3.answerLaunches(launch => ((launch.modelSelection as { instanceId: string }).instanceId === 'codex' ? 'B: the spike is a cache miss.' : `A: build time doubled.\n\n${TRAILER}`))
    await openPicture(page, glasses, COUNCIL_MACHINE)
    await expect.poll(() => menu(page)).toContain('Ask council (A/B)')

    await glasses.menu(COUNCIL)
    await glasses.expectText('body', 'A · Claude and B · Codex')
    await glasses.speak()
    await glasses.tap()
    await glasses.expectText('status', 'sending in')
    await glasses.swipe()

    await expect.poll(() => launches(t3, COUNCIL_MACHINE).length).toBe(2)
    expect(launches(t3, COUNCIL_MACHINE).map(l => l.modelSelection.instanceId).sort()).toEqual(['claudeAgent', 'codex'])
    await glasses.expectText('body', '── A · Claude ──', 10_000)
    await glasses.expectText('body', 'A: build time doubled.')
    await glasses.expectText('body', '── B · Codex ──')
    await glasses.expectText('body', 'B: the spike is a cache miss.')
    await expect.poll(() => menu(page)).toContain('Zoom to: A: May spike')
  })
})

test.describe('read-only pairing', () => {
  const READ_ONLY = machine({ scope: 'orchestration:read' })
  test.use({ servers: { machines: [READ_ONLY] } })

  test('asking needs operate access: a clear message, and nothing is started', async ({ page, glasses, t3 }) => {
    await openPicture(page, glasses, READ_ONLY)
    await glasses.menu(READ)
    await glasses.expectText('body', 'orchestration:operate')
    expect(launches(t3, READ_ONLY)).toHaveLength(0)
    await glasses.doubleTap()
    await glasses.expectText('head', '▣ image: build chart')
  })
})

test('in the demo, Read text on the chart gets the demo agent\'s answer', async ({ glasses, page }) => {
  await page.getByText('Try the demo').click()
  await page.getByText('Why did CI get slow?').click()
  await glasses.expectText('body', '▣ image: ci-build-times.png')
  await glasses.tap()
  await glasses.expectText('head', '▣ image: ci-build-times.png')
  await glasses.menu(READ)
  await glasses.expectText('head', 'Read text: ci-build-times.png')
  await glasses.expectText('body', 'New thread started in demo mode', 15_000)
  await glasses.doubleTap()
  await glasses.expectText('head', '▣ image: ci-build-times.png')
})
