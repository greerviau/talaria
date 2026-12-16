import { randomUUID } from 'node:crypto'
import { expect, type Route } from '@playwright/test'
import { capture, captureScreen, signIn, test } from './fixture.ts'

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
  await expect(page).toHaveURL(new URL(`/chat/${chatId}`, page.url()).href)
  await expect(page.locator('.you')).toContainText('When does the backup run?')
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
  const working = page.getByText('Hermes is working')
  await expect(working).toBeVisible()
  const messageId = randomUUID()
  core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    chatId,
    messageId,
    text: 'Checking the timer',
  })
  await expect(page.locator('.agent')).toContainText('Checking the timer')
  await expect(working).toBeVisible()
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
  await expect(working).toHaveCount(0)
  const reply = page.getByLabel('Reply to Hermes')
  await reply.fill('Leave it as scheduled.')
  await reply.press('Enter')
  await expect(page.locator('.you').last()).toContainText('Leave it')
  await expect(page.locator('.you').last().getByRole('img', { name: 'Sent' })).toBeVisible()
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

test('a long conversation scrolls inside the transcript without scrolling the page', async ({
  page,
  server,
}) => {
  const viewport = { width: 390, height: 844 }
  await page.setViewportSize(viewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { core } = server
  const { chatId } = core.send({ id: randomUUID(), text: 'Backup log entry\n'.repeat(60) })
  core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
  core.send({ id: randomUUID(), chatId, text: 'Summarize the log.' })
  await signIn(page, server)
  await page.getByRole('button', { name: /Working.*1/ }).click()
  await page.locator('.row').click()
  await expect(page.locator('.you').last()).toBeInViewport()
  await page.getByLabel('Reply to Hermes').focus()
  expect(await page.locator('.chat').evaluate((chat) => chat.scrollTop)).toBeGreaterThan(0)
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(viewport.height)
  const latest = page.getByRole('button', { name: 'Jump to latest message' })
  await expect(latest).toBeHidden()
  const messages = page.getByRole('region', { name: 'Messages' })
  await page.getByRole('button', { name: 'Conversation actions' }).focus()
  await page.keyboard.press('Tab')
  await expect(messages).toBeFocused()
  await messages.press('Home')
  await expect(latest).toBeVisible()
  await expect(latest.locator('.lucide-chevron-down')).toBeVisible()
  await expect(messages).toHaveCSS('mask-image', 'none')
  const visibleContentReceivesTaps = await messages.evaluate((el) => {
    const { right, bottom } = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(right - 48, bottom - 24))
  })
  expect(visibleContentReceivesTaps).toBe(true)
  await captureScreen(page, 'jump-to-latest')
  await latest.click()
  await expect(latest).toBeHidden()
  await expect(messages).toBeFocused()
  await expect(page.locator('.you').last()).toBeInViewport()
})

test('stopping a turn keeps the follow-up draft ready to send', async ({ page, server }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await signIn(page, server)
  await capture(page, 'What time is it?')
  const stop = page.getByRole('button', { name: 'Stop', exact: true })
  const send = page.getByRole('button', { name: 'Send message' })
  const reply = page.getByLabel('Reply to Hermes')
  await expect(stop).toBeVisible()
  await expect(send).toBeHidden()
  await expect(reply).toHaveAttribute('placeholder', 'Reply to Hermes')
  await captureScreen(page, 'stop')
  await reply.fill('In Tokyo too.')
  await expect(send).toBeEnabled()
  await expect(stop).toBeInViewport({ ratio: 1 })
  await captureScreen(page, 'stop-and-send')
  const [chat] = server.core.list()
  if (!chat) throw new Error('Missing conversation')
  const stopped = page.waitForResponse(`**/api/chats/${chat.id}/stop`)
  await stop.click()
  expect((await stopped).ok()).toBe(true)
  server.core.receive('hermes', {
    id: randomUUID(),
    type: 'complete',
    chatId: chat.id,
    outcome: 'stopped',
  })
  await expect(stop).toBeHidden()
  await expect(reply).toHaveValue('In Tokyo too.')
  await send.click()
  await expect.poll(() => server.core.detail(chat.id)?.messages.at(-1)?.text).toBe('In Tokyo too.')
})

