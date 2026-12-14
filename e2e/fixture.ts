import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test as base, expect, type Page } from '@playwright/test'
import { hashPassword } from '../server/src/auth.ts'
import { type RunningServer, startServer } from '../server/src/server.ts'

const password = randomUUID()

export const test = base.extend<{ server: RunningServer }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires fixture dependencies to be destructured.
  server: async ({}, use) => {
    const server = await startServer({
      port: 0,
      webRoot: resolve('dist/web'),
      passwordHash: await hashPassword(password),
    })
    try {
      await use(server)
    } finally {
      await server.close()
    }
  },
})

export async function signIn(page: Page, server: RunningServer) {
  await page.goto(`http://127.0.0.1:${server.port}/`)
  await login(page)
}

export async function login(page: Page) {
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  const destination = new URL(page.url()).pathname.startsWith('/chat/')
    ? page.getByRole('region', { name: 'Conversation', exact: true })
    : page.getByLabel('New conversation')
  await expect(destination).toBeVisible()
}

export async function capture(page: Page, text: string) {
  // Opening the conversation hides the inbox before the cleared draft may be read.
  const input = page.getByLabel('New conversation', { exact: true })
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

export async function captureScreen(page: Page, name: string) {
  if (!process.env.CAPTURE_DIR) return
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ animations: 'disabled', path: `${process.env.CAPTURE_DIR}/${name}.png` })
  if (process.env.AUDIT && process.env.AXE) {
    if (!(await page.evaluate(() => 'axe' in window)))
      await page.evaluate(readFileSync(process.env.AXE, 'utf8'))
    const report = JSON.parse(await page.evaluate<string>(readFileSync(process.env.AUDIT, 'utf8')))
    expect(report, name).toMatchObject({ pageScrollsSideways: false, overflow: [], violations: [] })
  }
}
