import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { captureScreen, login, signIn, test } from './fixture.ts'

const latest = {
  review: 'a'.repeat(64),
  version: '0.2.0',
  notes: 'Keep drafts and attachments across reloads. Search conversations faster.',
  compatible: true,
  restartGateway: true,
}
const release = { installed: '0.1.0', enabled: true, latest, checkedAt: Date.now() }

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}

test.use({ viewport: { width: 390, height: 844 } })

test('check on open, force a fresh check and confirm the reviewed version', async ({
  page,
  server,
}) => {
  const checks: unknown[] = []
  const installs: unknown[] = []
  await page.route('**/api/updates**', async (route) => {
    const request = route.request()
    if (request.url().endsWith('/check')) checks.push(request.postDataJSON())
    if (request.url().endsWith('/install')) {
      installs.push(request.postDataJSON())
      if (installs.length === 1)
        return route.fulfill({ status: 403, json: { error: 'Incorrect password' } })
      return route.fulfill({
        status: 202,
        json: { ...release, job: { id: 'a', version: latest.version, phase: 'queued' } },
      })
    }
    return route.fulfill({ json: release })
  })
  await signIn(page, server)
  expect(checks).toEqual([])
  await button(page, 'Settings').click()
  const updates = page.getByRole('region', { name: 'Updates' })
  await expect(updates).toContainText('0.1.0')
  await expect(updates).toContainText('0.2.0')
  await expect(updates).toContainText('Last checked')
  await expect(updates).toContainText(latest.notes)
  await button(page, 'Check for updates').click()
  await button(page, 'Install update').click()
  expect(checks).toEqual([{ force: false }, { force: true }])
  await expect(updates).toContainText('Talaria and the Hermes gateway will restart')
  await expect(updates).toContainText('Install Talaria 0.2.0?')
  expect(installs).toEqual([])
  await button(page, 'Cancel').click()
  await button(page, 'Install update').click()
  const password = page.getByLabel('Talaria password')
  await password.fill('wrong')
  await button(page, 'Confirm install').click()
  await expect(updates).toContainText('Incorrect password')
  await expect(password).toHaveValue('')
  await password.fill('sample')
  await button(page, 'Retry').click()
  await expect(updates).toContainText('Update queued')
  await expect(updates.getByRole('button')).toHaveCount(0)
  expect(installs).toEqual([
    { version: latest.version, review: latest.review, password: 'wrong' },
    { version: latest.version, review: latest.review, password: 'sample' },
  ])
})

test('disabled, stale, incompatible and older releases cannot install', async ({
  page,
  server,
}) => {
  let result: object = { installed: release.installed, enabled: false }
  let posts = 0
  await page.route('**/api/updates**', (route) => {
    if (route.request().method() === 'POST') posts++
    return route.fulfill({ json: result })
  })
  await signIn(page, server)
  await button(page, 'Settings').click()
  const updates = page.getByRole('region', { name: 'Updates' })
  await expect(updates).toContainText('0.1.0')
  await expect(updates.getByRole('button')).toHaveCount(0)
  expect(posts).toBe(0)
  await button(page, 'Close').click()
  result = { ...release, stale: true, error: 'Release unavailable' }
  await button(page, 'Settings').click()
  await expect(updates).toContainText('stale')
  await expect(updates).toContainText('Release unavailable')
  await expect(updates).toContainText(latest.notes)
  await expect(button(page, 'Install update')).toHaveCount(0)
  result = { ...release, latest: { ...latest, compatible: false } }
  await button(page, 'Check for updates').click()
  await expect(updates).toContainText('Manual maintenance')
  await expect(button(page, 'Install update')).toHaveCount(0)
  result = { ...release, installed: '0.10.0' }
  await button(page, 'Check for updates').click()
  await expect(updates).toContainText('0.10.0')
  await expect(button(page, 'Install update')).toHaveCount(0)
})

