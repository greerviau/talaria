import { expect } from '@playwright/test'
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
  const screenshot = await page.screenshot()
  await page.emulateMedia({ colorScheme: 'light' })
  const file = { name: 'inbox.png', mimeType: 'image/png', buffer: screenshot }
  const attach = page.locator('.side input[type=file]')
  const preview = page.getByRole('button', { name: 'Preview inbox.png' })
  const viewer = page.getByRole('dialog', { name: 'Image preview: inbox.png' })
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
  expect(await sent.evaluate((img) => img.clientWidth)).toBeGreaterThan(320)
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
