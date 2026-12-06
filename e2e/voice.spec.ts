import type { Page } from '@playwright/test'
import { expect, test } from './glasses'

/** Default "Time to cancel" is 3 s. */
const SEND_DELAY_MS = 3000
const SENT = '(voice message)'

// The countdown is a real timer in the app; drive it with Playwright's fake clock so the tests never
// race wall-clock time on a slow CI runner.
test.use({ fakeClock: true })

/** Stop the page's clock where it is: from here on, time only moves when a test runs it forward. */
async function freezeClock(page: Page) {
  const now = await page.evaluate(() => Date.now())
  await page.clock.pauseAt(now + 1000) // a little ahead, so real time cannot overtake it
}

test.describe('voice send countdown', () => {
  test.beforeEach(async ({ page, glasses }) => {
    await page.getByText('Try the demo').click()
    await page.getByText('Release notes for 2.4').click()
    await glasses.expectText('head', 'Release notes for 2.4')
    await glasses.expectText('status', 'hold to talk')
    await freezeClock(page)
  })

  test('left alone, the countdown sends the message when it expires', async ({ page, glasses }) => {
    await glasses.record()
    await glasses.expectText('status', 'sending in')
    expect(await glasses.calls()).toContain('audioControl')

    await page.clock.runFor(SEND_DELAY_MS - 500)
    expect(await glasses.text('body')).not.toContain(SENT)

    await page.clock.runFor(1000)
    // Demo mode echoes a sent voice message into the thread.
    await glasses.expectText('body', SENT)
  })

  test('tap, then hold cancels: nothing is sent, even after the countdown would have ended', async ({ page, glasses }) => {
    await glasses.record()
    await glasses.expectText('status', 'sending in')
    await page.clock.runFor(SEND_DELAY_MS - 1000)
    expect(await glasses.text('body')).not.toContain(SENT)

    await glasses.tap()
    await glasses.expectText('status', '● waiting · swipe: send · hold: cancel')
    await page.clock.runFor(SEND_DELAY_MS + 1000) // well past the original deadline
    expect(await glasses.text('body')).not.toContain(SENT)

    await glasses.longPress()
    await glasses.expectText('status', 'Cancelled. Nothing was sent.')
    await page.clock.runFor(SEND_DELAY_MS * 2)
    expect(await glasses.text('body')).not.toContain(SENT)
    await expect(page.getByText(SENT)).toHaveCount(0)
  })
})
