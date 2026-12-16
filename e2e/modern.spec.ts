import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { captureScreen, signIn, test } from './fixture.ts'

test('one desktop composer keeps both drafts through sidebar and theme changes', async ({
  page,
  server,
}) => {
  server.core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    proactive: true,
    messageId: randomUUID(),
    text: 'Storage report',
  })
  await signIn(page, server)
  const start = page.getByRole('textbox', { name: 'New conversation' })
  await start.fill('Unsent idea')
  await page.locator('.row').click()
  const reply = page.getByLabel('Reply to Hermes')
  await reply.fill('A separate reply')
  await expect(start).toBeHidden()
  await page.getByRole('button', { name: 'Hide sidebar' }).click()
  await expect(page.locator('.row')).toBeHidden()
  await page.getByRole('button', { name: 'Show sidebar' }).click()
  await page.getByRole('button', { name: 'Use dark theme' }).click()
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
  await page.getByRole('button', { name: 'New conversation', exact: true }).click()
  await expect(start).toBeFocused()
  await expect(start).toHaveValue('Unsent idea')
  await page.locator('.row').click()
  await expect(reply).toHaveValue('A separate reply')
})

test('typing a new conversation adds no heading above the field', async ({ page, server }) => {
  await signIn(page, server)
  const form = page.getByRole('form', { name: 'Start a conversation' })
  const label = form.locator('label')
  const input = page.getByRole('textbox', { name: 'New conversation' })
  for (const width of [320, 400, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await input.fill('')
    await expect(label).toHaveCSS('clip-path', 'inset(50%)')
    const empty = await form.boundingBox()
    await input.fill('Unsent idea')
    await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled()
    await expect(label).toHaveCSS('clip-path', 'inset(50%)')
    await expect
      .poll(async () => (await form.boundingBox())?.height, { message: `${width}px` })
      .toBe(empty?.height)
  }
})

test('pressing Enter moves focus to the conversation title without outlining it', async ({
  page,
  server,
}) => {
  await signIn(page, server)
  const input = page.getByRole('textbox', { name: 'New conversation' })
  await input.fill('Storage report')
  await input.press('Enter')
  const title = page.getByRole('heading', { level: 1, name: 'Storage report' })
  await expect(title).toBeFocused()
  await expect(title).toHaveCSS('outline-style', 'none')
})

test('starting a new conversation after leaving a search result focuses the composer', async ({
  page,
  server,
}) => {
  server.core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    proactive: true,
    messageId: randomUUID(),
    text: 'Storage report',
  })
  await signIn(page, server)
  await page.getByRole('button', { name: 'Search conversations' }).click()
  await page.getByRole('searchbox').fill('Storage')
  await page.locator('.row').click()
  await expect(page.locator('.agent')).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('button', { name: 'New conversation', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'New conversation' })).toBeFocused()
})

test('mobile theme persists on reload and updates the browser color', async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, server)
  const color = page.locator('meta[name="theme-color"]')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Use dark theme' }).click()
  await expect(color.first()).toHaveAttribute('content', '#171b1e')
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(23, 27, 30)')
  await page.reload()
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
  await expect(color.first()).toHaveAttribute('content', '#171b1e')
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(23, 27, 30)')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.getByRole('button', { name: 'Use light theme' }).click()
  await expect(color.last()).toHaveAttribute('content', '#ffffff')
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
})

test('mobile rows lead with subjects and leave room for messages', async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  server.core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    proactive: true,
    messageId: randomUUID(),
    text: 'Storage report',
  })
  await signIn(page, server)
  const row = page.locator('.row')
  await expect(row).toBeVisible()
  expect(
    await row.evaluate((el) =>
      getComputedStyle(el).getPropertyValue('-webkit-tap-highlight-color'),
    ),
  ).toBe('rgba(0, 0, 0, 0)')
  expect((await row.innerText()).startsWith('Storage report')).toBe(true)
  expect(
    await page.locator('.foot:visible').evaluate((el) => el.getBoundingClientRect().height),
  ).toBeLessThan(100)
  await row.click()
  await page.getByRole('button', { name: 'Conversation actions' }).click()
  await expect(page.getByRole('menu')).toBeVisible()
  expect(
    await page.getByRole('menu').evaluate((el) => el.getBoundingClientRect().width),
  ).toBeLessThan(220)
  await captureScreen(page, 'actions')
})

