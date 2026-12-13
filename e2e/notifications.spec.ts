import { randomBytes } from 'node:crypto'
import { expect } from '@playwright/test'
import { generateVAPIDKeys } from 'web-push'
import { login, signIn, test } from './fixture.ts'

test('an existing opt-in follows the browser after cookie loss and ends on logout', async ({
  page,
  server,
}) => {
  await signIn(page, server)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const endpoint = 'https://fcm.googleapis.com/fcm/send/test'
  const subscription = {
    endpoint,
    keys: { auth: randomBytes(16).toString('base64url'), p256dh: generateVAPIDKeys().publicKey },
  }
  const response = await page.request.post(new URL('/api/push', page.url()).href, {
    data: subscription,
  })
  expect(response.status()).toBe(204)
  await page.addInitScript((endpoint) => {
    Object.defineProperty(Notification, 'permission', { value: 'granted' })
    Object.defineProperty(PushManager.prototype, 'getSubscription', {
      value: async () => ({ endpoint }),
    })
  }, endpoint)
  await page.context().clearCookies()
  await page.reload()
  await login(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('button', { name: 'Turn off notifications' })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  const confirmation = page.getByRole('dialog', { name: 'Sign out?' })
  await confirmation.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByLabel('Password')).toBeVisible()
  expect(server.core.db.prepare('SELECT * FROM subscriptions').all()).toHaveLength(0)
  await login(page)
  expect(server.core.db.prepare('SELECT * FROM subscriptions').all()).toHaveLength(0)
})
