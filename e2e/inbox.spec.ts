import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { capture, signIn, test } from './fixture.ts'

test('capture, read a streamed edit, reply, finish and find a message on a phone', async ({
  page,
  server,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, server)
  await capture(page, 'When does the backup run?')
  const { core } = server
  await expect.poll(() => core.list()).toHaveLength(1)
  const [chat] = core.list()
  if (!chat) throw new Error('Missing capture')
  const chatId = chat.id
  await page.getByRole('button', { name: /Working.*1/ }).click()
  await page.locator('.row').click()
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
  const messageId = randomUUID()
  core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    chatId,
    messageId,
    text: 'Checking the timer',
  })
  await expect(page.locator('.agent')).toContainText('Checking the timer')
  core.receive('hermes', {
    id: randomUUID(),
    type: 'edit',
    chatId,
    messageId,
    text: 'Daily at **midnight**.\n\n```ini\nOnCalendar=daily\n```',
  })
  core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
  await expect(page.locator('.agent strong')).toHaveText('midnight')
  await expect(page.locator('.agent pre')).toContainText('OnCalendar')
  const reply = page.getByLabel('Reply to Hermes')
  await reply.fill('Leave it as scheduled.')
  await reply.press('Enter')
  await expect(page.locator('.you').last()).toContainText('Leave it')
  expect(core.detail(chatId)?.state).toBe('working')
  core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
  await page.locator('.detail').getByRole('button', { name: 'Done' }).click()
  await expect(page.getByLabel('New conversation')).toBeVisible()
  expect(core.detail(chatId)?.state).toBe('done')
  await page.getByRole('button', { name: 'Search conversations' }).click()
  await page.getByLabel('Search all conversations').fill('midnight')
  await expect(page.locator('.row mark')).toHaveText('midnight')
  await expect(page.locator('.row .reason')).toHaveText('Done')
  await page.locator('.row').click()
  await expect(page.locator('.match')).toContainText('OnCalendar')
  await page.getByRole('button', { name: 'Reopen' }).click()
  await expect.poll(() => core.detail(chatId)?.state).toBe('inbox')
})
