import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { WebSocket } from 'ws'
import { hashPassword } from '../src/auth.ts'
import { startServer } from '../src/server.ts'

const password = 'test password'
let hash: string
let dir: string
let server: Awaited<ReturnType<typeof start>>

const updates = {
  status: () => ({ enabled: true }),
  check: async (force: boolean) => ({ force }),
  install: vi.fn((version: string) =>
    version === '1.2.3' ? { job: { id: 'test', version } } : undefined,
  ),
}

async function start(withUpdates = false) {
  const running = await startServer({
    updates: withUpdates ? updates : undefined,
    port: 0,
    dbPath: join(dir, 'test.db'),
    passwordHash: hash,
  })
  return { ...running, origin: `http://127.0.0.1:${running.port}` }
}

beforeAll(async () => {
  hash = await hashPassword(password)
})

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'talaria-client-'))
  server = await start()
})

afterEach(async () => {
  await server.close()
  rmSync(dir, { recursive: true, force: true })
})

function api(
  path: string,
  cookie = '',
  method = 'GET',
  data?: unknown,
  headers: Record<string, string> = {},
) {
  return fetch(`${server.origin}/api/${path}`, {
    method,
    headers: { cookie, origin: server.origin, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(data),
  })
}

async function login(name: string, headers?: Record<string, string>) {
  const response = await api('login', '', 'POST', { name, password }, headers)
  expect(response.status).toBe(200)
  const set = response.headers.get('set-cookie') ?? ''
  const device = await response.json()
  expect(device).toEqual({ id: expect.any(String), name })
  return { device, set, cookie: set.split(';')[0] ?? '' }
}

async function connect(cookie: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(`${server.origin.replace('http', 'ws')}/api/live`, {
    headers: { cookie, origin: server.origin, ...headers },
  })
  await once(ws, 'open')
  return ws
}

test('keeps a device across restarts and forgets it on logout', async () => {
  for (const path of [
    'session',
    'chats',
    'devices',
    'push',
    'search',
    'files/id',
    'agents/hermes/photo',
  ]) {
    expect((await api(path)).status).toBe(401)
  }
  await expect(connect('')).rejects.toThrow('401')
  const { device, cookie, set } = await login('phone')
  expect(set).toContain('HttpOnly')
  expect(set).toContain('SameSite=Strict')
  expect(set).toMatch(/Max-Age=\d{7,}/)
  expect(set).not.toContain('Secure')
  expect((await api('session', cookie)).headers.get('set-cookie')).toContain(cookie)
  const stored = server.core.db.prepare('SELECT session_hash FROM devices').get()
  expect(stored?.session_hash).toMatch(/^[a-f0-9]{64}$/)
  expect(stored?.session_hash).not.toBe(cookie.split('=')[1])
  await server.close()
  server = await start()
  expect(await (await api('session', cookie)).json()).toEqual(device)
  expect(await (await api('devices', cookie)).json()).toEqual([
    { ...device, lastSeen: expect.any(Number) },
  ])
  const out = await api('logout', cookie, 'POST')
  expect(out.headers.get('set-cookie')).toContain('Max-Age=0')
  expect((await api('session', cookie)).status).toBe(401)
  await expect(connect(cookie)).rejects.toThrow('401')
})

test('accepts matching proxy origins and rejects cross-origin login, mutations and live updates', async () => {
  const proxy = {
    'x-forwarded-proto': 'https',
    'x-forwarded-host': 'inbox.example.test',
    origin: 'https://inbox.example.test',
  }
  const { cookie, set } = await login('browser', proxy)
  expect(set).toContain('Secure')
  expect(set).toContain('Path=/')
  expect(set).toMatch(/^__Host-/)
  expect((await api('session', cookie, 'GET', undefined, proxy)).status).toBe(200)
  const ws = await connect(cookie, proxy)
  ws.close()
  const bad = { ...proxy, origin: 'https://elsewhere.example.test' }
  expect((await api('login', '', 'POST', { name: 'other', password }, bad)).status).toBe(403)
  expect((await api('logout', cookie, 'POST', undefined, bad)).status).toBe(403)
  await expect(connect(cookie, bad)).rejects.toThrow('403')
  const local = await login('dev')
  await expect(
    connect(local.cookie, { host: 'outside.example.test', origin: 'http://outside.example.test' }),
  ).rejects.toThrow('403')
  await expect(connect(local.cookie, { 'sec-fetch-site': 'same-site' })).rejects.toThrow('403')
  const vite = await connect(local.cookie, {
    host: 'localhost:5173',
    origin: 'http://localhost:5173',
  })
  vite.close()
  await expect(connect(local.cookie, { origin: 'http://localhost:5173' })).rejects.toThrow('403')
})

test('limits concurrent guesses before hashing and rejects malformed login input', async () => {
  expect((await api('login', '', 'POST', {})).status).toBe(400)
  expect(
    (await api('login', '', 'POST', { name: 'phone', password: 'x'.repeat(20000) })).status,
  ).toBe(413)
  await login('valid')
  const attempts = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      api('login', '', 'POST', { name: String(i), password: 'wrong' }),
    ),
  )
  expect(attempts.filter((r) => r.status === 401)).toHaveLength(5)
  expect(attempts.filter((r) => r.status === 429)).toHaveLength(1)
  const limited = await api('login', '', 'POST', { name: 'phone', password })
  expect(limited.status).toBe(429)
  expect(limited.headers.get('retry-after')).toBe('60')
})

