import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { captureScreen, signIn, test } from './fixture.ts'

test('phone questions wrap the buttons before splitting a recommended answer', async ({
  page,
  server,
}) => {
  const { core } = server
  const { chatId } = core.send({ id: randomUUID(), text: 'Rename a room' })
  const recommended = 'Open Area (Recommended)'
  core.receive('hermes', {
    id: randomUUID(),
    type: 'prompt',
    kind: 'clarify',
    chatId,
    requestId: randomUUID(),
    text: 'What should I rename "Dining Room" to?',
    options: [recommended, 'Great Room', 'Den'],
  })
  await page.setViewportSize({ width: 412, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await signIn(page, server)
  await page.locator('.row.clarify').click()
  const answer = page.getByRole('button', { name: recommended })
  await expect(answer).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for (const width of [412, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await captureScreen(page, `question-${width}`)
    const lines = await answer.evaluate((button) => {
      const range = document.createRange()
      range.selectNodeContents(button)
      return range.getClientRects().length
    })
    expect(lines).toBe(1)
    await expect(answer).toBeInViewport({ ratio: 1 })
  }
  await answer.click()
  await expect.poll(() => core.detail(chatId)?.prompts).toEqual([])
})

test('a prompt can only be answered once across two open devices', async ({
  page,
  browser,
  server,
}) => {
  const { core } = server
  const { chatId } = core.send({ id: randomUUID(), text: 'Review the cleanup job' })
  const requestId = randomUUID()
  core.receive('hermes', {
    id: randomUUID(),
    type: 'prompt',
    kind: 'approval',
    chatId,
    requestId,
    text: 'rm -r --help',
    options: ['once', 'deny', 'session'],
  })
  const other = await browser.newPage()
  try {
    for (const device of [page, other]) {
      await signIn(device, server)
      await device.locator('.row.approval').click()
      await expect(device.locator('.prompt pre')).toHaveText('rm -r --help')
      await expect(device.locator('.finish')).toHaveCount(0)
      await expect(device.getByRole('button', { name: 'Stop' })).toBeVisible()
    }
    await page.getByRole('button', { name: 'More' }).click()
    await expect(page.getByText('Approve for session')).toBeVisible()
    await expect(page.getByText('Always approve')).toHaveCount(0)
    await page.getByRole('button', { name: 'Approve once', exact: true }).click()
    await expect(other.locator('.prompt')).toHaveCount(0)
    expect(core.detail(chatId)?.state).toBe('working')
    const answers = () =>
      core.db
        .prepare(
          "SELECT payload FROM commands WHERE json_extract(payload,'$.type')='answer' ORDER BY rowid",
        )
        .all()
        .map((r) => JSON.parse(String(r.payload)).answer)
    expect(answers()).toEqual(['once'])
    core.receive('hermes', {
      id: randomUUID(),
      type: 'prompt',
      kind: 'clarify',
      chatId,
      requestId: randomUUID(),
      text: 'Choose a day',
      options: ['Monday', 'Tuesday'],
    })
    await other.getByLabel('Answer', { exact: true }).fill('Wednesday')
    await other.getByRole('button', { name: 'Send answer' }).click()
    await expect(page.locator('.prompt')).toHaveCount(0)
    await expect.poll(() => core.detail(chatId)?.prompts).toEqual([])
    expect(answers()).toEqual(['once', 'Wednesday'])
    core.receive('hermes', {
      id: randomUUID(),
      type: 'prompt',
      kind: 'clarify',
      chatId,
      requestId: randomUUID(),
      text: 'Which days?',
      options: ['Monday', 'Tuesday'],
      multiSelect: true,
    })
    for (const name of ['Monday', 'Tuesday']) await page.getByRole('button', { name }).click()
    await page.getByRole('button', { name: 'Send answer' }).click()
    await expect.poll(answers).toEqual(['once', 'Wednesday', ['Monday', 'Tuesday']])
  } finally {
    await other.close()
  }
})

test('a pending denial identifies the choice and prevents a second answer', async ({
  page,
  server,
}) => {
  const { core } = server
  const { chatId } = core.send({ id: randomUUID(), text: 'Review the cleanup job' })
  core.receive('hermes', {
    id: randomUUID(),
    type: 'prompt',
    kind: 'approval',
    chatId,
    requestId: randomUUID(),
    text: 'Archive old logs',
    options: ['once', 'deny', 'session'],
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, server)
  await page.locator('.row.approval').click()
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/answer', async (route) => {
    await hold
    await route.continue()
  })
  await page.getByRole('button', { name: 'Deny' }).click()
  const prompt = page.locator('.prompt')
  await expect(prompt.getByRole('button', { name: 'Denying...' })).toHaveAttribute(
    'data-submitting',
    'true',
  )
  await expect(prompt.getByRole('button', { name: 'Approve once', exact: true })).toBeDisabled()
  await expect(prompt.getByRole('button', { name: 'More approval options' })).toBeDisabled()
  await expect(prompt.locator('[aria-live]')).toHaveText('Denying...')
  await captureScreen(page, 'denying')
  release()
  await expect(prompt).toHaveCount(0)
})
