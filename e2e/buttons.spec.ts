import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { captureScreen, login, signIn, test } from './fixture.ts'

const tapSize = 48
const sideGap = 12
const iconGap = 8
const verticalGap = 4
const neighborGap = 4

// A button's fill only shows under a finger or pointer, so measure it instead of looking for it.
async function checkButtons(page: Page, screen: string) {
  await page.evaluate(() => document.fonts.ready)
  // A button scaled by an opening animation measures smaller than it is.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => {})),
    ),
  )
  const problems = await page.evaluate(
    ({ tapSize, sideGap, iconGap, verticalGap, neighborGap }) => {
      type Box = { left: number; right: number; top: number; bottom: number }
      const dialogs = document.querySelectorAll('dialog[open]')
      const scope = document.querySelector('.menu') ?? dialogs[dialogs.length - 1] ?? document.body

      // Text scrolled or clamped out of view cannot crowd anything.
      function visible(box: Box, from: Element | null): Box | undefined {
        let { left, right, top, bottom } = box
        for (let parent = from; parent; parent = parent.parentElement) {
          if (getComputedStyle(parent).overflow === 'visible') continue
          const clip = parent.getBoundingClientRect()
          left = Math.max(left, clip.left)
          right = Math.min(right, clip.right)
          top = Math.max(top, clip.top)
          bottom = Math.min(bottom, clip.bottom)
        }
        if (right - left > 1 && bottom - top > 1) return { left, right, top, bottom }
      }
      function textBoxes(root: Element, skip?: string) {
        const boxes: { text: string; box: Box }[] = []
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        while (walker.nextNode()) {
          const parent = walker.currentNode.parentElement
          const text = walker.currentNode.textContent?.trim()
          if (!text || !parent?.checkVisibility() || (skip && parent.closest(skip))) continue
          const range = document.createRange()
          range.selectNodeContents(walker.currentNode)
          for (const rect of range.getClientRects()) {
            const box = visible(rect, parent)
            if (box) boxes.push({ text, box })
          }
        }
        return boxes
      }

      const found: string[] = []
      const fills: { name: string; fill: DOMRect }[] = []
      function distance(a: Box, b: Box) {
        return Math.max(
          Math.max(a.left - b.right, b.left - a.right),
          Math.max(a.top - b.bottom, b.top - a.bottom),
        )
      }
      const outside = textBoxes(scope, 'button')
      // A row is a button, but its text is also what its Done button can cover.
      const outsideAndRows = textBoxes(scope, 'button:not(.row)')
      for (const button of scope.querySelectorAll('button')) {
        // An image button is its image. The jump button floats over the conversation.
        if (!button.checkVisibility() || button.querySelector('img') || button.matches('.latest'))
          continue
        const name = button.ariaLabel ?? button.textContent
        const labels = textBoxes(button)
        const icon = button.querySelector('svg')
        const drawn = icon && Number.parseFloat(getComputedStyle(icon).paddingLeft) > 0
        const tap = button.getBoundingClientRect()
        if (Math.min(tap.width, tap.height) < tapSize - 0.5)
          found.push(`${name}: ${tap.width.toFixed(1)} x ${tap.height.toFixed(1)}px tap target`)
        // A clipped fill leaves the border as an invisible part of the tap target.
        const style = getComputedStyle(button)
        const inset =
          style.backgroundClip === 'padding-box' ? Number.parseFloat(style.borderTopWidth) : 0
        const fill = drawn
          ? icon.getBoundingClientRect()
          : new DOMRect(tap.x + inset, tap.y + inset, tap.width - 2 * inset, tap.height - 2 * inset)
        const content = labels.map(({ box }) => box)
        if (icon && !drawn && !button.matches('.row')) content.push(icon.getBoundingClientRect())
        if (content.length) {
          const left = Math.min(...content.map((box) => box.left)) - fill.left
          const right = fill.right - Math.max(...content.map((box) => box.right))
          const top = Math.min(...content.map((box) => box.top)) - fill.top
          const bottom = fill.bottom - Math.max(...content.map((box) => box.bottom))
          const side = Math.min(left, right)
          const vertical = Math.min(top, bottom)
          if (side < (labels.length ? sideGap : iconGap) - 0.5)
            found.push(`${name}: ${side.toFixed(1)}px beside the label`)
          if (vertical < verticalGap - 0.5)
            found.push(`${name}: ${vertical.toFixed(1)}px above or below the label`)
        }
        for (const { text, box } of button.matches('.row') ? outside : outsideAndRows) {
          const gap = distance(box, fill)
          if (gap < neighborGap - 0.5)
            found.push(`${name}: ${gap.toFixed(1)}px from "${text.slice(0, 40)}"`)
        }
        // Inbox rows and menu items stack edge to edge, and a row holds its own Done button.
        if (button.matches('.row, .menu button') || !visible(fill, button)) continue
        for (const other of fills) {
          const gap = distance(fill, other.fill)
          if (gap < neighborGap - 0.5) found.push(`${name}: ${gap.toFixed(1)}px from ${other.name}`)
        }
        fills.push({ name: name ?? '', fill })
      }
      return found
    },
    { tapSize, sideGap, iconGap, verticalGap, neighborGap },
  )
  if (process.env.CAPTURE_DIR) {
    const fills = await page.addStyleTag({
      content: 'button, .copy-response svg { background-color: var(--bubble) }',
    })
    await captureScreen(page, `buttons-${screen}`)
    await fills.evaluate((style) => (style as Element).remove())
  }
  expect.soft(problems, screen).toEqual([])
}

