import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { Core } from './core.ts'
import { mountPlugin } from './plugin.ts'

export interface ServerOptions {
  port: number
  dbPath?: string
  secret?: string
}

export interface RunningServer {
  port: number
  core: Core
  close(): Promise<void>
}

/** Binds to loopback only. Remote access goes through Tailscale Serve. */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const app = new Hono()
  const core = new Core(options.dbPath ?? ':memory:')
  const plugin = mountPlugin(core, options.secret)
  app.get('/api/health', (c) => c.json({ ok: true }))

  function dispose() {
    plugin.close()
    core.close()
  }
  try {
    const server = await new Promise<ReturnType<typeof serve>>((resolve, reject) => {
      const starting = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: options.port }, () =>
        resolve(starting),
      )
      starting.once('error', reject)
      starting.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
        socket.on('error', () => socket.destroy())
        socket.once('finish', () => socket.destroy())
        const path = req.url?.split('?')[0]
        if (path === '/api/plugin') return plugin.upgrade(req, socket, head)
        socket.destroy()
      })
    })
    return {
      port: (server.address() as AddressInfo).port,
      core,
      async close() {
        plugin.close()
        try {
          await new Promise<void>((resolve, reject) =>
            server.close((e) => (e ? reject(e) : resolve())),
          )
        } finally {
          core.close()
        }
      },
    }
  } catch (error) {
    dispose()
    throw error
  }
}