test('rejoin an update after restart and reload the app without losing a draft or file', async ({
  page,
  context,
  server,
}) => {
  let phase = 'installing'
  await context.route('**/api/updates**', (route) => {
    if (phase === 'offline') return route.fulfill({ status: 503 })
    return route.fulfill({
      json: {
        ...release,
        installed: phase === 'succeeded' ? latest.version : release.installed,
        job: { id: 'a', version: latest.version, phase },
      },
    })
  })
  await signIn(page, server)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await page.getByLabel('New conversation').fill('Summarize this')
  await page
    .locator('.side input[type=file]')
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('sample') })
  await button(page, 'Settings').click()
  await expect(page.getByText(/Installing update/)).toBeVisible()
  phase = 'offline'
  await expect(page.getByText(/Reconnecting/)).toBeVisible()
  const url = page.url()
  await page.close()
  const reopened = await context.newPage()
  phase = 'checking'
  await reopened.goto(url)
  await button(reopened, 'Settings').click()
  await expect(reopened.getByText(/Checking service health/)).toBeVisible()
  phase = 'succeeded'
  await expect(reopened.getByText(/Update installed/)).toBeVisible()
  await expect(button(reopened, 'Reload')).toHaveCount(0)
  await reopened.evaluate(() =>
    navigator.serviceWorker.dispatchEvent(new Event('controllerchange')),
  )
  await button(reopened, 'Reload').click()
  await expect(reopened.getByRole('dialog')).toHaveCount(0)
  const input = reopened.getByLabel('New conversation')
  await expect(input).toHaveValue('Summarize this')
  await expect(button(reopened, 'Remove notes.txt')).toBeVisible()
  expect(server.core.list()).toHaveLength(0)
  await input.press('Enter')
  await expect.poll(() => server.core.list()).toHaveLength(1)
  const [chat] = server.core.list()
  expect(chat && server.core.detail(chat.id)?.messages[0]?.files[0]).toMatchObject({
    name: 'notes.txt',
    size: 6,
  })
  await reopened.reload()
  await expect(input).toBeEditable()
  await expect(input).toHaveValue('')
  await expect(button(reopened, 'Remove notes.txt')).toHaveCount(0)
})

test('retry a busy gateway, show rollback, and block another install when recovery fails', async ({
  page,
  server,
}) => {
  let phase = 'failed'
  await page.route('**/api/updates**', (route) =>
    route.fulfill({
      json: {
        ...release,
        latest: { ...latest, restartGateway: false },
        job: {
          id: 'a',
          version: latest.version,
          phase,
          message: phase === 'failed' ? 'Hermes is busy' : undefined,
        },
      },
    }),
  )
  await signIn(page, server)
  await button(page, 'Settings').click()
  await expect(page.getByText('Hermes is busy')).toBeVisible()
  await button(page, 'Retry').click()
  await expect(page.getByText(/gateway will keep running/)).toBeVisible()
  await button(page, 'Cancel').click()
  phase = 'rolled-back'
  await button(page, 'Check for updates').click()
  await expect(page.getByText(/Update rolled back/)).toBeVisible()
  phase = 'recovery-failed'
  await button(page, 'Check for updates').click()
  await expect(page.getByText(/Recovery failed/)).toBeVisible()
  await expect(button(page, 'Retry')).toHaveCount(0)
  await expect(button(page, 'Install update')).toHaveCount(0)
})

