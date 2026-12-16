import { expect, type Locator } from '@playwright/test'
import { captureScreen, signIn, test } from './fixture.ts'

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

test('preview a screenshot before and after sending without downloading it', async ({
  page,
  server,
}) => {
  for (const text of ['Backup finished', 'New release notes', 'Weekly digest', 'Archive ready']) {
    server.core.receive('hermes', {
      type: 'message',
      proactive: true,
      id: crypto.randomUUID(),
      messageId: crypto.randomUUID(),
      text,
    })
  }
  await signIn(page, server)
  await expect(page.locator('.row')).toHaveCount(4)
  await page.emulateMedia({ colorScheme: 'dark' })
  const screenshot = await page.screenshot({ animations: 'disabled' })
  await page.emulateMedia({ colorScheme: 'light' })
  const file = { name: 'inbox.png', mimeType: 'image/png', buffer: screenshot }
  const attach = page.locator('.side input[type=file]')
  const preview = page.getByRole('button', { name: 'Preview inbox.png' })
  const viewer = page.getByRole('dialog', { name: /Image preview: .*inbox.png/ })
  const downloads: string[] = []
  page.on('download', (item) => downloads.push(item.suggestedFilename()))
  await attach.setInputFiles(file)
  await expect(preview.locator('img')).toHaveJSProperty('naturalWidth', 390)
  await expect(page.locator('.side .foot')).toHaveAttribute('aria-busy', 'false')
  await page.reload()
  await expect(preview.locator('img')).toHaveJSProperty('naturalWidth', 390)
  await captureScreen(page, 'draft')
  await preview.tap()
  await expect(viewer).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Remove inbox.png' }).tap()
  await expect(preview).toHaveCount(0)
  await attach.setInputFiles(file)
  await page.getByRole('button', { name: 'Send message' }).tap()
  const sent = page.locator('.you .picture img')
  await expect(sent).toHaveJSProperty('naturalWidth', 390)
  await expect(sent).toBeInViewport({ ratio: 1 })
  const portrait = await sent.boundingBox()
  expect(portrait?.height).toBeGreaterThan(420)
  expect((portrait?.width ?? 0) / (portrait?.height ?? 1)).toBeCloseTo(390 / 844, 2)
  await captureScreen(page, 'sent')
  await preview.tap()
  await expect(viewer.locator('img')).toHaveJSProperty('naturalWidth', 390)
  await expect(viewer).toHaveCSS('width', '390px')
  await captureScreen(page, 'viewer')
  await page.getByRole('button', { name: 'Zoom in' }).tap()
  expect(await viewer.locator('img').evaluate((img) => img.clientWidth)).toBeGreaterThan(390)
  await page.getByRole('button', { name: 'Close preview' }).tap()
  await expect(viewer).toHaveCount(0)
  expect(downloads).toEqual([])
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download inbox.png' }).tap()
  expect((await download).suggestedFilename()).toBe('inbox.png')
})

test('landscape attachments fill the available width in both directions', async ({
  page,
  server,
}) => {
  await signIn(page, server)
  await page.setViewportSize({ width: 844, height: 390 })
  const screenshot = await page.screenshot({ animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page
    .locator('.side input[type=file]')
    .setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: screenshot })
  await page.getByRole('button', { name: 'Send message' }).tap()
  const sent = page.locator('.you .picture img')
  await expect(sent).toHaveJSProperty('naturalWidth', 844)
  const chatId = server.core.list()[0]?.id
  if (!chatId) throw new Error('Missing conversation')
  server.core.receive('hermes', {
    id: crypto.randomUUID(),
    type: 'message',
    messageId: crypto.randomUUID(),
    chatId,
    text: 'Here is the screenshot.',
    files: [{ name: 'result.png', mime: 'image/png', data: screenshot.toString('base64') }],
  })
  server.core.receive('hermes', {
    id: crypto.randomUUID(),
    type: 'complete',
    chatId,
    outcome: 'success',
  })
  const received = page.locator('.agent .picture img')
  await expect(received).toHaveJSProperty('naturalWidth', 844)
  for (const image of [sent, received]) {
    const bounds = await image.boundingBox()
    expect(bounds?.width).toBeGreaterThan(320)
    expect((bounds?.width ?? 0) / (bounds?.height ?? 1)).toBeCloseTo(844 / 390, 2)
  }
  await captureScreen(page, 'landscape')
  const downloads: string[] = []
  page.on('download', (item) => downloads.push(item.suggestedFilename()))
  await received.tap()
  await expect(page.getByRole('dialog', { name: 'Image preview: result.png' })).toBeVisible()
  await page.getByRole('button', { name: 'Close preview' }).tap()
  expect(downloads).toEqual([])
})

test('received portraits fit the transcript and small images retain their natural dimensions', async ({
  page,
  server,
}) => {
  await signIn(page, server)
  const portrait = await page.screenshot()
  const icon = await page.locator('.wordmark').screenshot()
  for (const [name, buffer] of [
    ['portrait.png', portrait],
    ['icon.png', icon],
  ] as const) {
    server.core.receive('hermes', {
      type: 'message',
      proactive: true,
      id: crypto.randomUUID(),
      messageId: crypto.randomUUID(),
      text: name,
      files: [{ name, mime: 'image/png', data: buffer.toString('base64') }],
    })
    await page.locator('.row').filter({ hasText: name }).tap()
    const image = page.locator('.agent .picture img')
    await expect(image).toBeInViewport({ ratio: 1 })
    const size = await image.evaluate((img: HTMLImageElement) => ({
      width: img.clientWidth,
      height: img.clientHeight,
      natural: img.naturalWidth,
    }))
    if (name === 'portrait.png') {
      expect(size.height).toBeGreaterThan(420)
      expect(size.width / size.height).toBeCloseTo(390 / 844, 2)
      await captureScreen(page, 'received')
      await page.getByRole('textbox', { name: 'Reply to Hermes' }).focus()
      await page.setViewportSize({ width: 390, height: 480 })
      await expect(image).toHaveJSProperty('clientHeight', size.height)
      await page.setViewportSize({ width: 390, height: 844 })
    } else expect(size.width).toBe(size.natural)
    await page.getByRole('button', { name: 'Back' }).tap()
  }
})

