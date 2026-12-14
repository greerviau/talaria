import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ClientErrorStatusCode } from 'hono/utils/http-status'
import { z } from 'zod'
import { allowedOrigin, createDevice, passwordCheck, session, sessionCookie } from './auth.ts'
import type { Core } from './core.ts'
import { liveUpdates } from './live.ts'
import { fail, identifier, MAX_FILES_BYTES, MAX_FRAME, sendInput } from './protocol.ts'

type ClientEnv = { Variables: { deviceId: string } }
const login = z.strictObject({
  password: z.string().min(1),
  name: identifier,
  pushEndpoint: z.string().max(4096).optional(),
})
const answer = z.strictObject({
  requestId: identifier,
  answer: z.union([sendInput.shape.text, z.array(sendInput.shape.text)]),
})
const rename = z.strictObject({ title: sendInput.shape.text })
const stopAndDone = z.strictObject({ lastActivity: z.int() })
const action = z.enum(['read', 'stop', 'done', 'reopen', 'reopen-unread', 'rename', 'delete'])
const image = /^image\/(?:jpeg|png|gif|webp|avif)$/

async function json<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const result = schema.safeParse(await c.req.json().catch(() => null))
  if (!result.success) fail(400, 'Invalid request body')
  return result.data
}

export type UpdateService = {
  status: () => object
  check: (force: boolean) => Promise<object>
  install: (version: string, review: string) => object | undefined
}

const confirmation = z.strictObject({
  review: z.string().regex(/^[0-9a-f]{64}$/),
  password: z.string().min(1).max(16384),
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .max(64),
})

