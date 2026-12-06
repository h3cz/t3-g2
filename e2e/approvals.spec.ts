import { ALPHA, pairOnPhone, type FakeMachine, type FakeT3 } from './fake-t3'
import { expect, test, type Glasses } from './glasses'

/**
 * Upstream PR #3: the dashboard's Allow sends only an exact one-shot allow option. A session-wide
 * approval is never guessed, and a request with no exact allow opens the thread instead.
 */

/** MENU_ALLOW and MENU_DENY in the controller. */
const MENU_ALLOW = 12
const MENU_DENY = 13

const ASKING: FakeMachine = {
  ...ALPHA,
  threads: [
    {
      id: 'exact', title: 'Run the migration', projectId: 'p-api',
      request: {
        requestId: 'req-exact', prompt: 'psql -f migrate.sql',
        options: [{ decision: 'acceptForSession', label: 'Allow for this session' }, { decision: 'accept', label: 'Allow' }, { decision: 'decline', label: 'Deny' }],
      },
    },
    {
      id: 'session-only', title: 'Deploy to staging', projectId: 'p-api',
      request: {
        requestId: 'req-session', prompt: 'make deploy',
        options: [{ decision: 'acceptForSession', label: 'Allow for this session' }, { decision: 'decline', label: 'Deny' }],
      },
    },
  ],
}

test.use({
  servers: { machines: [ASKING] },
  savedSettings: { startPage: 'dashboard' },
})

const responses = (t3: FakeT3) => t3.rpcsTo(ASKING.origin, 'orchestration.dispatchCommand')
  .map(c => c.payload as { type: string; threadId: string; requestId: string; decision?: string })
  .filter(p => p.type === 'runtime-request.respond')

async function onDashboard(glasses: Glasses, page: import('@playwright/test').Page) {
  await pairOnPhone(page, ASKING)
  await glasses.expectText('head', '★ 2 need you')
  await glasses.expectText('selected', 'Run the migration')
}

test('with an exact allow option, tap twice sends that one-shot decision, not the session-wide one', async ({ page, glasses, t3 }) => {
  await onDashboard(glasses, page)
  await glasses.expectText('status', 'tap twice: allow · menu: deny')
  expect(await page.evaluate(() => window.__glasses.menu)).toEqual(expect.arrayContaining(['Allow', 'Deny']))

  await glasses.tap()
  await glasses.expectText('status', 'tap again to allow · swipe: cancel · menu: deny')
  expect(responses(t3)).toHaveLength(0)
  await glasses.tap()
  await glasses.expectText('status', '● allowed: Run the migration')
  expect(responses(t3)).toEqual([expect.objectContaining({ threadId: 'exact', requestId: 'req-exact', decision: 'accept' })])
})

test('Deny from the glasses menu sends the exact deny option', async ({ page, glasses, t3 }) => {
  await onDashboard(glasses, page)
  await glasses.menu(MENU_DENY)
  await glasses.expectText('status', '■ denied: Run the migration')
  expect(responses(t3)).toEqual([expect.objectContaining({ threadId: 'exact', decision: 'decline' })])
})

test('without an exact allow option, nothing is allowed from the dashboard: a tap opens the thread', async ({ page, glasses, t3 }) => {
  await onDashboard(glasses, page)
  await glasses.swipe()
  await glasses.expectText('selected', 'Deploy to staging')
  await glasses.expectText('status', 'tap: open and answer')
  const menu = await page.evaluate(() => window.__glasses.menu)
  expect(menu).toContain('Deny')
  expect(menu).not.toContain('Allow')

  // Even a stray Allow from a stale menu does nothing.
  await glasses.menu(MENU_ALLOW)
  await glasses.tap()
  await glasses.expectText('head', 'Deploy to staging')
  // The thread shows both of the server's own options, for the user to choose deliberately.
  await glasses.tap()
  await glasses.expectText('selected', 'Allow for this session')
  await glasses.expectText('body', '□ Deny')
  expect(responses(t3)).toHaveLength(0)
})
