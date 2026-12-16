import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { expect } from '@playwright/test'
import { captureScreen, signIn, test } from './fixture.ts'

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`conversation activity with motion preference ${reducedMotion}`, async ({
    browser,
    server,
  }) => {
    const dir = process.env.MOTION_DIR
    const viewport = { width: 390, height: 844 }
    const context = await browser.newContext({
      viewport,
      reducedMotion,
      recordVideo: dir ? { dir, size: viewport } : undefined,
    })
    const page = await context.newPage()
    const video = page.video()
    const pause = async (ms: number) => {
      if (dir) await delay(ms)
    }
    const { core } = server
    const { chatId } = core.send({ id: randomUUID(), text: 'When is the next backup?' })
    core.action(chatId, 'rename', 'Backup schedule')
    core.receive('hermes', {
      id: randomUUID(),
      type: 'message',
      messageId: randomUUID(),
      chatId,
      text: 'Tonight at **02:00**.',
    })
    core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
    try {
      await page.addInitScript(() => {
        document.addEventListener('animationstart', (event) => {
          document.documentElement.dataset.motion = `${document.documentElement.dataset.motion ?? ''} ${event.animationName}`
        })
      })
      const motions = () =>
        page.evaluate(() => document.documentElement.dataset.motion?.trim().split(' ') ?? [])
      await signIn(page, server)
      await expect(page.locator('.row')).toBeVisible()
      await pause(450)
      const screenshot = await page.screenshot()
      let release!: () => void
      const loading = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route(
        `**/api/chats/${chatId}`,
        async (route) => {
          await loading
          await route.continue()
        },
        { times: 1 },
      )
      await page.locator('.row').click()
      await expect(page.locator('.skeleton.conversation')).toBeVisible()
      if (reducedMotion === 'no-preference') await expect.poll(motions).toContain('loading-pulse')
      const input = page.getByLabel('Reply to Hermes')
      await expect(input).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Mark done' })).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Conversation actions' })).toBeDisabled()
      const avatarY = await page
        .locator('.skeleton.conversation span')
        .evaluate((el) => el.getBoundingClientRect().y)
      const loadingBounds = await input.boundingBox()
      await expect(page.locator('.detail .bar button:disabled')).toHaveCount(2)
      await pause(950)
      release()
      await expect(page.locator('.agent')).toBeVisible()
      await expect(page.locator('.arrival')).toHaveCount(0)
      expect(
        await page.locator('.history').evaluate((el) => Number(getComputedStyle(el).opacity)),
      ).toBeGreaterThanOrEqual(0.8)
      await expect(input).toBeEditable()
      expect(await input.boundingBox()).toEqual(loadingBounds)
      const byY = await page
        .locator('.agent .by')
        .first()
        .evaluate((el) => el.getBoundingClientRect().y)
      expect(Math.abs(avatarY - byY)).toBeLessThanOrEqual(4)
      await pause(650)
      await input.fill('And the last one?')
      await pause(480)
      const header = page.locator('.heading')
      const before = await header.boundingBox()
      const composer = await input.boundingBox()
      const sending = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route('**/api/send', async (route) => {
        await sending
        await route.continue()
      })
      await input.press('Enter')
      await expect(page.locator('.pending')).toContainText('And the last one?')
      expect((await header.boundingBox())?.y).toBe(before?.y)
      let resume!: () => void
      const history = new Promise<void>((resolve) => {
        resume = resolve
      })
      await page.route(`**/api/chats/${chatId}`, async (route) => {
        await history
        await route.continue()
      })
      const accepted = page.waitForResponse('**/api/send')
      await pause(500)
      release()
      await accepted
      await expect
        .poll(() =>
          page.evaluate(async () => {
            const db = await new Promise<IDBDatabase>((resolve) => {
              const request = indexedDB.open('talaria')
              request.onsuccess = () => resolve(request.result)
            })
            const count = db.transaction('outbox').objectStore('outbox').count()
            db.close()
            return new Promise<number>((resolve) => {
              count.onsuccess = () => resolve(count.result)
            })
          }),
        )
        .toBe(0)
      await pause(200)
      const copies = page.locator('.owner').filter({ hasText: 'And the last one?' })
      await expect(copies).toHaveCount(1)
      await expect(copies).toBeVisible()
      resume()
      await expect(page.locator('.arrival .sent')).toBeVisible()
      await expect(copies).toHaveCount(1)
      await expect(page.locator('.pending')).toHaveCount(0)
      expect((await input.boundingBox())?.y).toBe(composer?.y)
      await expect(page.locator('.chat .working')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Mark done' })).toBeDisabled()
      await pause(1650)
      const messageId = randomUUID()
      core.receive('hermes', {
        id: randomUUID(),
        type: 'message',
        chatId,
        messageId,
        text: 'The last backup',
      })
      await expect(page.locator('.agent').last()).toContainText('The last backup')
      await expect(page.locator('.chat .working')).toBeVisible()
      await pause(640)
      core.receive('hermes', {
        id: randomUUID(),
        type: 'edit',
        chatId,
        messageId,
        text: 'The last backup finished at **02:12**.',
      })
      await expect(page.locator('.agent strong').last()).toHaveText('02:12')
      await pause(850)
      core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
      await expect(page.locator('.chat .working')).toHaveCount(0)
      await page.evaluate(() => {
        new MutationObserver(() => {
          if (document.querySelector('.saving')) document.documentElement.dataset.saving = 'shown'
        }).observe(document.body, { subtree: true, childList: true })
      })
      await page
        .locator('.detail .foot input[type=file]')
        .setInputFiles({ name: 'inbox.png', mimeType: 'image/png', buffer: screenshot })
      await pause(550)
      await expect(page.locator('.detail .foot')).toHaveAttribute('aria-busy', 'false')
      expect(await page.locator('html').getAttribute('data-saving')).toBeNull()
      await page.evaluate(() => {
        const animate = Element.prototype.animate
        Element.prototype.animate = function (...args) {
          if (this.matches('.viewer img')) document.documentElement.dataset.expanded = 'true'
          return animate.apply(this, args)
        }
      })
      await page.locator('.thumbnail').click()
      await expect(page.locator('.viewer[open] img')).toBeVisible()
      expect(await page.locator('html').getAttribute('data-expanded')).toBe(
        reducedMotion === 'reduce' ? null : 'true',
      )
      await pause(900)
      if (reducedMotion === 'reduce') expect(await motions()).toEqual([])
      else {
        await expect
          .poll(motions)
          .toEqual(expect.arrayContaining(['settle', 'lift', 'confirm-send']))
        expect((await motions()).filter((name) => name === 'enter')).toHaveLength(2)
      }
      const thumbnail = page.locator('.thumbnail')
      await thumbnail.evaluate((source) => {
        const viewer = source.nextElementSibling
        function sample() {
          const image = viewer?.querySelector('img')
          const visible = image?.getClientRects().length && image.naturalWidth
          if (!visible && getComputedStyle(source).opacity !== '1') {
            source.dataset.handoff = 'gap'
          } else if (viewer?.getClientRects().length) {
            requestAnimationFrame(sample)
          } else {
            source.dataset.handoff = 'complete'
          }
        }
        sample()
      })
      await page.keyboard.press('Escape')
      await expect(thumbnail).toBeFocused()
      await expect(thumbnail).toHaveAttribute('data-handoff', 'complete')
      await pause(450)
    } finally {
      await context.close()
      if (video) await video.saveAs(`${dir}/${reducedMotion}.webm`)
      await video?.delete()
    }
  })
}