test('staying in the inbox is a persistent, reversible device preference', async ({
  page,
  server,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, server)
  const settings = page.getByRole('button', { name: 'Settings' })
  const toggle = page.getByRole('checkbox', { name: /Open new conversations/ })
  const close = page.getByRole('button', { name: 'Close', exact: true })
  await settings.click()
  await expect(toggle).toBeChecked()
  await toggle.uncheck()
  await page.reload()
  await settings.click()
  await expect(toggle).not.toBeChecked()
  await close.click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0)
  await capture(page, 'First job')
  await expect(page.getByRole('button', { name: /Working.*1/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Inbox/ })).toHaveAttribute('aria-pressed', 'true')
  await settings.click()
  await toggle.check()
  await close.click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0)
  await capture(page, 'Second job')
  await expect(page.locator('.you')).toContainText('Second job')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByLabel('New conversation')).toBeVisible()
  await expect(page.getByRole('button', { name: /Working.*2/ })).toBeVisible()
})

test('a delayed send cannot replace a conversation opened in the meantime', async ({
  page,
  server,
}) => {
  const { chatId } = server.core.send({ id: randomUUID(), text: 'Existing job' })
  await signIn(page, server)
  let intercept!: (route: Route) => void
  const request = new Promise<Route>((resolve) => {
    intercept = resolve
  })
  await page.route('**/api/send', (route) => intercept(route))
  await capture(page, 'Delayed job')
  const route = await request
  await page.getByRole('button', { name: /Working.*1/ }).click()
  await page.locator('.row').click()
  await expect(page.locator('.you')).toContainText('Existing job')
  await route.continue()
  await expect(page.getByRole('button', { name: /Working.*2/ })).toBeVisible()
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(page).toHaveURL(new URL(`/chat/${chatId}`, page.url()).href)
  await expect(page.locator('.you')).toContainText('Existing job')
})

test('Return inserts a newline on a touch phone until Send is tapped', async ({
  browser,
  server,
}) => {
  const phone = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 320, height: 680 },
  })
  try {
    await signIn(phone, server)
    const input = phone.getByRole('textbox', { name: 'New conversation' })
    await input.fill('First line')
    await input.press('Enter')
    await expect(input).toHaveValue('First line\n')
    expect(server.core.list()).toHaveLength(0)
    await phone.getByRole('button', { name: 'Send message' }).tap()
    await expect(phone.locator('.you')).toContainText('First line')
  } finally {
    await phone.close()
  }
})

test('Hermes replies share a header until the next owner message', async ({ page, server }) => {
  await page.setViewportSize({ width: 409, height: 909 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const { core } = server
  const { chatId } = core.send({ id: randomUUID(), text: 'Set bedroom to cozy' })
  const reply = (text: string) =>
    core.receive('hermes', {
      id: randomUUID(),
      type: 'message',
      chatId,
      messageId: randomUUID(),
      text,
    })
  reply('I found the bedroom scene.')
  reply('Only the lamp supports warm white.')
  reply('All three lights are at 30%.')
  core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
  core.send({ id: randomUUID(), text: 'Can I use that again tomorrow?', chatId })
  reply('Yes. Run the Cozy scene in Home Assistant.')
  core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
  await signIn(page, server)
  await page.locator('.row').click()
  await expect(page.locator('.agent .by')).toHaveCount(2)
  await expect(page.locator('.agent').last().locator('.by')).toContainText('Hermes')
  await expect(page.locator('.agent .copy-response time')).toHaveCount(4)
  const copies = page.getByRole('button', { name: 'Copy response' })
  await expect(copies).toHaveCount(4)
  const target = await copies.first().boundingBox()
  expect(target?.width).toBeGreaterThanOrEqual(48)
  expect(target?.height).toBeGreaterThanOrEqual(48)
  await captureScreen(page, 'grouped')
  await copies.nth(1).click()
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('Only the lamp supports warm white.')
})

test('Working stays below the last message until Hermes finishes', async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { core } = server
  const { chatId } = core.send({ id: randomUUID(), text: 'Train the wake word' })
  const update = (text: string) =>
    core.receive('hermes', {
      id: randomUUID(),
      type: 'message',
      chatId,
      messageId: randomUUID(),
      text,
      interim: true,
    })
  await signIn(page, server)
  await page.getByRole('button', { name: /Working.*1/ }).click()
  await page.locator('.row').click()
  const chat = page.getByRole('region', { name: 'Conversation', exact: true })
  const working = chat.getByText('Hermes is working')
  const names = chat.locator('.by')
  const belowLastMessage = async () => {
    const indicator = await chat.locator('.activity').boundingBox()
    const message = await chat.locator('.owner, .agent').last().boundingBox()
    return (indicator?.y ?? 0) >= (message ? message.y + message.height : Infinity)
  }
  await expect(working).toBeVisible()
  await expect(names).toHaveCount(1)

  update('The setup is running.')
  update('Still running. I will keep checking.')
  await expect(chat.locator('.agent')).toHaveCount(2)
  await expect(working).toBeVisible()
  await expect.poll(belowLastMessage).toBe(true)
  await expect(names).toHaveCount(1)
  await expect(chat.getByRole('button', { name: 'Copy response' })).toHaveCount(2)
  await expect(chat.getByText('Working', { exact: true })).toBeVisible()
  await captureScreen(page, 'working')
  await page.setViewportSize({ width: 320, height: 680 })
  await expect.poll(belowLastMessage).toBe(true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await captureScreen(page, 'working-dark')

  let release!: () => void
  const sending = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/send', async (route) => {
    await sending
    await route.continue()
  })
  const reply = page.getByLabel('Reply to Hermes')
  await reply.fill('Use the larger dataset')
  await reply.press('Enter')
  await expect(chat.locator('.pending')).toBeVisible()
  await expect.poll(belowLastMessage).toBe(true)
  await expect(names).toHaveCount(2)
  release()
  await expect(chat.locator('.pending')).toHaveCount(0)
  await expect(chat.locator('.owner')).toHaveCount(2)
  await expect(working).toBeVisible()
  await expect.poll(belowLastMessage).toBe(true)
  await expect(names).toHaveCount(2)
  await captureScreen(page, 'working-follow-up')

  core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
  await expect(chat.getByRole('button', { name: 'Stop' })).toHaveCount(0)
  await expect(working).toHaveCount(0)
})