test('broadcasts committed changes and tracks the visible conversation per connection', async () => {
  const { cookie } = await login('phone')
  const desktop = await login('desktop')
  const one = await connect(cookie)
  const two = await connect(cookie)
  const change = once(one, 'message')
  const { chatId } = await (
    await api('send', desktop.cookie, 'POST', { id: 'one', text: 'Hello' })
  ).json()
  expect(JSON.parse(String((await change)[0]))).toEqual({ type: 'change', chatId })
  expect(await (await api('chats', cookie)).json()).toMatchObject([
    { id: chatId, snippet: 'Hello' },
  ])
  one.send(JSON.stringify({ type: 'visible', chatId }))
  two.send(JSON.stringify({ type: 'visible', chatId: 'another' }))
  await expect.poll(() => server.visible(chatId)).toBe(true)
  await expect.poll(() => server.visible('another')).toBe(true)
  two.send(JSON.stringify({ type: 'visible', chatId: null }))
  await expect.poll(() => server.visible('another')).toBe(false)
  expect(server.visible(chatId)).toBe(true)
  one.close()
  await expect.poll(() => server.visible(chatId)).toBe(false)
})

test('revoking a lost device closes every tab and prevents replay, including unfinished requests', async () => {
  const phone = await login('phone')
  const desktop = await login('desktop')
  const first = await connect(phone.cookie)
  const second = await connect(phone.cookie)
  const closed = Promise.all([once(first, 'close'), once(second, 'close')])
  first.send(JSON.stringify({ type: 'visible', chatId: 'chat' }))
  await expect.poll(() => server.visible('chat')).toBe(true)

  const db = server.core.db
  db.prepare('UPDATE devices SET last_seen=0 WHERE id=?').run(phone.device.id)
  const body = JSON.stringify({ id: 'delayed', text: 'late' })
  const upload = request(`${server.origin}/api/send`, {
    method: 'POST',
    headers: { cookie: phone.cookie, 'content-length': Buffer.byteLength(body) },
  })
  const response = once(upload, 'response')
  upload.write(body.slice(0, 1))
  await expect
    .poll(
      () => db.prepare('SELECT last_seen FROM devices WHERE id=?').get(phone.device.id)?.last_seen,
    )
    .not.toBe(0)

  expect((await api(`devices/${phone.device.id}`, desktop.cookie, 'DELETE')).status).toBe(204)
  upload.end(body.slice(1))
  expect((await response)[0].statusCode).toBe(401)
  await closed
  expect(server.visible('chat')).toBe(false)
  await expect(connect(phone.cookie)).rejects.toThrow('401')
  expect((await api('send', phone.cookie, 'POST', { id: 'two', text: 'replay' })).status).toBe(401)
  expect(await (await api('chats', desktop.cookie)).json()).toEqual([])
})

