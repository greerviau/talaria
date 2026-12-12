import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { capture, signIn, test } from './fixture.ts'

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
  }, manifest.share_target.action)
  await expect(input).toHaveValue('https://example.org/report')
  await expect(page.getByLabel('Remove report.txt')).toBeVisible()
  expect(server.core.list()).toHaveLength(0)
  await capture(page, 'Summarize https://example.org/report')
  await expect.poll(() => server.core.list()).toHaveLength(1)
  const [chat] = server.core.list()
  expect(chat && server.core.detail(chat.id)?.messages[0]?.files[0]?.name).toBe('report.txt')
})
