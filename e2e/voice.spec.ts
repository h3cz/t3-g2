import { expect, test } from './glasses'

/** Default "Time to cancel" is 3 s. */
const SEND_DELAY_MS = 3000

test.describe('voice send countdown', () => {
  test.beforeEach(async ({ page, glasses }) => {
    await page.getByText('Try the demo').click()
    await page.getByText('Release notes for 2.4').click()
    await glasses.expectText('head', 'Release notes for 2.4')
    await glasses.expectText('status', 'hold to talk')
  })

  test('left alone, the countdown sends the message', async ({ glasses }) => {
    await glasses.record()
    await glasses.expectText('status', 'sending in')
    expect(await glasses.calls()).toContain('audioControl')
    // Demo mode echoes a sent voice message into the thread.
    await glasses.expectText('body', '(voice message)', SEND_DELAY_MS + 5000)
  })

  test('tap, then hold cancels: nothing is sent, even after the countdown would have ended', async ({ page, glasses }) => {
    await glasses.record()
    await glasses.expectText('status', 'sending in')
    await glasses.tap()
    await glasses.expectText('status', '● waiting · swipe: send · hold: cancel')
    await page.waitForTimeout(SEND_DELAY_MS + 1000) // past the original deadline
    expect(await glasses.text('body')).not.toContain('(voice message)')
    await glasses.longPress()
    await glasses.expectText('status', 'Cancelled. Nothing was sent.')
    await page.waitForTimeout(SEND_DELAY_MS)
    expect(await glasses.text('body')).not.toContain('(voice message)')
    await expect(page.getByText('(voice message)')).toHaveCount(0)
  })
})
