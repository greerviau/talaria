import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { parse, serialize } from 'hono/utils/cookie'

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    )
  })
}

export async function hashPassword(password: string) {
  if (!password) throw new Error('Password is required')
  const salt = randomBytes(16).toString('hex')
  const key = await derive(password, salt)
  return `scrypt-v1:${salt}:${key.toString('hex')}`
}

// There is one account. Reserve a slot before yielding to scrypt so a burst
// of concurrent logins cannot bypass the limit or exhaust the worker pool.
export function passwordCheck(hash: string) {
  const match = /^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(hash)
  const salt = match?.[1]
  const expected = match?.[2]
  if (!salt || !expected) throw new Error('Invalid password hash')
  let attempts: { until: number }[] = []
  return async (password: string) => {
    const now = Date.now()
    attempts = attempts.filter((attempt) => attempt.until > now)
    if (attempts.length >= 5) return 'limited'
    const attempt = { until: now + 60_000 }
    attempts.push(attempt)
    const key = await derive(password, salt)
    if (!timingSafeEqual(key, Buffer.from(expected, 'hex'))) return 'invalid'
    attempts = attempts.filter((entry) => entry !== attempt)
    return 'valid'
  }
}

// Serve supplies the original HTTPS authority. Vite preserves Host.
export function allowedOrigin(headers: IncomingHttpHeaders) {
  const site = headers['sec-fetch-site']
  if (site === 'cross-site' || site === 'same-site') return false
  const secure = headers['x-forwarded-proto'] === 'https'
  const host = secure ? (headers['x-forwarded-host'] ?? headers.host) : headers.host
  if (typeof host !== 'string') return false
  if (!secure && !/^(?:127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return false
  const expected = secure
    ? `https://${host.replace(/:443$/, '')}`
    : `http://${host.replace(/:80$/, '')}`
  return headers.origin === undefined || headers.origin === expected.toLowerCase()
}

function cookieName(headers: IncomingHttpHeaders) {
  return headers['x-forwarded-proto'] === 'https' ? '__Host-talaria' : 'talaria'
}

export function sessionCookie(headers: IncomingHttpHeaders, token: string) {
  return serialize(cookieName(headers), token, {
    path: '/',
    httpOnly: true,
    secure: headers['x-forwarded-proto'] === 'https',
    sameSite: 'Strict',
    maxAge: token ? 365 * 86400 : 0,
  })
}

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function createDevice(db: DatabaseSync, name: string) {
  const token = randomBytes(32).toString('base64url')
  const id = randomUUID()
  db.prepare('INSERT INTO devices(id,name,session_hash,last_seen) VALUES (?,?,?,?)').run(
    id,
    name,
    digest(token),
    Date.now(),
  )
  return { device: { id, name }, token }
}

export function session(db: DatabaseSync, headers: IncomingHttpHeaders, touch = true) {
  const name = cookieName(headers)
  const token = parse(headers.cookie ?? '', name)[name]
  if (!token) return
  const device = db
    .prepare('SELECT id,name,last_seen FROM devices WHERE session_hash=?')
    .get(digest(token))
  if (!device) return
  const now = Date.now()
  if (touch && now - Number(device.last_seen) >= 60_000) {
    db.prepare('UPDATE devices SET last_seen=? WHERE id=?').run(now, String(device.id))
  }
  return { id: String(device.id), name: String(device.name), token }
}
