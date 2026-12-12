import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { mountClient, type UpdateService } from './client.ts'
import { Core } from './core.ts'
import { mountPlugin } from './plugin.ts'
import { mountPush } from './push.ts'
import { mountWeb } from './web.ts'

export interface ServerOptions {
  port: number
  dbPath?: string
  secret?: string
  passwordHash?: string
  webRoot?: string
  version?: string
  updates?: UpdateService
  paused?: () => boolean
}

export interface RunningServer {
  port: number
  core: Core
  visible(chatId: string): boolean
  close(): Promise<void>
}

/** Binds to loopback only. Remote access goes through Tailscale Serve. */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const app = new Hono()
  const core = new Core(options.dbPath ?? ':memory:')
  const paused = options.paused ?? (() => false)
  const plugin = mountPlugin(core, options.secret, paused)
  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      pid: process.pid,
      version: options.version,
      gateway: plugin.gateway(),
      pluginSha256: plugin.gateway() ? plugin.digest() : undefined,
    }),
  )
  app.use('/api/*', async (c, next) => {
    if (paused() && !(c.req.method === 'GET' && c.req.path === '/api/updates'))
      return c.json({ error: 'Talaria is restarting. Retry shortly.' }, 503)
    await next()
  })

  let client: ReturnType<typeof mountClient> | undefined
  function dispose() {
    client?.close()
    plugin.close()
    core.close()
  }
  try {
    if (options.passwordHash)
      client = mountClient(
        app,
        core,
        options.passwordHash,
        (api) => mountPush(api, core, (id) => client?.visible(id) ?? false),
        paused,
        options.updates,
        options.version,
      )
    if (options.webRoot) mountWeb(app, options.webRoot)
    const server = await new Promise<ReturnType<typeof serve>>((resolve, reject) => {
      const starting = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: options.port }, () =>
        resolve(starting),
      )
      starting.once('error', reject)
      starting.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
        socket.on('error', () => socket.destroy())
        socket.once('finish', () => socket.destroy())
        const path = req.url?.split('?')[0]
        if (path === '/api/live' && client && !paused()) return client.upgrade(req, socket, head)
        if (path === '/api/plugin') return plugin.upgrade(req, socket, head)
        socket.destroy()
      })
    })
    return {
      port: (server.address() as AddressInfo).port,
      core,
      visible: (chatId) => client?.visible(chatId) ?? false,
      async close() {
        client?.close()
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
