import type { Page } from '@playwright/test'
import { ALPHA, BETA, pairOnPhone, type FakeT3 } from './fake-t3'
import { expect, test, type Glasses } from './glasses'

/**
 * Upstream PR #4: the New thread screen picks the machine and the project on the glasses, saving the
 * choice like the phone's pickers. The fork's adaptation: nothing on that screen changes while a
 * voice send is held or in flight, and the project and model are checked against the chosen machine.
 */
test.use({ servers: { machines: [ALPHA, BETA] } })

async function pairBoth(page: Page, glasses: Glasses) {
  await pairOnPhone(page, ALPHA)
  await glasses.expectText('body', 'Alpha chores')
  await pairOnPhone(page, BETA)
  await glasses.expectText('body', 'Beta chores')
}

/** From the top of the list (+ New thread is selected after pairing), open the compose screen. */
async function openCompose(glasses: Glasses) {
  await glasses.expectText('selected', '+ New thread')
  await glasses.tap()
  await glasses.expectText('head', '+ New thread')
}

/** The launch the app sent to a machine (there should be exactly one). */
function launched(t3: FakeT3, origin: string) {
  const calls = t3.rpcsTo(origin, 'orchestration.launchThread')
  expect(calls).toHaveLength(1)
  return calls[0].payload as { projectId: string; runtimeMode: string; modelSelection: { instanceId: string; model: string } }
}

test('swipe picks the machine, tap switches to the project row, swipe picks the project; the launch goes there', async ({ page, glasses, t3 }) => {
  await pairBoth(page, glasses)
  await openCompose(glasses)
  // The first paired machine is the default; the Machine row is the one a swipe changes.
  await glasses.expectText('body', /Machine\s+< Alpha >/)
  await glasses.expectText('body', /Project\s+No project/)
  await glasses.expectText('body', 'alpha-model')

  await glasses.swipe()
  await glasses.expectText('body', /Machine\s+< Beta >/)
  await glasses.expectText('body', 'beta-model')

  await glasses.tap()
  await glasses.expectText('body', /Project\s+< No project >/)
  await glasses.swipe()
  await glasses.expectText('body', /Project\s+< infra >/)

  // The phone's pickers follow the glasses: Beta is now the default machine.
  await page.getByRole('tab', { name: 'Machines' }).click()

  // Talk: with no countdown configured on this run the default 3 s grace applies, so swipe to send now.
  await glasses.record()
  await glasses.expectText('status', 'sending in')
  await glasses.swipe()
  await expect.poll(() => t3.rpcsTo(BETA.origin, 'orchestration.launchThread').length).toBe(1)
  const launch = launched(t3, BETA.origin)
  expect(launch.projectId).toBe('p-infra')
  expect(launch.modelSelection).toEqual({ instanceId: 'claude', model: 'beta-model' })
  // PR #3: a new install asks before every action.
  expect(launch.runtimeMode).toBe('approval-required')
  expect(t3.rpcsTo(ALPHA.origin, 'orchestration.launchThread')).toHaveLength(0)
})

/** Stop the page's clock where it is: from here on, time only moves when a test runs it forward. */
async function freezeClock(page: Page) {
  const now = await page.evaluate(() => Date.now())
  await page.clock.pauseAt(now + 1000)
}

/** The phone's own Machine picker for new threads (Voice tab). */
async function phoneMachine(page: Page) {
  await page.getByRole('tab', { name: 'Voice' }).click()
  // The only control on that tab labelled with a machine's name.
  return page.getByRole('button', { name: /^(Alpha|Beta)$/ })
}

