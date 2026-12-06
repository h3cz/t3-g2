import { test as base, expect, type Page } from '@playwright/test'
import { installFakeBridge } from './fake-bridge'
import { FakeT3, type FakeMachine } from './fake-t3'

/** OsEventTypeList values from the Even SDK, as the glasses send them. */
const SCROLL_TOP = 1
const SCROLL_BOTTOM = 2
const DOUBLE_CLICK = 3
const FOREGROUND_ENTER = 4
const FOREGROUND_EXIT = 5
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
  swipeUp() { return this.send('textEvent', { eventType: SCROLL_TOP }) }
  doubleTap() { return this.send('sysEvent', { eventType: DOUBLE_CLICK }) }
  longPress() { return this.send('sysEvent', { eventType: LONG_PRESS }) }
  release() { return this.send('sysEvent', { eventType: LONG_PRESS_RELEASE }) }
  /** Another app (the phone's camera, a notification) takes the foreground, then gives it back. */
  foregroundExit() { return this.send('sysEvent', { eventType: FOREGROUND_EXIT }) }
  foregroundEnter() { return this.send('sysEvent', { eventType: FOREGROUND_ENTER }) }
  speak() { return this.send('audioEvent', { audioPcm: SPEECH }) }
  /** An item chosen from the glasses' own menu (tap, then hold). */
  menu(itemID: number) { return this.send('menuItemClickEvent', { itemID }) }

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
export const test = base.extend<{
  glasses: Glasses
  fakeClock: boolean
  /**
   * Fake T3 servers routed before the app loads (pair them with pairOnPhone), and origins the app
   * must never contact (recorded and refused). An object, because Playwright reads an array option
   * as a [value, options] pair.
   */
  servers: { machines: FakeMachine[]; elsewhere?: string[] }
  /** Saved settings the app finds on first launch, as if set earlier on the phone. */
  savedSettings: Record<string, unknown> | null
  t3: FakeT3
}>({
  /** Install Playwright's fake clock before the app boots, so a test can drive timers with page.clock. */
  fakeClock: [false, { option: true }],
  servers: [{ machines: [] }, { option: true }],
  savedSettings: [null, { option: true }],
  t3: async ({ page, servers }, use) => {
    await use(await FakeT3.install(page, servers.machines, servers.elsewhere))
  },
  glasses: async ({ page, fakeClock, savedSettings, t3 }, use) => {
    void t3 // routes first, then the app
    if (fakeClock) await page.clock.install()
    await page.addInitScript(installFakeBridge)
    if (savedSettings) {
      await page.addInitScript(settings => { window.__glasses.storage['t3g2.settings'] = settings }, JSON.stringify(savedSettings))
    }
    await page.goto('/')
    const glasses = new Glasses(page)
    await glasses.expectText('body', 'Tap to try the demo', 10_000)
    await use(glasses)
  },
})

export { expect }
