import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { signIn, test } from './fixture.ts'

test('keeps a draft through a failed refresh and stays in the app after a direct link', async ({
  page,
  server,
}) => {
  const notice = (text: string) =>
    server.core.receive('hermes', {
      type: 'message',
      proactive: true,
      id: randomUUID(),
      messageId: randomUUID(),
      text,
    })
  const first = notice('First report')
  const second = notice('Second report')
  await signIn(page, server)
  const origin = new URL(page.url()).origin
  await page.goto('about:blank')
  await page.goto(`${origin}/chat/${first}`)
  await page.locator('.row').filter({ hasText: 'Second report' }).click()
  const reply = page.getByLabel('Reply to Hermes')
  await reply.fill('Please review')
  await page
    .locator('.detail input[type=file][multiple]')
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('sample') })
  const path = `${origin}/api/chats/${second}`
  await page.route(path, (route) => route.fulfill({ status: 503 }), { times: 1 })
  const failed = page.waitForResponse((r) => r.url() === path && r.status() === 503)
  await page.evaluate(() => window.dispatchEvent(new Event('refresh')))
  await failed
  server.core.action(second, 'rename', 'Updated report')
  await expect(page.locator('.detail .heading')).toContainText('Updated report')
  await expect(reply).toHaveValue('Please review')
  await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible()
  await page.locator('.detail').getByRole('button', { name: 'Done' }).click()
  await expect(page).toHaveURL(`${origin}/`)
})