test.describe('while a voice message on the compose screen is held or sending', () => {
  test.use({ fakeClock: true })

  test('taps and swipes cannot change its machine or project, and the phone cannot redirect it', async ({ page, glasses, t3 }) => {
    await pairBoth(page, glasses)
    await openCompose(glasses)
    await glasses.expectText('body', /Machine\s+< Alpha >/)
    await glasses.expectText('body', 'alpha-model')
    await freezeClock(page)

    await glasses.record()
    await glasses.expectText('status', 'sending in')

    // The phone moves new threads to Beta during the countdown; this message was recorded for Alpha.
    const picker = await phoneMachine(page)
    await expect(picker).toHaveText('Alpha')
    await picker.click()
    await page.getByText('Beta', { exact: true }).last().click()
    await expect(picker).toHaveText('Beta')

    // Tap during the countdown stops the clock; it does not switch to the Project row.
    await glasses.tap()
    await glasses.expectText('status', '● waiting · swipe: send · hold: cancel')
    await glasses.expectText('body', /Machine\s+< Alpha >/)
    expect(await glasses.text('body')).not.toMatch(/Project\s+</)

    // Swipe sends now. Hold the launch in flight to try the gestures while it is sending.
    const release = t3.holdRpc('orchestration.launchThread')
    await glasses.swipe()
    await expect.poll(() => t3.rpcsTo(ALPHA.origin, 'orchestration.launchThread').length).toBe(1)
    await glasses.swipe()
    await glasses.swipe()
    await glasses.tap()
    // Still Alpha on the glasses with the Machine row marked, and the phone's choice untouched.
    await glasses.expectText('body', /Machine\s+< Alpha >/)
    expect(await glasses.text('body')).not.toMatch(/Project\s+</)
    await expect(picker).toHaveText('Beta')

    release()
    await glasses.expectText('head', /Glasses /) // the new thread opens
    expect(t3.rpcsTo(BETA.origin, 'orchestration.launchThread')).toHaveLength(0)
    const launch = launched(t3, ALPHA.origin)
    expect(launch.modelSelection).toEqual({ instanceId: 'claude', model: 'alpha-model' })
    expect(launch.projectId).toBe('scratch-env-alpha')
  })
})

test.describe('a project and model saved for one machine', () => {
  test.use({ savedSettings: { projectId: 'p-api', instanceId: 'claude', model: 'alpha-model', sendDelay: 0 } })

  test('are dropped on a machine that lacks them, and come back on the one that has them', async ({ page, glasses, t3 }) => {
    await pairBoth(page, glasses)
    await openCompose(glasses)
    await glasses.expectText('body', /Project\s+api/)
    await glasses.expectText('body', 'alpha-model')

    await glasses.swipe()
    await glasses.expectText('body', /Machine\s+< Beta >/)
    await glasses.expectText('body', /Project\s+No project/)
    await glasses.expectText('body', 'beta-model')
    expect(await glasses.text('body')).not.toContain('alpha-model')

    // The phone's pickers show the same thing the glasses will use, not a choice from the other machine.
    await page.getByRole('tab', { name: 'Voice' }).click()
    const section = page.locator('main.px-3')
    await expect(section.getByRole('button', { name: 'No project', exact: true })).toBeVisible()
    await expect(section.getByRole('button', { name: 'Default (beta-model)' })).toBeVisible()
    await expect(section.getByText('Select...')).toHaveCount(0)

    await glasses.swipe()
    await glasses.expectText('body', /Machine\s+< Alpha >/)
    await glasses.expectText('body', /Project\s+api/)
    await glasses.expectText('body', 'alpha-model')
    await expect(section.getByRole('button', { name: 'api', exact: true })).toBeVisible()
    await expect(section.getByRole('button', { name: 'alpha-model · claude' })).toBeVisible()

    // On Beta, the launch carries neither Alpha's project nor Alpha's model.
    await glasses.swipe()
    await glasses.expectText('body', 'beta-model')
    await glasses.record() // no countdown: sendDelay 0
    await expect.poll(() => t3.rpcsTo(BETA.origin, 'orchestration.launchThread').length).toBe(1)
    const launch = launched(t3, BETA.origin)
    expect(launch.projectId).toBe('scratch-env-beta')
    expect(launch.modelSelection).toEqual({ instanceId: 'claude', model: 'beta-model' })
  })
})