test('the desktop attachment menu only offers existing files', async ({ page, server }) => {
  await signIn(page, server)
  await page.getByRole('button', { name: 'Add attachments' }).click()
  await expect(page.getByRole('menuitem')).toHaveText(['Photo library', 'Choose files'])
})

test('camera, library and file choices work in new conversations and replies', async ({
  browser,
  server,
}) => {
  const page = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  })
  try {
    await signIn(page, server)
    const add = page.getByRole('button', { name: 'Add attachments' })
    const file = { name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }
    const image = {
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: await page.locator('.wordmark').screenshot(),
    }
    const shot = { ...image, name: 'camera.png' }
    for (const reply of [false, true]) {
      await add.tap()
      await expect(page.getByRole('menuitem', { name: 'Camera' })).toBeFocused()
      if (!reply) await captureScreen(page, 'picker')
      const photos = page.getByRole('menuitem', { name: 'Photo library' })
      const files = page.getByRole('menuitem', { name: 'Choose files' })
      await expect(photos).toBeVisible()
      await expect(photos).toHaveCSS(
        'color',
        await files.evaluate((el) => getComputedStyle(el).color),
      )
      await page.keyboard.press('Escape')
      await expect(add).toBeFocused()
      for (const { name, accept, capture, selection } of [
        { name: 'Camera', accept: 'image/*', capture: 'environment', selection: shot },
        { name: 'Photo library', accept: 'image/*', capture: null, selection: [image, image] },
        { name: 'Choose files', accept: '', capture: null, selection: file },
      ]) {
        await add.tap()
        const choice = page.waitForEvent('filechooser')
        await page.getByRole('menuitem', { name }).tap()
        const picker = await choice
        expect(picker.isMultiple()).toBe(capture === null)
        expect(await picker.element().getAttribute('accept')).toBe(accept)
        expect(await picker.element().getAttribute('capture')).toBe(capture)
        await picker.setFiles(selection)
      }
      const draft = page.getByRole('form', { name: reply ? 'Reply' : 'Start a conversation' })
      await expect(draft.getByRole('button', { name: 'Preview camera.png' })).toBeVisible()
      await page.getByRole('button', { name: 'Remove photo.png' }).first().tap()
      await page.getByRole('button', { name: 'Send message' }).tap()
      await expect(page.locator('.you')).toHaveCount(reply ? 2 : 1)
      await expect
        .poll(() =>
          server.core
            .detail(server.core.list()[0]?.id ?? '')
            ?.messages[reply ? 1 : 0]?.files.map((f) => f.name),
        )
        .toEqual(['camera.png', 'photo.png', 'sample.txt'])
    }
  } finally {
    await page.close()
  }
})

test('comparable changes can switch to a chart without losing the source table', async ({
  page,
  server,
}) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const text =
    '| Source | Last week | This week | Change |\n|---|---|---|---|\n| Photos | 312 GB | 384 GB | +72 GB |\n| Files | 126 GB | 135 GB | +9 GB |'
  const { chatId } = server.core.send({ id: randomUUID(), text: 'How much did backups grow?' })
  server.core.action(chatId, 'rename', 'Backup storage')
  server.core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    chatId,
    messageId: randomUUID(),
    text,
  })
  server.core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
  await signIn(page, server)
  await page.locator('.row').click()
  await expect(page.getByRole('button', { name: 'Show growth chart' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByText('+72 GB', { exact: true })).toBeVisible()
  const bars = page.locator('.chart-row i')
  const widths = await bars.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().width),
  )
  expect(widths[1]).toBeCloseTo((widths[0] ?? 0) / 8, 1)
  await captureScreen(page, 'chart')
  await page.getByRole('button', { name: 'Show full table' }).click()
  await expect(page.getByRole('cell', { name: '312 GB' })).toBeVisible()
  await page.getByRole('button', { name: 'Copy response' }).click()
  await expect(page.getByText('Copied', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text)
})
