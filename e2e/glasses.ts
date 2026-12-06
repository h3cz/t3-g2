import { test as base, expect, type Page } from '@playwright/test'
import { installFakeBridge } from './fake-bridge'

/** OsEventTypeList values from the Even SDK, as the glasses send them. */
const SCROLL_BOTTOM = 2
const DOUBLE_CLICK = 3
const LONG_PRESS = 9
const LONG_PRESS_RELEASE = 10

/** One second of a loud tone at 16 kHz, 16-bit little-endian: audible speech as far as the recorder checks. */
const SPEECH = (() => {
  const bytes: number[] = []
  for (let i = 0; i < 16_000; i++) {
    const s = Math.round(8000 * Math.sin(i / 8)) & 0xffff
    bytes.push(s & 0xff, s >> 8)
  }
  return bytes
})()

/** Drives the glasses through the fake bridge and reads back what they show. */
export class Glasses {
  constructor(private page: Page) {}

  private send(type: string, jsonData: Record<string, unknown>) {
    return this.page.evaluate(([type, jsonData]) => {
      window._listenEvenAppMessage!({ type: 'listen_even_app_data', method: 'evenHubEvent', data: { type, jsonData } })
    }, [type, jsonData] as const)
  }

  /** A tap arrives as a text event whose eventType (CLICK, 0) is omitted on the wire. */
  tap() { return this.send('textEvent', {}) }
  swipe() { return this.send('textEvent', { eventType: SCROLL_BOTTOM }) }
  doubleTap() { return this.send('sysEvent', { eventType: DOUBLE_CLICK }) }
  longPress() { return this.send('sysEvent', { eventType: LONG_PRESS }) }
  release() { return this.send('sysEvent', { eventType: LONG_PRESS_RELEASE }) }
  speak() { return this.send('audioEvent', { audioPcm: SPEECH }) }

  /** Hold, speak, release: the voice-send countdown starts. */
  async record() {
    await this.longPress()
    await this.speak()
    await this.release()
  }

  /** What one text container shows now ('head', 'body', 'status', 'selected', ...). */
  text(container: string) {
    return this.page.evaluate(name => window.__glasses.text[name] ?? '', container)
  }

  /** Waits until a container's text contains (or matches) the expectation. */
  async expectText(container: string, expected: string | RegExp, timeout = 5000) {
    await expect.poll(() => this.text(container), { timeout, message: `glasses "${container}"` })
      .toEqual(typeof expected === 'string' ? expect.stringContaining(expected) : expect.stringMatching(expected))
  }

  /** Bridge method names called so far. */
  calls() {
    return this.page.evaluate(() => window.__glasses.calls.map(c => c.method))
  }
}

/** A page with the fake Even bridge installed before the app boots, opened on the built app. */
export const test = base.extend<{ glasses: Glasses; fakeClock: boolean }>({
  /** Install Playwright's fake clock before the app boots, so a test can drive timers with page.clock. */
  fakeClock: [false, { option: true }],
  glasses: async ({ page, fakeClock }, use) => {
    if (fakeClock) await page.clock.install()
    await page.addInitScript(installFakeBridge)
    await page.goto('/')
    const glasses = new Glasses(page)
    await glasses.expectText('body', 'Tap to try the demo', 10_000)
    await use(glasses)
  },
})

export { expect }
