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
  await expect(actions).toBeEnabled()
  await actions.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(actions).toBeFocused()
  await expect(actions).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(row).toBeFocused()
})

test('shows day boundaries, respects Markdown alignment and confirms changes', async ({
  page,
  server,
}) => {
  const { core } = server
  const { chatId } = core.send({ id: randomUUID(), text: 'Compare storage' })
  core.db
    .prepare('UPDATE messages SET created=? WHERE chat_id=?')
    .run(new Date(2020, 1, 2).getTime(), chatId)
  core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    messageId: randomUUID(),
    chatId,
    text: '| Name | Notes | Files |\n|---|---|---:|\n| Vault | Sync complete | 42 |',
  })
  core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
  await signIn(page, server)
  await page.locator('.row').click()
  await expect(page.locator('.day')).toHaveText([/2020/, 'Today'])
  await expect(page.getByText('Sync complete')).toHaveCSS('text-align', 'left')
  await expect(page.getByText('42', { exact: true })).toHaveCSS('text-align', 'right')
  const actions = page.getByRole('button', { name: 'Conversation actions' })
  await actions.click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const title = page.getByLabel('Conversation title')
  await title.fill('Storage summary')
  await title.press('Enter')
  await expect(page.locator('.heading h1')).toHaveText('Storage summary')
  await actions.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toContainText('Storage summary')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(actions).toBeFocused()
  await actions.click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.locator('.row')).toHaveCount(0)
})

test('search preserves the open conversation and failed device revocation stays in Settings', async ({
  page,
  server,
}) => {
  server.core.receive('hermes', {
    type: 'message',
    id: randomUUID(),
    messageId: randomUUID(),
    proactive: true,
    text: 'Current conversation',
  })
  await page.route('**/api/devices', (route) =>
    route.fulfill({ json: [{ id: 'other', name: 'Tablet', lastSeen: Date.now() }] }),
  )
  await page.route('**/api/devices/other', (route) =>
    route.fulfill({ status: 503, json: { error: 'Try again later' } }),
  )
  await signIn(page, server)
  await page.locator('.row').click()
  const reply = page.getByLabel('Reply to Hermes')
  await reply.fill('Keep this draft')
  const path = page.url()
  await page.getByRole('button', { name: 'Search conversations' }).click()
  await expect(reply).toHaveValue('Keep this draft')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page).toHaveURL(path)
  await expect(reply).toHaveValue('Keep this draft')
  await page.getByRole('button', { name: 'Settings' }).click()
  const confirmation = page.getByRole('dialog', { name: 'Revoke access?' })
  const revoke = page.getByRole('button', { name: 'Revoke', exact: true })
  await revoke.click()
  await confirmation.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirmation).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await revoke.click()
  await confirmation.getByRole('button', { name: 'Revoke' }).click()
  await expect(confirmation.getByRole('alert')).toHaveText('Try again later')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
})
