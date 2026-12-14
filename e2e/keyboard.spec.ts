import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { signIn, test } from './fixture.ts'

const phone = { width: 390, height: 844 }
test.use({ hasTouch: true, isMobile: true, viewport: phone, colorScheme: 'dark' })

test('the installed window behind the keyboard matches the dark page', async ({ page, server }) => {
  await signIn(page, server)
  const session = await page.context().newCDPSession(page)
  const { manifest } = await session.send('Page.getAppManifest')
  expect(manifest.themeColor).toBe(manifest.backgroundColor)
  const background = await page.evaluate((color) => {
    const style = document.createElement('div').style
    style.backgroundColor = color ?? ''
    return style.backgroundColor
  }, manifest.backgroundColor)
  expect(background).toBe(
    await page.locator('html').evaluate((el) => getComputedStyle(el).backgroundColor),
  )
})

async function standalone(page: Page) {
  await page.addInitScript(() => {
    const query = window.matchMedia.bind(window)
    window.matchMedia = (media) => query(media.replace('(display-mode: standalone)', 'all'))
  })
}

// Headless Chromium exposes the keyboard API but has no system keyboard.
async function inset(page: Page, height: number) {
  await page.evaluate((height) => {
    document.documentElement.style.setProperty('--keyboard-height', `${height}px`)
  }, height)
}

test('phone drafts and answers leave corrections to the keyboard when moving the caret', async ({
  page,
  server,
}) => {
  await standalone(page)
  const { core } = server
  const { chatId } = core.send({ id: randomUUID(), text: 'Rename a room' })
  await signIn(page, server)
  async function checkTyping(name: string) {
    const field = page.getByLabel(name, { exact: true })
    await field.fill('Fouier')
    await field.tap({ position: { x: 18, y: 24 } })
    const caret = await field.evaluate(
      (el: HTMLInputElement | HTMLTextAreaElement) => el.selectionStart,
    )
    expect(caret).toBeGreaterThan(0)
    expect(caret).toBeLessThan(6)
    await field.tap()
    await expect(field).toBeFocused()
    await expect(field).toHaveJSProperty('selectionStart', 6)
    await page.keyboard.insertText(' room')
    await expect(field).toHaveValue('Fouier room')
    expect(await field.getAttribute('autocomplete')).not.toBe('off')
    expect(await field.getAttribute('autocorrect')).not.toBe('off')
    await expect(field).toHaveJSProperty('spellcheck', false)
  }
  await checkTyping('New conversation')
  await page.getByRole('button', { name: /Working/ }).tap()
  await page.locator('.row').tap()
  await checkTyping('Reply to Hermes')
  core.receive('hermes', {
    id: randomUUID(),
    type: 'prompt',
    kind: 'clarify',
    chatId,
    requestId: randomUUID(),
    text: 'Which room?',
    options: ['Hall', 'Den'],
  })
  await checkTyping('Answer')
})

test('the mobile composer follows a docked keyboard without shrinking the page', async ({
  page,
  server,
}) => {
  await standalone(page)
  server.core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    proactive: true,
    messageId: randomUUID(),
    text: 'Long reply\n'.repeat(80),
  })
  await signIn(page, server)
  expect(
    await page.evaluate(() => document.documentElement.style.getPropertyValue('--keyboard-height')),
  ).toBe('env(keyboard-inset-height, 0px)')
  await expect(page.locator('#root')).toHaveCSS('transition-property', 'padding-bottom')
  for (const name of ['New conversation', 'Reply to Hermes']) {
    if (name === 'Reply to Hermes') await page.locator('.row').tap()
    const field = page.getByLabel(name, { exact: true })
    await field.tap()
    const composer = page.locator('.foot:visible')
    const bottom = () => composer.evaluate((el) => el.getBoundingClientRect().bottom)
    for (const height of [120, 364, 170, 0]) {
      await inset(page, height)
      await expect.poll(bottom).toBe(phone.height - height)
      await expect(field).toBeFocused()
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(phone.height)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
    }
    await field.blur()
  }
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(23, 27, 30)')
  expect(
    await page.evaluate(() => Reflect.get(navigator, 'virtualKeyboard')?.overlaysContent),
  ).toBe(true)
  await page.getByRole('button', { name: 'Conversation actions' }).tap()
  await page.getByRole('menuitem', { name: 'Rename' }).tap()
  await inset(page, 410)
  await expect
    .poll(() => page.getByRole('dialog').evaluate((el) => el.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(434)
})

test('a browser without keyboard overlays still resizes the composer', async ({ page, server }) => {
  await standalone(page)
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'virtualKeyboard', { value: undefined }),
  )
  await signIn(page, server)
  await page.getByLabel('New conversation').tap()
  await page.setViewportSize({ width: phone.width, height: 480 })
  await expect(page.locator('.foot:visible')).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(480)
})

test('reduced motion moves the draft above the keyboard immediately', async ({ page, server }) => {
  await standalone(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page, server)
  const field = page.getByLabel('New conversation')
  await field.tap()
  await field.fill('Keep this draft')
  await inset(page, 364)
  expect(
    await page.locator('.foot:visible').evaluate((el) => el.getBoundingClientRect().bottom),
  ).toBe(480)
  await inset(page, 0)
  await expect(field).toHaveValue('Keep this draft')
  expect(server.core.list()).toHaveLength(0)
})

test('a mobile browser tab keeps native keyboard resizing', async ({ page, server }) => {
  await signIn(page, server)
  await page.getByLabel('New conversation').tap()
  expect(
    await page.evaluate(() => Reflect.get(navigator, 'virtualKeyboard')?.overlaysContent),
  ).toBe(false)
  expect(
    await page.evaluate(() => document.documentElement.style.getPropertyValue('--keyboard-height')),
  ).toBe('')
})

test('the focused update password stays visible above the keyboard', async ({ page, server }) => {
  await standalone(page)
  await page.route('**/api/updates**', (route) =>
    route.fulfill({
      json: {
        installed: '0.1.3',
        enabled: true,
        latest: {
          version: '0.2.0',
          notes: 'Updated the inbox and attachment picker.',
          review: 'a'.repeat(64),
          compatible: true,
          restartGateway: false,
        },
      },
    }),
  )
  await signIn(page, server)
  await page.getByRole('button', { name: 'Settings' }).tap()
  await page.getByRole('button', { name: 'Install update' }).tap()
  const field = page.getByLabel('Talaria password')
  await field.tap()
  await inset(page, 364)
  await expect(page.getByRole('dialog')).toHaveCSS('bottom', '364px')
  await expect(field).toBeInViewport({ ratio: 1 })
  await expect(field).toBeFocused()
})

test('a cached green manifest cannot override the current install color online', async ({
  page,
  server,
  context,
}) => {
  await signIn(page, server)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const session = await context.newCDPSession(page)
  await page.evaluate(async () => {
    const key = (await caches.keys()).find((name) => name.startsWith('talaria-shell-'))
    if (!key) throw new Error('Missing shell')
    const cache = await caches.open(key)
    const path = '/manifest.webmanifest'
    const manifest = await (await cache.match(path))?.json()
    await cache.put(path, Response.json({ ...manifest, theme_color: '#006c60' }))
  })
  for (const offline of [false, true]) {
    await context.setOffline(offline)
    await page.reload()
    const { manifest } = await session.send('Page.getAppManifest')
    expect(manifest.themeColor).toBe(manifest.backgroundColor)
    expect(manifest.themeColor).toBeTruthy()
  }
})