export function mountClient(
  app: Hono,
  core: Core,
  passwordHash: string,
  configure?: (app: Hono<ClientEnv>) => void,
  paused = () => false,
  updates?: UpdateService,
  version = 'development',
) {
  const api = new Hono<ClientEnv>()
  const { db } = core
  const check = passwordCheck(passwordHash)
  const live = liveUpdates(core)

  api.onError((err, c) => {
    if (
      'status' in err &&
      typeof err.status === 'number' &&
      err.status >= 400 &&
      err.status < 500
    ) {
      return c.json(
        { error: err.message || 'Invalid request' },
        err.status as ClientErrorStatusCode,
      )
    }
    console.error(err)
    return c.json({ error: 'Internal server error' }, 500)
  })
  api.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    c.header('X-Content-Type-Options', 'nosniff')
    if (!allowedOrigin(c.req.header())) return c.json({ error: 'Invalid origin' }, 403)
    await next()
  })
  api.post(
    '/api/login',
    bodyLimit({
      maxSize: 16 * 1024,
      onError: (c) => c.json({ error: 'Login exceeds 16 KiB' }, 413),
    }),
    async (c) => {
      const { password, name, pushEndpoint } = await json(c, login)
      const result = await check(password)
      if (paused()) return c.json({ error: 'Talaria is restarting' }, 503)
      if (result === 'limited') {
        c.header('Retry-After', '60')
        return c.json({ error: 'Too many attempts. Try again in a minute.' }, 429)
      }
      if (result !== 'valid') return c.json({ error: 'Incorrect password' }, 401)
      const { device, token } = createDevice(db, name)
      // Browser push survives a lost cookie. Move an existing opt-in without restoring revoked ones.
      if (pushEndpoint)
        db.prepare('UPDATE subscriptions SET device_id=? WHERE endpoint=?').run(
          device.id,
          pushEndpoint,
        )
      c.header('Set-Cookie', sessionCookie(c.req.header(), token))
      return c.json(device)
    },
  )

  api.use('/api/*', async (c, next) => {
    const device = session(db, c.req.header(), !paused())
    if (!device) return c.json({ error: 'Sign in required' }, 401)
    if (c.req.path === '/api/session')
      c.header('Set-Cookie', sessionCookie(c.req.header(), device.token))
    c.set('deviceId', device.id)
    await next()
  })
  api.use(
    '/api/*',
    bodyLimit({
      maxSize: MAX_FRAME,
      onError: (c) => c.json({ error: 'Request exceeds 32 MiB' }, 413),
    }),
  )
  api.use('/api/*', async (c, next) => {
    if (c.req.raw.body) {
      // Recheck after a slow upload in case another device revoked this one.
      await c.req.arrayBuffer()
      if (paused()) return c.json({ error: 'Talaria is restarting' }, 503)
      if (!session(db, c.req.header())) return c.json({ error: 'Sign in required' }, 401)
    }
    await next()
  })

  api.get('/api/session', (c) =>
    c.json(db.prepare('SELECT id,name FROM devices WHERE id=?').get(c.get('deviceId'))),
  )
  api.get('/api/devices', (c) =>
    c.json(
      db.prepare('SELECT id,name,last_seen AS lastSeen FROM devices ORDER BY last_seen DESC').all(),
    ),
  )

  function revoke(c: Context<ClientEnv>, id: string) {
    db.prepare('DELETE FROM devices WHERE id=?').run(id)
    live.revoke(id)
    if (id === c.get('deviceId')) c.header('Set-Cookie', sessionCookie(c.req.header(), ''))
    return c.body(null, 204)
  }
  api.post('/api/logout', (c) => revoke(c, c.get('deviceId')))
  api.delete('/api/devices/:id', (c) => revoke(c, c.req.param('id')))

  api.get('/api/chats', (c) => c.json(core.list()))
  api.get('/api/chats/:id', (c) => {
    const detail = core.detail(c.req.param('id'))
    if (!detail) fail(404, 'Chat not found')
    return c.json(detail)
  })
  api.get('/api/search', (c) => c.json(core.search(c.req.query('q') ?? '')))
  api.post('/api/send', async (c) => c.json(core.send(await json(c, sendInput))))
  api.post('/api/chats/:id/answer', async (c) => {
    const input = await json(c, answer)
    core.answer(c.req.param('id'), input.requestId, input.answer)
    return c.body(null, 204)
  })
  api.post('/api/chats/:id/stop-and-done', async (c) => {
    const { lastActivity } = await json(c, stopAndDone)
    core.stopAndDone(c.req.param('id'), lastActivity)
    return c.body(null, 204)
  })
  api.post('/api/chats/:id/:action', async (c) => {
    const parsed = action.safeParse(c.req.param('action'))
    if (!parsed.success) fail(404, 'Unknown action')
    const title = parsed.data === 'rename' ? (await json(c, rename)).title : undefined
    core.action(c.req.param('id'), parsed.data, title)
    return c.body(null, 204)
  })

  api.get('/api/files/:id', (c) => {
    const file = core.attachment(c.req.param('id'))
    if (!file) fail(404, 'File not found')
    const disposition = image.test(file.mime) ? 'inline' : 'attachment'
    const name = encodeURIComponent(file.name).replace(/'/g, '%27')
    c.header('Content-Disposition', `${disposition}; filename*=UTF-8''${name}`)
    c.header('Content-Security-Policy', "default-src 'none'; sandbox")
    c.header('Content-Type', file.mime)
    return c.body(new Uint8Array(file.data))
  })
  api.put('/api/agents/:id/photo', async (c) => {
    const mime = c.req.header('Content-Type') ?? ''
    if (!image.test(mime)) fail(415, 'Unsupported image type')
    const data = await c.req.bytes()
    if (!data.length) fail(400, 'Empty photo')
    if (data.length > MAX_FILES_BYTES) fail(413, 'Photo exceeds 20 MiB')
    core.setPhoto(c.req.param('id'), mime, data)
    return c.body(null, 204)
  })
  api.get('/api/agents/:id/photo', (c) => {
    const photo = core.photo(c.req.param('id'))
    if (!photo) fail(404, 'Photo not found')
    c.header('Content-Type', photo.mime)
    return c.body(new Uint8Array(photo.data))
  })

  api.get('/api/updates', (c) =>
    c.json(updates?.status() ?? { installed: version, enabled: false }),
  )
  if (updates) {
    api.post('/api/updates/check', async (c) => {
      const { force } = await json(c, z.strictObject({ force: z.boolean() }))
      const result = await updates.check(force)
      if (!session(db, c.req.header(), false)) return c.json({ error: 'Sign in required' }, 401)
      return c.json(result)
    })
    api.post('/api/updates/install', async (c) => {
      const input = await json(c, confirmation)
      const result = await check(input.password)
      if (!session(db, c.req.header(), false)) return c.json({ error: 'Sign in required' }, 401)
      if (result === 'limited') {
        c.header('Retry-After', '60')
        return c.json({ error: 'Too many attempts. Try again in a minute.' }, 429)
      }
      if (result !== 'valid') return c.json({ error: 'Incorrect password' }, 403)
      if (paused()) return c.json({ error: 'Talaria is restarting' }, 503)
      const state = updates.install(input.version, input.review)
      if (!state) return c.json({ error: 'Release unavailable. Check for updates again.' }, 409)
      return c.json(state, 202)
    })
  }
  configure?.(api)
  api.all('/api/*', (c) => c.json({ error: 'Not found' }, 404))
  app.route('/', api)
  return live
}