for (const width of [320, 412, 1280]) {
  test(`buttons keep their padding on every screen at ${width}px`, async ({
    page,
    browser,
    server,
  }) => {
    const { core } = server
    const phone = width < 880
    function receive(event: object) {
      core.receive('hermes', { id: randomUUID(), ...event } as Parameters<typeof core.receive>[1])
    }
    function start(title: string) {
      const { chatId } = core.send({ id: randomUUID(), text: title })
      return chatId
    }
    function reply(chatId: string, text: string) {
      receive({ type: 'message', messageId: randomUUID(), chatId, text })
      receive({ type: 'complete', chatId, outcome: 'success' })
    }
    function ask(chatId: string, kind: string, text: string, options: string[]) {
      receive({ type: 'prompt', kind, chatId, requestId: randomUUID(), text, options })
    }
    reply(start('App icons'), 'The new icons are on the design branch.')
    reply(
      start('Overnight backups'),
      'The backups finished.\n\n| Source | Change |\n|---|---|\n| Photos | +4% |\n| Vault | +2% |\n\n```sh\nsystemctl status backup.timer\n```\n\nThe next run starts at 02:00.',
    )
    ask(start('Archive old logs'), 'approval', 'tar -czf logs.tar.gz logs/', [
      'once',
      'deny',
      'session',
      'always',
    ])
    ask(start('Weekly digest'), 'clarify', 'Which day should I send the digest?', [
      'Monday (Recommended)',
      'Friday',
      'Never',
    ])
    await page.route('**/api/updates**', (route) =>
      route.fulfill({
        json: {
          installed: '0.1.0',
          enabled: true,
          checkedAt: Date.now(),
          latest: {
            review: 'a'.repeat(64),
            version: '0.2.0',
            notes: 'Search conversations faster.',
            compatible: true,
            restartGateway: true,
          },
        },
      }),
    )
    await page.addInitScript(() => {
      Object.defineProperty(Notification, 'permission', { value: 'default' })
    })
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: true }).filter({ visible: true })
    const check = (screen: string) => checkButtons(page, `${screen}-${width}`)
    const open = async (title: string) => {
      await page.locator('.row').filter({ hasText: title }).click()
      await expect(page.locator('.chat .day').first()).toBeVisible()
    }
    const back = async () => {
      if (phone) await button('Back').click()
    }

    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.route('**/api/session', (route) => route.fulfill({ status: 400 }), { times: 1 })
    await page.goto(`http://127.0.0.1:${server.port}/`)
    await expect(button('Retry')).toBeVisible()
    await check('start-failed')
    await button('Retry').click()
    await expect(button('Sign in')).toBeVisible()
    await check('login')
    await login(page)
    const other = await browser.newPage()
    await signIn(other, server)
    await other.close()

    await expect(page.locator('.row')).toHaveCount(4)
    await check('inbox')
    await button('Mark done: App icons').click()
    await expect(button('Undo')).toBeVisible()
    await check('moved')
    await button(/^Done$/).click()
    await expect(button('Reopen: App icons')).toBeVisible()
    await check('done')
    await page.route('**/reopen', (route) => route.fulfill({ status: 503 }))
    await button('Reopen: App icons').click()
    await expect(button('Dismiss')).toBeVisible()
    await check('move-failed')
    await button(/^Inbox/).click()
    await button('Search conversations').click()
    await page.getByLabel('Search all conversations').fill('backups')
    await expect(page.locator('.results .row').first()).toBeVisible()
    await check('search')
    await button('Back').first().click()

    await open('Overnight backups')
    await expect(button('Copy response')).toBeVisible()
    await check('conversation')
    await button('Show full table').click()
    await check('table')
    await button('Conversation actions').click()
    await check('conversation-menu')
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    await check('rename')
    await button('Cancel').click()
    await button('Add attachments').click()
    await check('attachment-menu')
    await page.keyboard.press('Escape')
    await page.locator('.detail input[type=file][multiple]').setInputFiles([
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('sample') },
      { name: 'icon.png', mimeType: 'image/png', buffer: await page.locator('.by').screenshot() },
    ])
    await expect(button('Remove icon.png')).toBeVisible()
    await check('attachments')
    await button('Preview icon.png').click()
    await expect(page.locator('.viewer[open]')).toBeVisible()
    await check('viewer')
    await button('Close preview').click()
    await back()

    await open('Archive old logs')
    await page.route('**/answer', (route) =>
      route.fulfill({ status: 400, json: { error: 'Answer rejected' } }),
    )
    await button('Approve once').click()
    await expect(page.getByText('Answer rejected')).toBeVisible()
    await check('approval-failed')
    await button('More approval options').click()
    await expect(button('Always approve')).toBeVisible()
    await check('approval')
    await back()
    await open('Weekly digest')
    await expect(button('Friday')).toBeVisible()
    await check('question')
    await back()

    await button('Settings').click()
    await expect(button('Revoke')).toBeVisible()
    await expect(button('Install update')).toBeVisible()
    await check('settings')
    await button('Revoke').scrollIntoViewIfNeeded()
    await check('settings-end')
    await button('Install update').click()
    await check('install')
    await button('Revoke').click()
    await check('revoke')
    await page.getByRole('dialog', { name: 'Revoke access?' }).getByText('Cancel').click()
    await button('Close').click()
    await expect(page.locator('dialog[open]')).toHaveCount(0)

    await page.route('**/api/send', (route) =>
      route.fulfill({ status: 400, json: { error: 'Message rejected' } }),
    )
    await page.evaluate(() => window.dispatchEvent(new Event('install-failed')))
    await expect(button('Reload')).toBeVisible()
    if (!phone) await button('New conversation').click()
    await page.getByLabel('New conversation', { exact: true }).fill('Compare the builds')
    await button('Send message').click()
    await expect(button('Discard')).toBeVisible()
    await check('notices')
  })
}