test('inbox Done and Undo leave the draft and route alone', async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  const { core } = server
  const chatId = core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    messageId: randomUUID(),
    text: 'Nightly backup',
  })
  await signIn(page, server)
  const draft = page.getByLabel('New conversation')
  await draft.fill('Next task')
  const done = page.getByRole('button', { name: 'Mark done: Nightly backup' })
  await expect(done).toBeVisible()
  await done.click()
  await expect(page.locator('.row')).toHaveCount(0)
  expect(core.detail(chatId)?.state).toBe('done')
  await expect(draft).toHaveValue('Next task')
  await expect(page).toHaveURL(`http://127.0.0.1:${server.port}/`)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(done).toBeVisible()
  expect(core.detail(chatId)).toMatchObject({ state: 'inbox', unread: true })
  await done.click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await page.getByRole('button', { name: 'Reopen: Nightly backup' }).click()
  await expect.poll(() => core.detail(chatId)?.state).toBe('inbox')
})

test('inbox Done confirms before stopping a pending request', async ({ page, server }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  const { core } = server
  const { chatId } = core.send({ id: randomUUID(), text: 'Photo sync' })
  const ask = () =>
    core.receive('hermes', {
      type: 'prompt',
      kind: 'clarify',
      chatId,
      text: 'Which photos?',
      options: ['JPEG', 'All'],
      id: randomUUID(),
      requestId: randomUUID(),
    })
  ask()
  await signIn(page, server)
  const done = page.getByRole('button', { name: 'Mark done: Photo sync' })
  await expect(done).toBeVisible()
  await done.click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(core.detail(chatId)?.prompts).toHaveLength(1)
  await done.click()
  const confirm = page.getByRole('button', { name: 'Stop and mark done' })
  ask()
  await confirm.click()
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
  expect(core.detail(chatId)?.prompts).toHaveLength(2)
  await page.getByRole('button', { name: 'Cancel' }).click()
  await done.click()
  await confirm.click()
  await expect(page.locator('.row')).toHaveCount(0)
  expect(core.detail(chatId)?.prompts).toEqual([])
  core.restart('hermes', randomUUID())
  expect(core.detail(chatId)).toMatchObject({ state: 'done', active: false })
  core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'stopped' })
  expect(core.detail(chatId)).toMatchObject({ state: 'done', active: false, unread: false })
  await page.getByRole('status').getByRole('button', { name: 'Reopen' }).click()
  await expect(page.locator('.row.stopped')).toBeVisible()
})
