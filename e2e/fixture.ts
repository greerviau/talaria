import { randomUUID } from 'node:crypto'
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
  await expect(page.getByLabel('New conversation')).toBeVisible()
}

export async function capture(page: Page, text: string) {
  const input = page.getByLabel('New conversation')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}
