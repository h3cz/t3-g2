import { expect, test } from './glasses'

test('a tap on the glasses starts the demo and lists the pinned threads', async ({ page, glasses }) => {
  await glasses.tap()
  await glasses.expectText('head', '★ 2 need you')
  await glasses.expectText('body', 'Migrate billing to v2 API')
  await glasses.expectText('body', 'Release notes for 2.4')
  // New thread is always first and starts selected.
  await glasses.expectText('selected', '+ New thread')
  await expect(page.getByText('Connected', { exact: true })).toBeVisible()
})

test('a swipe moves the selection down the list', async ({ glasses }) => {
  await glasses.tap()
  await glasses.expectText('selected', '+ New thread')
  await glasses.swipe()
  await glasses.expectText('selected', 'Migrate billing to v2 API')
  expect(await glasses.text('selected')).not.toContain('+ New thread')
})

test('a thread opened from the phone shows on the glasses, and double tap goes back', async ({ page, glasses }) => {
  await page.getByText('Try the demo').click()
  await page.getByText('Release notes for 2.4').click()
  await glasses.expectText('head', 'Release notes for 2.4')
  await glasses.expectText('body', 'Draft release notes for 2.4 from the merged PRs.')
  await glasses.expectText('status', 'hold to talk')
  await glasses.doubleTap()
  await glasses.expectText('head', 'need you')
  await glasses.expectText('body', 'Release notes for 2.4')
})
