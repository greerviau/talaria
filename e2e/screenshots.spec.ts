import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect } from '@playwright/test'
import { signIn, test } from './fixture.ts'

test('capture synthetic conversations', async ({ page, server }) => {
  const dir = process.env.CAPTURE_DIR
  test.skip(!dir, 'Set CAPTURE_DIR to save UI screenshots')
  const { core } = server
  function start(text: string, title: string) {
    const { chatId } = core.send({ id: randomUUID(), text })
    core.action(chatId, 'rename', title)
    return chatId
  }
  function reply(chatId: string, text: string) {
    core.receive('hermes', {
      id: randomUUID(),
      type: 'message',
      messageId: randomUUID(),
      chatId,
      text,
    })
    core.receive('hermes', { id: randomUUID(), type: 'complete', chatId, outcome: 'success' })
  }
  start('Compare the last three builds', 'Build times')
  reply(
    start('Which branch has the new icons?', 'App icons'),
    'The new icons are on the design branch.',
  )
  reply(
    start('Summarize the release notes.', 'Release notes'),
    'The update adds offline drafts and faster search.',
  )
  const question = start('Set up a weekly summary', 'Weekly digest')
  core.receive('hermes', {
    id: randomUUID(),
    type: 'prompt',
    kind: 'clarify',
    chatId: question,
    requestId: randomUUID(),
    text: 'Which day should I send the digest?',
    options: ['Monday', 'Friday'],
  })
  const approval = start('Archive the old log files.', 'Archive old logs')
  core.receive('hermes', {
    id: randomUUID(),
    type: 'prompt',
    kind: 'approval',
    chatId: approval,
    requestId: randomUUID(),
    text: 'tar -czf logs.tar.gz logs/',
    options: ['once', 'deny', 'session'],
  })
  const chat = start(
    'Did the overnight backups finish? Check the archive too.',
    'Overnight backups',
  )
  reply(
    chat,
    'All three backups finished. The archive passed its checksum check.\n\n| Source | Size | Finished |\n|---|---|---|\n| Documents | 2.4 GB | 02:12 |\n| Photos | 18.6 GB | 02:41 |\n| Vault | 320 MB | 02:45 |\n\nThe next run starts at **02:00**. You can check the timer with\n\n```sh\nsystemctl status backup.timer\n```',
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page, server)
  async function shot(name: string, width: number) {
    await page.setViewportSize({ width, height: width >= 880 ? 800 : 844 })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: `${dir}/${name}.png` })
    if (process.env.AUDIT && process.env.AXE) {
      if (!(await page.evaluate(() => 'axe' in window)))
        await page.evaluate(readFileSync(process.env.AXE, 'utf8'))
      console.log(name, await page.evaluate(readFileSync(process.env.AUDIT, 'utf8')))
    }
  }
  await expect(page.locator('.row')).toHaveCount(5)
  await shot('home', 1280)
  await shot('inbox', 390)
  await page.getByText('Overnight backups', { exact: true }).click()
  await expect(page.locator('table')).toBeVisible()
  await shot('phone', 390)
  await shot('small', 320)
  await shot('desktop', 1280)
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot('dark', 1280)
  await page.getByRole('button', { name: 'Conversation actions' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await expect(page.getByLabel('Conversation title')).toBeFocused()
  await shot('rename', 390)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: 'Conversation actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await shot('delete', 1280)
  await page.keyboard.press('Escape')
  await page.locator('.row.approval').click()
  await expect(page.locator('.prompt')).toBeVisible()
  await shot('approval', 320)
  await shot('split', 880)
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.locator('dialog')).toBeVisible()
  await shot('settings', 390)
})
