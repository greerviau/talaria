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

test('keyboard navigation between mailbox, conversation and actions', async ({ page, server }) => {
  server.core.receive('hermes', {
    id: randomUUID(),
    messageId: randomUUID(),
    type: 'message',
    proactive: true,
    text: 'Keyboard test',
  })
  await signIn(page, server)
  await page.getByRole('button', { name: 'New conversation', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'New conversation' })).toBeFocused()
  await page.setViewportSize({ width: 390, height: 844 })
  const row = page.locator('.row')
  await row.focus()
  await page.keyboard.press('Enter')
  const actions = page.getByRole('button', { name: 'Conversation actions' })
  await actions.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Rename' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(actions).toBeFocused()
  await expect(actions).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(row).toBeFocused()
})