test('document-only, captioned and mixed attachments align timestamps with downloads', async ({
  page,
  server,
}) => {
  await signIn(page, server)
  const screenshot = await page.locator('.wordmark').screenshot()
  const doc = {
    name: 'notes.txt',
    mime: 'text/plain',
    data: Buffer.from('Notes').toString('base64'),
  }
  const image = { name: 'logo.png', mime: 'image/png', data: screenshot.toString('base64') }
  const { core } = server
  const { chatId } = core.send({ id: crypto.randomUUID(), text: '', files: [doc] })
  for (const [text, files] of [
    ['Here are my edits.', [doc]],
    ['Both files', [image, doc]],
  ] as const) {
    core.receive('hermes', {
      id: crypto.randomUUID(),
      type: 'complete',
      chatId,
      outcome: 'success',
    })
    core.send({ id: crypto.randomUUID(), chatId, text, files: [...files] })
  }
  await page.getByRole('button', { name: /Working/ }).tap()
  await page.locator('.row').tap()
  const rows = page.locator('.file-info')
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toHaveCSS('border-top-width', '0px')
  for (const row of await rows.all()) {
    const delta = await row.evaluate((el) => {
      const center = (tag: string) => {
        const rect = el.querySelector(tag)?.getBoundingClientRect()
        return rect ? rect.y + rect.height / 2 : Number.NaN
      }
      return Math.abs(center('time') - center('a'))
    })
    expect(delta).toBeLessThan(1)
  }
  await captureScreen(page, 'documents')
})

test('received files are cards that download from anywhere on the card', async ({
  page,
  server,
}) => {
  await signIn(page, server)
  const picture = await page.locator('.wordmark').screenshot()
  const name = 'hey_hermes_v3_quantized_int8_2026-12-16_final.onnx'
  server.core.receive('hermes', {
    type: 'message',
    proactive: true,
    id: crypto.randomUUID(),
    messageId: crypto.randomUUID(),
    text: 'Here are the files.',
    files: [
      { name, mime: 'application/octet-stream', data: Buffer.from('model').toString('base64') },
      { name: 'scores.png', mime: 'image/png', data: picture.toString('base64') },
    ],
  })
  await page.locator('.row').tap()
  const card = page.getByRole('link', { name: `Download ${name}` })
  const image = page.getByRole('link', { name: 'Download scores.png' })
  await expect(card).toContainText('ONNX, 5 B')
  await expect(image).toContainText('PNG, ')
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    for (const link of [card, image]) {
      const bounds = await link.boundingBox()
      const button = await link.locator('.get').boundingBox()
      if (!bounds || !button) throw new Error('Missing download control')
      expect(bounds.height).toBeGreaterThanOrEqual(48)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width)
      expect(button.width).toBe(40)
      expect(button.x + button.width).toBeLessThanOrEqual(bounds.x + bounds.width)
    }
    const bounds = await card.boundingBox()
    expect(bounds?.height).toBe(64)
    expect(bounds?.width).toBeLessThanOrEqual(360)
    await captureScreen(page, `files-${width}`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  for (const [link, file] of [
    [card, name],
    [image, 'scores.png'],
  ] as const) {
    const download = page.waitForEvent('download')
    await link.tap({ position: { x: 8, y: 24 } })
    expect((await download).suggestedFilename()).toBe(file)
  }
})

test('the download button under a received image follows the image width', async ({
  page,
  server,
}) => {
  await signIn(page, server)
  const icon = await page.locator('.wordmark').screenshot()
  await page.setViewportSize({ width: 844, height: 390 })
  const wide = await page.screenshot({ animations: 'disabled' })
  server.core.receive('hermes', {
    type: 'message',
    proactive: true,
    id: crypto.randomUUID(),
    messageId: crypto.randomUUID(),
    text: 'Here are the images.',
    files: [
      { name: 'wide.png', mime: 'image/png', data: wide.toString('base64') },
      { name: 'icon.png', mime: 'image/png', data: icon.toString('base64') },
    ],
  })
  await page.setViewportSize({ width: 1280, height: 844 })
  await page.locator('.row').click()
  const right = async (locator: Locator) => {
    const bounds = await locator.boundingBox()
    if (!bounds) throw new Error('Missing element')
    return bounds.x + bounds.width
  }
  const row = (name: string) => page.getByRole('link', { name: `Download ${name}` })
  const images = page.locator('.agent .picture img')
  await expect(images.first()).toHaveJSProperty('naturalWidth', 844)
  await expect(images.last()).toHaveJSProperty('complete', true)
  expect((await images.first().boundingBox())?.width).toBeGreaterThan(600)
  expect(await right(row('wide.png'))).toBeCloseTo(await right(images.first()), 0)
  expect((await row('icon.png').boundingBox())?.width).toBe(360)
  await captureScreen(page, 'image-rows')
  await page.setViewportSize({ width: 320, height: 844 })
  for (const name of ['wide.png', 'icon.png'])
    expect(await right(row(name))).toBeLessThanOrEqual(304)
})