test('the copy icon on a code block stays visible on hover in both themes', async ({
  page,
  server,
}) => {
  server.core.receive('hermes', {
    type: 'message',
    proactive: true,
    id: randomUUID(),
    messageId: randomUUID(),
    text: 'Check the timer.\n\n```sh\nsystemctl status backup.timer\n```',
  })
  await signIn(page, server)
  await page.locator('.row').click()
  const copy = page.getByRole('button', { name: 'Copy code' })
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await copy.hover()
    await captureScreen(page, `copy-code-${colorScheme}`)
    const { contrast, filled } = await copy.evaluate((button) => {
      const canvas = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D
      const block = button.parentElement?.querySelector('pre')
      if (!block) throw new Error('Missing code block')
      function luminance(...colors: string[]) {
        for (const color of colors) {
          canvas.fillStyle = color
          canvas.fillRect(0, 0, 1, 1)
        }
        const [red = 0, green = 0, blue = 0] = Array.from(
          canvas.getImageData(0, 0, 1, 1).data,
          (value) => {
            const part = value / 255
            return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
          },
        )
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue
      }
      const page = getComputedStyle(block).backgroundColor
      const fill = luminance(page, getComputedStyle(button).backgroundColor)
      const icon = luminance(getComputedStyle(button).color)
      return {
        contrast: (Math.max(fill, icon) + 0.05) / (Math.min(fill, icon) + 0.05),
        filled: fill !== luminance(page),
      }
    })
    expect(filled, colorScheme).toBe(true)
    expect(contrast, colorScheme).toBeGreaterThan(4.5)
  }
})
