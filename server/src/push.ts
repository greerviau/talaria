import { ECDH } from 'node:crypto'
import type { Hono } from 'hono'
import { generateVAPIDKeys, sendNotification, type VapidKeys, WebPushError } from 'web-push'
import { z } from 'zod'
import type { Core } from './core.ts'

const providers = new Set([
  'https://fcm.googleapis.com',
  'https://updates.push.services.mozilla.com',
  'https://web.push.apple.com',
])

const endpoint = z
  .string()
  .max(4096)
  .refine((value) => {
    const url = URL.parse(value)
    return (
      url &&
      url.protocol === 'https:' &&
      url.href === value &&
      providers.has(url.origin) &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.pathname !== '/'
    )
  })

const subscription = z.object({
  endpoint,
  keys: z.object({
    auth: z.base64url().length(22),
    p256dh: z
      .base64url()
      .length(87)
      .refine((value) => {
        try {
          return ECDH.convertKey(value, 'prime256v1', 'base64url', 'base64url') === value
        } catch {
          return false
        }
      }),
  }),
})

function getKeys(db: Core['db']) {
  db.exec(`CREATE TABLE IF NOT EXISTS vapid (
    id INTEGER PRIMARY KEY CHECK(id=1), publicKey TEXT NOT NULL, privateKey TEXT NOT NULL
  )`)
  const stored = db.prepare('SELECT publicKey, privateKey FROM vapid').get() as
    | VapidKeys
    | undefined
  if (stored) return stored
  const keys = generateVAPIDKeys()
  db.prepare('INSERT INTO vapid VALUES (1, ?, ?)').run(keys.publicKey, keys.privateKey)
  return keys
}

export function mountPush(
  app: Hono<{ Variables: { deviceId: string } }>,
  core: Core,
  visible: (chatId: string) => boolean,
) {
  const { db } = core
  const keys = getKeys(db)
  app.get('/api/push', (c) => {
    const rows = db
      .prepare('SELECT endpoint FROM subscriptions WHERE device_id=?')
      .all(c.var.deviceId)
    return c.json({ publicKey: keys.publicKey, endpoints: rows.map((row) => row.endpoint) })
  })

  app.post('/api/push', async (c) => {
    const parsed = subscription.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Invalid push subscription' }, 400)
    const { endpoint, keys } = parsed.data
    db.prepare(`INSERT INTO subscriptions (endpoint, device_id, p256dh, auth)
      VALUES (?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET
      device_id=excluded.device_id, p256dh=excluded.p256dh, auth=excluded.auth`).run(
      endpoint,
      c.var.deviceId,
      keys.p256dh,
      keys.auth,
    )
    return c.body(null, 204)
  })

  app.delete('/api/push', async (c) => {
    const parsed = z.object({ endpoint }).safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Invalid push endpoint' }, 400)
    db.prepare('DELETE FROM subscriptions WHERE device_id=? AND endpoint=?').run(
      c.var.deviceId,
      parsed.data.endpoint,
    )
    return c.body(null, 204)
  })

  const vapidDetails = { ...keys, subject: 'https://github.com/greerviau/talaria' }
  return core.onChange((chatId, inbox) => {
    if (!inbox || visible(chatId)) return
    const chat = db
      .prepare(`SELECT substr(title,1,100) AS title,
        CASE reason
          WHEN 'failure' THEN 'Run failed'
          WHEN 'stopped' THEN 'Stopped'
          WHEN 'approval' THEN 'Approval needed'
          ELSE snippet
        END AS body FROM summaries WHERE id=?`)
      .get(chatId)
    if (!chat) return
    const payload = JSON.stringify({ chatId, ...chat })
    const rows = db
      .prepare('SELECT endpoint, device_id, p256dh, auth FROM subscriptions')
      .all() as {
      endpoint: string
      device_id: string
      p256dh: string
      auth: string
    }[]
    for (const { endpoint, device_id, p256dh, auth } of rows) {
      const target = { endpoint, keys: { p256dh, auth } }
      void sendNotification(target, payload, {
        vapidDetails,
        urgency: 'high',
        timeout: 10000,
      }).catch((error: unknown) => {
        if (!db.isOpen) return
        if (error instanceof WebPushError && [404, 410].includes(error.statusCode)) {
          // A new subscription can replace this one while delivery is in flight.
          db.prepare(
            'DELETE FROM subscriptions WHERE endpoint=? AND device_id=? AND p256dh=? AND auth=?',
          ).run(endpoint, device_id, p256dh, auth)
        } else {
          console.warn(
            'Push delivery failed',
            error instanceof WebPushError ? error.statusCode : 'network error',
          )
        }
      })
    }
  })
}
