import { ALPHA, pairOnPhone, type FakeMachine, type FakeT3 } from './fake-t3'
import { expect, test } from './glasses'

/**
 * Smart quick replies: the thread menu on the glasses suggests answers to the agent's last message, and
 * picking one sends it through the normal send path to the paired machine.
 */

/** MENU_SMART, MENU_QUICK and MENU_REPLY_MODE in the controller. */
const MENU_SMART = 50
const MENU_QUICK = 40
const MENU_REPLY_MODE = 45

const THEMES: FakeMachine = {
  ...ALPHA,
  threads: [
    { id: 'themes', title: 'Theme the app', projectId: 'p-web', reply: 'I can theme either side.\n\nThemes: glasses look, phone colours, or both?' },
    { id: 'pr', title: 'Open the PR', projectId: 'p-web', reply: 'All checks are green. Want me to open a PR?' },
    { id: 'done', title: 'Finished work', projectId: 'p-web', reply: 'Done. The build is green and the branch is pushed.' },
  ],
}

test.use({ servers: { machines: [THEMES] } })

const sentTexts = (t3: FakeT3) => t3.rpcsTo(THEMES.origin, 'orchestration.dispatchCommand')
  .map(c => c.payload as { type: string; threadId: string; text?: string })
  .filter(p => p.type === 'message.dispatch')
const menu = (page: import('@playwright/test').Page) => page.evaluate(() => window.__glasses.menu)

test('a choice question offers each alternative; picking one sends it to the thread', async ({ page, glasses, t3 }) => {
  await pairOnPhone(page, THEMES)
  await page.getByText('Theme the app').click()
  await glasses.expectText('head', 'Theme the app')
  await glasses.expectText('body', 'or both?')

  await expect.poll(() => menu(page)).toEqual(expect.arrayContaining(['▷ Glasses look', '▷ Phone colours', '▷ Both']))
  const items = await menu(page)
  expect(items.length).toBeLessThanOrEqual(10)
  // Suggestions come before the fixed replies, which are all still there.
  expect(items.indexOf('▷ Both')).toBeLessThan(items.indexOf('Continue'))
  expect(items).toEqual(expect.arrayContaining(['Continue', 'Ship it', 'Explain briefly', 'Stop and summarize']))
  for (const item of items) expect(Buffer.byteLength(item, 'utf8')).toBeLessThanOrEqual(32)

  await glasses.menu(MENU_SMART + 2)
  await glasses.expectText('status', '● sent: Both')
  // What is sent keeps the agent's own words; only the menu label is capitalised.
  expect(sentTexts(t3)).toEqual([expect.objectContaining({ threadId: 'themes', text: 'both' })])
})

test('an offer gives "Yes, do it" and "No"; the sent text can say more than the label', async ({ page, glasses, t3 }) => {
  await pairOnPhone(page, THEMES)
  await page.getByText('Open the PR').click()
  await glasses.expectText('head', 'Open the PR')
  await expect.poll(() => menu(page)).toEqual(expect.arrayContaining(['▷ Yes, do it', '▷ No']))

  await glasses.menu(MENU_SMART + 1)
  await glasses.expectText('status', '● sent: No')
  expect(sentTexts(t3)).toEqual([expect.objectContaining({ threadId: 'pr', text: "No, don't do that." })])
})

test('with nothing to answer, only the fixed quick replies show, and they still send', async ({ page, glasses, t3 }) => {
  await pairOnPhone(page, THEMES)
  await page.getByText('Finished work').click()
  await glasses.expectText('head', 'Finished work')
  await glasses.expectText('body', 'branch is pushed')
  await expect.poll(() => menu(page)).toContain('Continue')
  expect((await menu(page)).some(item => item.startsWith('▷'))).toBe(false)

  await glasses.menu(MENU_QUICK)
  await glasses.expectText('status', '● sent: Continue')
  expect(sentTexts(t3)).toEqual([expect.objectContaining({ threadId: 'done', text: 'Continue' })])
})

