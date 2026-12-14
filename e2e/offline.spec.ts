import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { capture, login, signIn, test } from './fixture.ts'

async function controlled(page: Page) {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
}

test('reopen a chat offline and send one queued thought on reconnect', async ({
  page,
  context,
  server,
}) => {
  const { core } = server
  const id = core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    messageId: randomUUID(),
    text: 'Storage check complete',
    proactive: true,
  })
  await signIn(page, server)
  await controlled(page)
  await page.locator('.side .row').click()
  await expect(page.locator('.agent')).toContainText('Storage check complete')
  const url = page.url()
  await context.setOffline(true)
  await page.close()
  const offline = await context.newPage()
  await offline.goto(url)
  await expect(offline.locator('.agent')).toContainText('Storage check complete')
  await offline.getByRole('button', { name: 'New conversation', exact: true }).click()
  await capture(offline, 'Check the backup drive')
  await expect(offline.getByRole('status')).toContainText('1 queued')
  expect(core.list()).toHaveLength(1)
  await offline.close()
  const reopened = await context.newPage()
  await reopened.goto(new URL('/', url).href)
  await expect(reopened.getByRole('status')).toContainText('1 queued')
  await context.setOffline(false)
  await expect.poll(() => core.list()).toHaveLength(2)
  await expect(reopened.getByRole('status')).toHaveCount(0)
  await reopened.reload()
  await expect(reopened.getByRole('button', { name: /Working.*1/ })).toBeVisible()
  expect(core.search('backup')).toHaveLength(1)
  expect(core.detail(id)?.messages).toHaveLength(1)
})

async function share(page: Page, action: string) {
  await page.evaluate((action) => {
    const form = document.createElement('form')
    form.method = 'POST'
    form.enctype = 'multipart/form-data'
    form.action = action
    const url = document.createElement('input')
    url.name = 'url'
    url.value = 'https://example.org/report'
    const file = document.createElement('input')
    file.type = 'file'
    file.name = 'files'
    const data = new DataTransfer()
    data.items.add(new File(['status'], 'report.txt', { type: 'text/plain' }))
    file.files = data.files
    form.append(url, file)
    document.body.append(form)
    form.submit()
  }, action)
}

test('sharing a link and file opens an editable draft without sending it', async ({
  page,
  server,
}) => {
  await signIn(page, server)
  await controlled(page)
  const manifest = await (
    await page.request.get(new URL('/manifest.webmanifest', page.url()).href)
  ).json()
  expect(manifest.display).toBe('standalone')
  await page.goto(new URL(manifest.shortcuts[0].url, page.url()).href)
  const input = page.getByLabel('New conversation')
  await expect(input).toBeFocused()
  await share(page, manifest.share_target.action)
  await expect(input).toHaveValue('https://example.org/report')
  await expect(page.getByLabel('Remove report.txt')).toBeVisible()
  expect(server.core.list()).toHaveLength(0)
  await capture(page, 'Summarize https://example.org/report')
  await expect.poll(() => server.core.list()).toHaveLength(1)
  const [chat] = server.core.list()
  expect(chat && server.core.detail(chat.id)?.messages[0]?.files[0]?.name).toBe('report.txt')
})

test('a shared link and file survive reauthentication after cookie expiry', async ({
  page,
  server,
  context,
}) => {
  await signIn(page, server)
  await controlled(page)
  await context.clearCookies()
  await share(page, '/share')
  await login(page)
  await expect(page.getByLabel('New conversation')).toHaveValue('https://example.org/report')
  await expect(page.getByLabel('Remove report.txt')).toBeVisible()
  expect(server.core.list()).toHaveLength(0)
})

test('a 503 allows cached startup and reading, then delivery retries without a reload', async ({
  page,
  server,
  context,
}) => {
  server.core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    messageId: randomUUID(),
    text: 'Cached message',
    proactive: true,
  })
  await signIn(page, server)
  await controlled(page)
  await page.locator('.side .row').click()
  await expect(page.locator('.agent')).toContainText('Cached message')
  const unavailable = /\/api\/(session|chats|chats\/[^/]+)$/
  await context.route(unavailable, (route) => route.fulfill({ status: 503 }))
  await page.reload()
  await expect(page.locator('.side .row')).toContainText('Cached message')
  await expect(page.locator('.agent')).toContainText('Cached message')
  await page.getByRole('button', { name: 'New conversation', exact: true }).click()
  await capture(page, 'Send when available')
  await expect(page.getByRole('status')).toContainText('Offline - 1 queued')
  await page.reload()
  await expect(page.getByRole('status')).toContainText('Offline - 1 queued')
  expect(server.core.list()).toHaveLength(1)
  await context.unroute(unavailable)
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(server.core.search('available')).toHaveLength(1)
})

test('a missing shell asset reports failed installation and reload retries it', async ({
  page,
  server,
  context,
}) => {
  await context.route('**/icon-512.png', (route) => route.fulfill({ status: 404 }))
  await signIn(page, server)
  await expect(page.getByText('Offline installation failed')).toBeVisible()
  await context.unroute('**/icon-512.png')
  await page.getByRole('button', { name: 'Reload' }).click()
  await controlled(page)
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByLabel('New conversation')).toBeVisible()
})

for (const prior of ['anonymous', 'expired']) {
  test(`a delayed 401 from an ${prior} session cannot sign out a newer device or erase its queue`, async ({
    page,
    server,
    context,
  }) => {
    if (prior === 'expired') {
      await signIn(page, server)
      await context.clearCookies()
    }
    const waiting = await context.newPage()
    let release!: () => void
    const delayed = new Promise<void>((resolve) => {
      release = resolve
    })
    await waiting.route(
      '**/api/session',
      async (route) => {
        await delayed
        await route.fulfill({ status: 401 })
      },
      { times: 1 },
    )
    const started = waiting.waitForRequest('**/api/session')
    await waiting.goto(`http://127.0.0.1:${server.port}/`)
    await started
    await signIn(page, server)
    await context.route('**/api/send', (route) => route.fulfill({ status: 503 }))
    await capture(page, 'A thought')
    await expect(page.getByRole('status')).toContainText('Offline - 1 queued')
    release()
    await expect(waiting.getByLabel('New conversation')).toBeVisible()
    await expect(page.getByLabel('New conversation')).toBeVisible()
    await context.unroute('**/api/send')
    await expect.poll(() => server.core.search('thought')).toHaveLength(1)
    await expect(page.getByRole('status')).toHaveCount(0)
  })
}