test('a sent portrait keeps its size until the server copy decodes', async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  server.core.receive('hermes', {
    id: randomUUID(),
    type: 'message',
    messageId: randomUUID(),
    text: 'Send me a screenshot.',
    proactive: true,
  })
  await signIn(page, server)
  await expect(page.locator('.row')).toBeVisible()
  const buffer = await page.screenshot()
  await page.locator('.row').click()
  await expect(page.getByLabel('Reply to Hermes')).toBeEditable()
  await page
    .locator('.detail .foot input[type=file]')
    .setInputFiles({ name: 'portrait.png', mimeType: 'image/png', buffer })
  let send!: () => void
  let download!: () => void
  const holdSend = new Promise<void>((resolve) => {
    send = resolve
  })
  const holdDownload = new Promise<void>((resolve) => {
    download = resolve
  })
  await page.route('**/api/send', async (route) => {
    await holdSend
    await route.continue()
  })
  await page.route('**/api/files/*', async (route) => {
    await holdDownload
    await route.continue()
  })
  await page.getByRole('button', { name: 'Send message' }).click()
  const bubble = page.locator('.owner .you')
  const image = bubble.locator('.picture img')
  await expect(image).toHaveJSProperty('naturalWidth', 390)
  const height = await bubble.evaluate((el) => el.clientHeight)
  expect(height).toBeGreaterThan(420)
  const request = page.waitForRequest('**/api/files/*')
  send()
  await request
  await expect(bubble.locator('.sent')).toBeVisible()
  await expect(image).toHaveJSProperty('naturalWidth', 390)
  expect(await bubble.evaluate((el) => el.clientHeight)).toBe(height)
  download()
  await expect(image).toHaveAttribute('src', /^\/api\/files\//)
  await expect(image).toHaveJSProperty('naturalWidth', 390)
  expect(await bubble.evaluate((el) => el.clientHeight)).toBe(height)
})

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`settings and failed send dismissal with motion preference ${reducedMotion}`, async ({
    page,
    server,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion })
    await signIn(page, server)
    async function escapeDialog(name: string) {
      const dialog = page.getByRole('dialog', { name })
      await expect(dialog).toBeVisible()
      await dialog.evaluate(async (el) => {
        await Promise.allSettled(el.getAnimations().map((a) => a.finished))
        delete document.documentElement.dataset.exit
        const closing = new MutationObserver(() => {
          closing.disconnect()
          const fade = el
            .getAnimations()
            .find(
              (a) =>
                a instanceof CSSTransition &&
                a.transitionProperty === 'opacity' &&
                a.effect instanceof KeyframeEffect &&
                !a.effect.pseudoElement,
            )
          if (!fade?.effect) {
            document.documentElement.dataset.exit = 'instant'
            return
          }
          // Sample the midpoint even when the runner skips frames during the 120 ms fade.
          fade.currentTime = Number(fade.effect.getComputedTiming().endTime) / 2
          const opacity = Number(getComputedStyle(el).opacity)
          if (opacity > 0 && opacity < 1) document.documentElement.dataset.exit = 'fading'
        })
        closing.observe(el, { attributeFilter: ['data-closing'] })
      })
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('html')).toHaveAttribute(
        'data-exit',
        reducedMotion === 'reduce' ? 'instant' : 'fading',
      )
    }
    const settings = page.getByRole('button', { name: 'Settings' })
    await settings.click()
    await escapeDialog('Settings')
    await expect(settings).toBeFocused()
    await page.route('**/api/send', (route) =>
      route.fulfill({ status: 400, json: { error: 'Attachment rejected' } }),
    )
    const input = page.getByRole('textbox', { name: 'New conversation' })
    await input.fill('The unsent message')
    await input.press('Enter')
    const discard = page.getByRole('button', { name: 'Discard', exact: true })
    await discard.click()
    const confirmation = page.getByRole('dialog', { name: 'Discard unsent message?' })
    await expect(confirmation).toContainText('The unsent message')
    await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused()
    if (reducedMotion === 'reduce') await captureScreen(page, 'discard')
    await escapeDialog('Discard unsent message?')
    await expect(discard).toBeFocused()
    await discard.click()
    await confirmation.getByRole('button', { name: 'Discard' }).click()
    await expect(confirmation).toHaveCount(0)
    await expect(page.getByRole('status')).toHaveCount(0)
    await page.reload()
    await expect(input).toBeVisible()
    await expect(discard).toHaveCount(0)
  })
}