test('a newer reply replaces the suggestions on the glasses; a pick sends the newer answer', async ({ page, glasses, t3 }) => {
  await pairOnPhone(page, THEMES)
  await page.getByText('Open the PR').click()
  await glasses.expectText('head', 'Open the PR')
  await expect.poll(() => menu(page)).toEqual(expect.arrayContaining(['▷ Yes, do it', '▷ No']))

  await expect.poll(() => t3.watching(THEMES.origin, 'pr')).toBe(true)
  t3.pushMessage(THEMES.origin, 'pr', { id: 'pr-u2', role: 'user', text: 'which branch?' })
  t3.pushMessage(THEMES.origin, 'pr', { id: 'pr-m2', role: 'assistant', text: 'Should I target main or the release branch?' })
  await glasses.expectText('body', 'the release branch?')
  await expect.poll(() => menu(page)).toEqual(expect.arrayContaining(['▷ Target main', '▷ The release branch']))
  const items = await menu(page)
  expect(items.some(item => item.includes('Yes, do it'))).toBe(false)

  await glasses.menu(MENU_SMART + 1)
  await glasses.expectText('status', '● sent: The release branch')
  expect(sentTexts(t3)).toEqual([expect.objectContaining({ threadId: 'pr', text: 'the release branch' })])
})

test.describe('which replies show', () => {
  const modeOnPhone = (page: import('@playwright/test').Page) => page.getByRole('radiogroup', { name: 'Quick replies to show' })

  test('Smart only from the phone leaves just the suggestions; the glasses switch cycles on and the phone follows', async ({ page, glasses, t3 }) => {
    await pairOnPhone(page, THEMES)
    await page.getByText('Theme the app').click()
    await glasses.expectText('head', 'Theme the app')
    await expect.poll(() => menu(page)).toEqual(expect.arrayContaining(['▷ Both', 'Continue', 'Replies: Both']))
    expect((await menu(page)).at(-1)).toBe('Replies: Both')

    await page.getByRole('tab', { name: 'Voice' }).click()
    await expect(modeOnPhone(page).getByRole('radio', { name: 'Both' })).toHaveAttribute('aria-checked', 'true')
    await modeOnPhone(page).getByRole('radio', { name: 'Smart only' }).click()
    await expect.poll(() => menu(page)).toContain('Replies: Smart only')
    const smart = await menu(page)
    expect(smart).toEqual(expect.arrayContaining(['▷ Glasses look', '▷ Phone colours', '▷ Both']))
    expect(smart).not.toContain('Continue')

    // On the glasses: Smart only -> Default only. The suggestions go, the fixed replies come back and still send.
    await glasses.menu(MENU_REPLY_MODE)
    await glasses.expectText('status', 'Quick replies: Default only')
    await expect.poll(() => menu(page)).toContain('Replies: Default only')
    const fixed = await menu(page)
    expect(fixed.some(item => item.startsWith('▷'))).toBe(false)
    expect(fixed).toEqual(expect.arrayContaining(['Continue', 'Ship it', 'Explain briefly', 'Stop and summarize']))
    await expect(modeOnPhone(page).getByRole('radio', { name: 'Default only' })).toHaveAttribute('aria-checked', 'true')
    for (const item of fixed) expect(Buffer.byteLength(item, 'utf8')).toBeLessThanOrEqual(32)
    expect(fixed.length).toBeLessThanOrEqual(10)

    await glasses.menu(MENU_QUICK)
    await glasses.expectText('status', '● sent: Continue')
    expect(sentTexts(t3)).toEqual([expect.objectContaining({ threadId: 'themes', text: 'Continue' })])

    // And on round to Both; the choice is kept across a reload.
    await glasses.menu(MENU_REPLY_MODE)
    await expect.poll(() => menu(page)).toContain('Replies: Both')
    await page.reload()
    await page.getByRole('tab', { name: 'Voice' }).click()
    await expect(modeOnPhone(page).getByRole('radio', { name: 'Both' })).toHaveAttribute('aria-checked', 'true')
  })

  test('Smart only with nothing to answer falls back to the fixed replies', async ({ page, glasses, t3 }) => {
    await pairOnPhone(page, THEMES)
    await page.getByRole('tab', { name: 'Voice' }).click()
    await modeOnPhone(page).getByRole('radio', { name: 'Smart only' }).click()
    await page.getByRole('tab', { name: 'Threads' }).click()
    await page.getByText('Finished work').click()
    await glasses.expectText('head', 'Finished work')
    await glasses.expectText('body', 'branch is pushed')
    await expect.poll(() => menu(page)).toContain('Replies: Smart only')
    const items = await menu(page)
    expect(items.some(item => item.startsWith('▷'))).toBe(false)
    expect(items).toEqual(expect.arrayContaining(['Continue', 'Ship it', 'Explain briefly', 'Stop and summarize']))

    await glasses.menu(MENU_QUICK + 1)
    await glasses.expectText('status', '● sent: Ship it')
    expect(sentTexts(t3)).toEqual([expect.objectContaining({ threadId: 'done', text: 'Ship it' })])
  })
})
