import type { AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'

export interface ServerOptions {
  port: number
}

export interface RunningServer {
  port: number
  close(): Promise<void>
}

/** Binds to loopback only. Remote access goes through Tailscale Serve. */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const app = new Hono()
  app.get('/api/health', (c) => c.json({ ok: true }))

  const server = await new Promise<ReturnType<typeof serve>>((resolve, reject) => {
    const starting = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: options.port }, () =>
      resolve(starting),
    )
    starting.once('error', reject)
  })
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  }
}