test('keep reply and new conversation drafts separate and clear both on sign out', async ({
  page,
  server,
}) => {
  await page.route('**/api/updates**', (route) => route.fulfill({ json: release }))
  await page.setViewportSize({ width: 1280, height: 800 })
  server.core.receive('hermes', {
    type: 'message',
    proactive: true,
    id: randomUUID(),
    messageId: randomUUID(),
    text: 'Report',
  })
  await signIn(page, server)
  const input = page.getByLabel('New conversation', { exact: true })
  await input.fill('A new thought')
  await page.locator('.row').click()
  const reply = page.getByLabel('Reply to Hermes')
  await reply.fill('Read this')
  await page
    .locator('.detail input[type=file][multiple]')
    .setInputFiles({ name: 'report.txt', mimeType: 'text/plain', buffer: Buffer.from('report') })
  await expect(page.locator('.detail .foot')).toHaveAttribute('aria-busy', 'false')
  await page.reload()
  await expect(input).toHaveValue('A new thought')
  await expect(reply).toHaveValue('Read this')
  await expect(button(page, 'Remove report.txt')).toBeVisible()
  await button(page, 'Settings').click()
  await button(page, 'Sign out').click()
  const confirmation = page.getByRole('dialog', { name: 'Sign out?' })
  await expect(confirmation).toContainText('deletes all drafts and queued messages')
  await captureScreen(page, 'signout')
  await confirmation.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirmation).toHaveCount(0)
  await expect(input).toHaveValue('A new thought')
  await expect(reply).toHaveValue('Read this')
  await button(page, 'Sign out').click()
  await confirmation.getByRole('button', { name: 'Sign out' }).click()
  await login(page)
  await expect(reply).toBeEditable()
  await expect(reply).toHaveValue('')
  await expect(button(page, 'Remove report.txt')).toHaveCount(0)
  await button(page, 'New conversation').click()
  await expect(input).toBeEditable()
  await expect(input).toHaveValue('')
})

test('a lost install response resumes from status without resubmitting credentials', async ({
  page,
  server,
}) => {
  const installs: unknown[] = []
  await page.route('**/api/updates**', (route) => {
    if (route.request().url().endsWith('/install')) {
      installs.push(route.request().postDataJSON())
      return route.abort()
    }
    return route.fulfill({
      json: installs.length
        ? { ...release, job: { id: 'a', version: latest.version, phase: 'verifying' } }
        : release,
    })
  })
  await signIn(page, server)
  await button(page, 'Settings').click()
  await button(page, 'Install update').click()
  await page.getByLabel('Talaria password').fill('sample')
  await button(page, 'Confirm install').click()
  await expect(page.getByText(/Reconnecting/)).toBeVisible()
  await expect(page.getByText(/Verifying update/)).toBeVisible()
  await expect(page.getByLabel('Talaria password')).toHaveCount(0)
  expect(installs).toEqual([{ version: latest.version, review: latest.review, password: 'sample' }])
})

test('a changed release cancels confirmation and refreshes the reviewed plan', async ({
  page,
  server,
}) => {
  let changed = false
  await page.route('**/api/updates**', (route) => {
    if (route.request().url().endsWith('/install')) {
      changed = true
      return route.fulfill({ status: 409, json: { error: 'Release unavailable' } })
    }
    return route.fulfill({
      json: changed
        ? { ...release, latest: { ...latest, version: '0.3.0', review: 'b'.repeat(64) } }
        : release,
    })
  })
  await signIn(page, server)
  await button(page, 'Settings').click()
  await button(page, 'Install update').click()
  await page.getByLabel('Talaria password').fill('sample')
  await button(page, 'Confirm install').click()
  await expect(button(page, 'Check for updates')).toBeVisible()
  await expect(page.getByText('0.3.0')).toBeVisible()
  await expect(page.getByLabel('Talaria password')).toHaveCount(0)
})

test('sending a draft preserves a newer edit in another tab', async ({ page, context, server }) => {
  await signIn(page, server)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await expect(button(page, 'Reload')).toHaveCount(0)
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')))
  await expect(button(page, 'Reload')).toBeVisible()
  const input = page.getByLabel('New conversation')
  await input.fill('first')
  const other = await context.newPage()
  await other.goto(page.url())
  const edit = other.getByLabel('New conversation')
  await expect(edit).toHaveValue('first')
  await edit.fill('newer')
  await input.press('Enter')
  await expect.poll(() => server.core.list()).toHaveLength(1)
  await other.reload()
  await expect(edit).toHaveValue('newer')
})
