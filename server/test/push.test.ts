import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { Hono } from 'hono'
import { beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { generateRequestDetails, generateVAPIDKeys, sendNotification, WebPushError } from 'web-push'
import { createDevice, hashPassword } from '../src/auth.ts'
import { mountClient } from '../src/client.ts'
import { Core } from '../src/core.ts'
import { mountPush } from '../src/push.ts'

vi.mock(import('web-push'), async (original) => ({
  ...(await original()),
  sendNotification: vi.fn(),
}))

const phone = 'https://fcm.googleapis.com/fcm/send/phone'
const mac = 'https://web.push.apple.com/mac'
const send = vi.mocked(sendNotification)
let passwordHash: string

beforeAll(async () => {
  passwordHash = await hashPassword(randomUUID())
})

beforeEach(() => {
  send.mockReset().mockResolvedValue({ statusCode: 201, body: '', headers: {} })
})

function setup(path = ':memory:') {
  const core = new Core(path)
  const app = new Hono()
  const visible = vi.fn((_id: string) => false)
  const client = mountClient(app, core, passwordHash, (api) => mountPush(api, core, visible))
  function close() {
    if (!core.db.isOpen) return
    client.close()
    core.close()
  }
  onTestFinished(close)
  function device(name: string) {
    const { token, device } = createDevice(core.db, name)
    function request(method = 'GET', input?: unknown) {
      return app.request('/api/push', {
        method,
        headers: {
          host: 'localhost',
          cookie: `talaria=${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
      })
    }
    async function subscribe(endpoint: string) {
      const keys = {
        auth: randomBytes(16).toString('base64url'),
        p256dh: generateVAPIDKeys().publicKey,
      }
      const response = await request('POST', { endpoint, keys, expirationTime: null })
      expect(response.status).toBe(204)
    }
    return { ...device, subscribe, request }
  }
  return { core, app, visible, device, close }
}

test('keeps the signing key and subscriptions across restarts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'talaria-push-'))
  onTestFinished(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'db')
  const first = setup(file)
  const android = first.device('Android')
  await android.subscribe(phone)
  const config = await (await android.request()).json()
  expect(config).toEqual({ publicKey: expect.any(String), endpoints: [phone] })
  first.close()
  const { core } = setup(file)
  core.receive('hermes', { type: 'message', id: '1', messageId: '1', text: 'New report' })
  expect(send).toHaveBeenCalledOnce()
  const call = send.mock.calls[0]
  if (!call || typeof call[1] !== 'string') throw new Error('Expected a push payload')
  const [target, payload, options] = call
  expect(target.endpoint).toBe(phone)
  expect(options?.vapidDetails?.publicKey).toBe(config.publicKey)
  const request = generateRequestDetails(target, payload, options)
  expect(request.headers.Authorization).toContain(config.publicKey)
  expect(request.body.includes('New report')).toBe(false)
})

test('requires a signed-in device and rejects unsafe endpoints and invalid keys', async () => {
  const { app, device } = setup()
  const response = await app.request('/api/push', { headers: { host: 'localhost' } })
  expect(response.status).toBe(401)
  const { request } = device('Android')
  const keys = {
    auth: randomBytes(16).toString('base64url'),
    p256dh: generateVAPIDKeys().publicKey,
  }
  for (const endpoint of [
    'http://fcm.googleapis.com/fcm/send/test',
    'https://127.0.0.1/endpoint',
    'https://fcm.googleapis.com.example.org/endpoint',
    'https://fcm.googleapis.com:8443/endpoint',
    'https://name@web.push.apple.com/endpoint',
    'blob:https://web.push.apple.com/endpoint',
    'invalid',
  ]) {
    expect((await request('POST', { endpoint, keys })).status).toBe(400)
  }
  expect(
    (await request('POST', { endpoint: phone, keys: { ...keys, p256dh: 'a'.repeat(87) } })).status,
  ).toBe(400)
})

test('delivers once per device on Inbox entry, never for interim updates or Reopen', async () => {
  const { core, device } = setup()
  const android = device('Android')
  await android.subscribe(phone)
  await android.subscribe(phone)
  await device('Desktop').subscribe(mac)
  const { chatId } = core.send({ id: '1', text: 'Status?' })
  core.receive('hermes', {
    type: 'message',
    chatId,
    id: '2',
    messageId: '2',
    text: 'Checking',
    interim: true,
  })
  core.receive('hermes', { type: 'message', chatId, id: '3', messageId: '3', text: 'Finished' })
  expect(send).not.toHaveBeenCalled()
  core.receive('hermes', { type: 'complete', chatId, id: '4', outcome: 'success' })
  expect(send.mock.calls.map(([target]) => target.endpoint).sort()).toEqual([phone, mac])
  expect(JSON.parse(String(send.mock.calls[0]?.[1]))).toEqual({
    chatId,
    title: 'Status?',
    body: 'Finished',
  })
  core.action(chatId, 'read')
  core.action(chatId, 'done')
  core.action(chatId, 'reopen')
  expect(send).toHaveBeenCalledTimes(2)
})

test('visibility on any device silences only that conversation for everyone', async () => {
  const { core, visible, device } = setup()
  await device('Android').subscribe(phone)
  await device('Desktop').subscribe(mac)
  const { chatId } = core.send({ id: '1', text: 'Status?' })
  visible.mockImplementation((id) => id === chatId)
  core.receive('hermes', { type: 'complete', chatId, id: '2', outcome: 'success' })
  expect(send).not.toHaveBeenCalled()
  core.receive('hermes', { type: 'message', id: '3', messageId: '3', text: 'New chat' })
  expect(send).toHaveBeenCalledTimes(2)
})

test('unsubscribing is device-scoped and revocation removes subscriptions', async () => {
  const { core, device } = setup()
  const android = device('Android')
  const desktop = device('Desktop')
  await android.subscribe(phone)
  await desktop.subscribe(mac)
  await android.request('DELETE', { endpoint: mac })
  expect(await (await desktop.request()).json()).toMatchObject({ endpoints: [mac] })
  await desktop.request('DELETE', { endpoint: mac })
  core.db.prepare('DELETE FROM devices WHERE id=?').run(android.id)
  core.receive('hermes', { type: 'message', id: '1', messageId: '1', text: 'New chat' })
  expect(send).not.toHaveBeenCalled()
})

test('drops gone subscriptions and keeps transient failures', async () => {
  const { core, device } = setup()
  const android = device('Android')
  await android.subscribe(phone)
  await android.subscribe(mac)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  onTestFinished(() => {
    warn.mockRestore()
  })
  send.mockImplementation(async ({ endpoint }) => {
    throw new WebPushError('Rejected', endpoint === phone ? 410 : 503, {}, '', endpoint)
  })
  core.receive('hermes', { type: 'message', id: '1', messageId: '1', text: 'New chat' })
  await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce())
  expect(await (await android.request()).json()).toMatchObject({ endpoints: [mac] })
})

test('a late rejection does not remove a replacement subscription', async () => {
  const { core, device } = setup()
  const android = device('Android')
  await android.subscribe(phone)
  send.mockImplementationOnce(async () => {
    await android.subscribe(phone)
    throw new WebPushError('Gone', 404, {}, '', phone)
  })
  core.receive('hermes', { type: 'message', id: '1', messageId: '1', text: 'New chat' })
  await expect(send.mock.results[0]?.value).rejects.toMatchObject({ statusCode: 404 })
  expect(await (await android.request()).json()).toMatchObject({ endpoints: [phone] })
})

test('the worker displays the preview and a tap opens the exact chat in a closed app', async () => {
  const listeners = new Map()
  const showNotification = vi.fn().mockResolvedValue(undefined)
  const openWindow = vi.fn().mockResolvedValue(undefined)
  const self = {
    addEventListener: listeners.set.bind(listeners),
    registration: { showNotification },
    clients: { openWindow },
  }
  runInNewContext(readFileSync(new URL('../../web/public/push.js', import.meta.url), 'utf8'), {
    self,
  })
  const payload = { title: 'Status', body: 'Finished', chatId: 'a/b' }
  const waitUntil = vi.fn()
  listeners.get('push')({ data: { json: () => payload }, waitUntil })
  expect(showNotification).toHaveBeenCalledWith(
    'Status',
    expect.objectContaining({ body: 'Finished' }),
  )
  const notification = { ...showNotification.mock.calls[0]?.[1], close: vi.fn() }
  listeners.get('notificationclick')({ notification, waitUntil })
  await waitUntil.mock.lastCall?.[0]
  expect(openWindow).toHaveBeenCalledWith('/chat/a%2Fb')
})