test('serves files and avatar bytes, and routes chat changes and prompt answers through the core', async () => {
  const { cookie } = await login('desktop')
  const send = () =>
    api('send', cookie, 'POST', {
      id: 'draft',
      text: 'Look at this document',
      files: [
        {
          name: 'sample file.html',
          mime: 'text/html',
          data: Buffer.from('test').toString('base64'),
        },
        { name: 'image.png', mime: 'image/png', data: 'YWJj' },
      ],
    })
  const { chatId } = await (await send()).json()
  expect(await (await send()).json()).toEqual({ chatId })
  const chat = `chats/${chatId}`
  const detail = await (await api(chat, cookie)).json()
  expect(detail.messages).toHaveLength(1)
  expect(detail.messages[0].id).toBe('owner:draft')
  const file = await api(`files/${detail.messages[0].files[0].id}`, cookie)
  expect(file.headers.get('content-disposition')).toContain(
    "attachment; filename*=UTF-8''sample%20file.html",
  )
  expect(file.headers.get('x-content-type-options')).toBe('nosniff')
  expect(file.headers.get('content-security-policy')).toContain('sandbox')
  const image = await api(`files/${detail.messages[0].files[1].id}`, cookie)
  expect(image.headers.get('content-disposition')).toContain('inline')
  expect(await file.text()).toBe('test')

  const photo = 'agents/hermes/photo'
  const bytes = Uint8Array.of(0, 128, 255)
  const put = (mime: string) =>
    fetch(`${server.origin}/api/${photo}`, {
      method: 'PUT',
      headers: { cookie, 'content-type': mime },
      body: bytes,
    })
  expect((await put('image/svg+xml')).status).toBe(415)
  expect((await put('image/png')).status).toBe(204)
  expect(new Uint8Array(await (await api(photo, cookie)).arrayBuffer())).toEqual(bytes)
  const post = (path: string, data?: unknown) => api(`${chat}/${path}`, cookie, 'POST', data)
  expect((await post('rename', { title: 'Document' })).status).toBe(204)
  server.core.receive('hermes', {
    type: 'prompt',
    id: 'prompt',
    chatId,
    requestId: 'p',
    kind: 'approval',
    text: 'Run?',
    options: ['once', 'deny'],
  })
  expect((await post('answer', { requestId: 'p', answer: 'always' })).status).toBe(400)
  const grant = () => post('answer', { requestId: 'p', answer: 'once' })
  expect((await grant()).status).toBe(204)
  expect((await grant()).status).toBe(409)
  server.core.receive('hermes', { type: 'complete', id: 'complete', chatId, outcome: 'success' })
  expect((await post('done')).status).toBe(204)
  expect(await (await api('search?q=document', cookie)).json()).toMatchObject([
    { chat: { id: chatId, state: 'done', title: 'Document', hasPhoto: true } },
  ])
  expect((await post('reopen')).status).toBe(204)
  expect((await post('delete')).status).toBe(204)
  expect((await api(chat, cookie)).status).toBe(404)
})

test('rejected upgrades release half-open clients and tolerate resets', async () => {
  for (const path of ['live', 'plugin']) {
    const socket = createConnection({ port: server.port, host: '127.0.0.1', allowHalfOpen: true })
    await once(socket, 'connect')
    const closed = once(socket, 'end')
    socket.write(
      `GET /api/${path} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
    )
    socket.resume()
    await closed
    socket.destroy()
  }
  expect((await api('health')).ok).toBe(true)
})

test('drops visibility when a device stops responding to heartbeats', async () => {
  await server.close()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    server = await start()
    const { cookie } = await login('phone')
    const ws = new WebSocket(`${server.origin.replace('http', 'ws')}/api/live`, {
      headers: { cookie, origin: server.origin },
      autoPong: false,
    })
    await once(ws, 'open')
    ws.send(JSON.stringify({ type: 'visible', chatId: 'active' }))
    await expect.poll(() => server.visible('active')).toBe(true)
    const ping = once(ws, 'ping')
    vi.advanceTimersByTime(30000)
    await ping
    expect(server.visible('active')).toBe(true)
    const closed = once(ws, 'close')
    vi.advanceTimersByTime(30000)
    await closed
    expect(server.visible('active')).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})

test('only the signed-in owner can confirm a known release, without accepting commands or URLs', async () => {
  const { cookie } = await login('phone')
  expect(await (await api('updates', cookie)).json()).toMatchObject({ enabled: false })
  await server.close()
  server = await start(true)
  const confirm = (body: object, token = cookie, origin = server.origin) =>
    api('updates/install', token, 'POST', body, { origin })
  const input = { password, review: 'a'.repeat(64), version: '1.2.3' }
  expect((await api('updates')).status).toBe(401)
  expect((await confirm(input, '')).status).toBe(401)
  expect((await confirm(input, cookie, 'https://example.org')).status).toBe(403)
  expect((await confirm({ ...input, url: 'https://example.org' })).status).toBe(400)
  expect((await confirm({ ...input, version: 'main' })).status).toBe(400)
  expect((await confirm({ ...input, password: 'incorrect' })).status).toBe(403)
  expect(updates.install).not.toHaveBeenCalled()
  expect(await (await api('updates/check', cookie, 'POST', { force: true })).json()).toEqual({
    force: true,
  })
  expect((await confirm({ ...input, version: '1.0.0' })).status).toBe(409)
  const accepted = await confirm(input)
  expect(accepted.status).toBe(202)
  expect(await accepted.json()).toEqual({ job: { version: '1.2.3', id: 'test' } })
  await api('logout', cookie, 'POST')
  expect((await confirm(input)).status).toBe(401)
  expect(updates.install).toHaveBeenCalledTimes(2)
})

test('rate limits repeated update confirmation attempts without logging the device out', async () => {
  await server.close()
  server = await start(true)
  const { cookie } = await login('phone')
  for (let i = 0; i < 6; i++) {
    const response = await api('updates/install', cookie, 'POST', {
      version: '1.2.3',
      review: 'a'.repeat(64),
      password: 'wrong',
    })
    expect(response.status).toBe(i === 5 ? 429 : 403)
  }
  expect((await api('session', cookie)).status).toBe(200)
})
