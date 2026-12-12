import { serveStatic } from '@hono/node-server/serve-static'
import type { Hono } from 'hono'

export function mountWeb(app: Hono, root: string) {
  app.all('/api/*', (c) => c.notFound())
  app.use('*', async (c, next) => {
    c.header(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "img-src 'self' blob: data:",
        "style-src 'self' 'unsafe-inline'",
        "object-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
      ].join('; '),
    )
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    await next()
    c.header(
      'Cache-Control',
      c.res.ok && c.req.path.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
    )
  })
  app.get('/chat/:id', serveStatic({ root, path: 'index.html' }))
  app.get('*', serveStatic({ root }))
}
