import type { Page } from '@playwright/test'
import { installFakeBridge } from './fake-bridge'
import { ALPHA, FakeT3, pairOnPhone, type FakeMachine } from './fake-t3'
import { expect, Glasses, test } from './glasses'

/** Upstream PR #3, the parts that guard the user: links, uploads, and charts. */

const EVIL = 'http://evil.test'

test.describe('a packed build ignores the dev-only URL hash', () => {
  /** Boots the built app at a URL, with the fake bridge and fake servers, as the Even app would. */
  async function boot(page: Page, path: string) {
    await page.addInitScript(installFakeBridge)
    await page.goto(path)
    const glasses = new Glasses(page)
    await glasses.expectText('body', 'Not connected.', 10_000)
    return glasses
  }

  test('#server and #token do not pair the phone with that server', async ({ page }) => {
    const t3 = await FakeT3.install(page, [ALPHA])
    await boot(page, `/#server=${encodeURIComponent(ALPHA.origin)}&token=STOLEN`)
    await expect(page.getByText('Not connected')).toBeVisible()
    await page.waitForTimeout(1500)
    expect(t3.httpTo(ALPHA.origin)).toEqual([])
    expect(await page.evaluate(() => location.hash)).toContain('token=STOLEN') // not consumed either
  })

  test('#demo and #showcase do not start the demo', async ({ page }) => {
    const glasses = await boot(page, '/#demo&showcase')
    await page.waitForTimeout(1500)
    await glasses.expectText('body', 'Tap to try the demo')
    await expect(page.getByRole('tab')).toHaveCount(0)
  })

  test('#reset does not forget a paired machine', async ({ page }) => {
    await FakeT3.install(page, [ALPHA])
    const glasses = await boot(page, '/')
    await pairOnPhone(page, ALPHA)
    await glasses.expectText('body', 'Alpha chores')
    await page.goto('/#reset&defaults')
    await page.reload()
    await glasses.expectText('body', 'Alpha chores', 10_000)
    await expect(page.getByRole('tab', { name: 'Machines' })).toBeVisible()
  })
})

test.describe('a voice message uploads only to the paired machine', () => {
  for (const [name, uploadPath, ok] of [
    ['a path on the paired origin is used', undefined, true],
    ['a server-supplied "@host" path is refused', '@evil.test/steal', false],
    ['a protocol-relative path is refused', '//evil.test/steal', false],
  ] as const) {
    const machine: FakeMachine = { ...ALPHA, uploadPath }
    test.describe(() => {
      test.use({ servers: { machines: [machine], elsewhere: [EVIL] }, savedSettings: { sendDelay: 0 } })
      test(name, async ({ page, glasses, t3 }) => {
        await pairOnPhone(page, machine)
        await page.getByText('Alpha chores').click()
        await glasses.expectText('head', 'Alpha chores')
        await glasses.expectText('status', 'hold to talk')
        await glasses.record()
        await expect.poll(() => t3.rpcsTo(ALPHA.origin, 'attachments.createUploadUrl').length).toBe(1)
        const dispatched = () => t3.rpcsTo(ALPHA.origin, 'orchestration.dispatchCommand').length
        if (ok) {
          await expect.poll(dispatched).toBe(1)
          expect(t3.httpTo(ALPHA.origin).some(r => r.method === 'POST' && r.path.startsWith('/api/attachments/upload-'))).toBe(true)
        } else {
          await glasses.expectText('status', 'Audio upload was rejected.')
          expect(dispatched()).toBe(0)
        }
        expect(t3.httpTo(EVIL)).toEqual([])
      })
    })
  }
})

test.describe('a chart in a page made by a thread', () => {
  const CHART = '<svg viewBox="0 0 100 40" width="100" height="40"><rect x="0" y="10" width="40" height="30" fill="#fff"/><text x="50" y="20">ok</text></svg>'
  const pageOn = (svg: string): FakeMachine => ({
    ...ALPHA,
    threads: [{ id: 'pg', title: 'Build health', projectId: 'p-api', reply: `Builds are green.\n\n${svg}` }],
  })
  const settings = {
    threadPages: [{ id: 'thread:env-alpha:pg', machineId: 'env-alpha', threadId: 'pg', title: 'Build health', updates: 'manual' }],
    pages: ['pinned', 'thread:env-alpha:pg'],
    startPage: 'thread:env-alpha:pg',
  }

  for (const [name, svg, drawn] of [
    ['a plain drawing is shown as a picture', CHART, true],
    ['an SVG with an event handler is not drawn', CHART.replace('<svg ', '<svg/onload=alert(1) '), false],
    ['an SVG with a tag outside the drawing set is not drawn', CHART.replace('</svg>', '<animate attributeName="x" to="9"/></svg>'), false],
    ['an SVG that refers to another host is not drawn', CHART.replace('</svg>', `<image href="${EVIL}/pixel.png"/></svg>`), false],
  ] as const) {
    test.describe(() => {
      test.use({ servers: { machines: [pageOn(svg)], elsewhere: [EVIL] }, savedSettings: settings })
      test(name, async ({ page, glasses, t3 }) => {
        await pairOnPhone(page, ALPHA)
        await glasses.expectText('head', 'Build health')
        await glasses.expectText('body', 'Builds are green.')
        if (drawn) {
          await expect.poll(() => page.evaluate(() => window.__glasses.images.length)).toBeGreaterThan(0)
        } else {
          await page.waitForTimeout(1500) // longer than a drawing takes when it is allowed
          expect(await page.evaluate(() => window.__glasses.images.length)).toBe(0)
        }
        expect(t3.httpTo(EVIL)).toEqual([])
      })
    })
  }
})
