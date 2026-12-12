import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import { z } from 'zod'
import { allowedOrigin, session } from './auth.ts'
import type { Core } from './core.ts'
import { identifier } from './protocol.ts'

const visibility = z.object({ type: z.literal('visible'), chatId: identifier.nullable() })

interface Client {
  deviceId: string
  chatId: string | null
  alive: boolean
}

export function liveUpdates(core: Core) {
  const server = new WebSocketServer({
    noServer: true,
    path: '/api/live',
    maxPayload: 4096,
    clientTracking: false,
  })
  const clients = new Map<WebSocket, Client>()

  function disconnect(ws: WebSocket) {
    clients.delete(ws)
    ws.terminate()
  }

  // A phone can leave the network without a close frame.
  const heartbeat = setInterval(() => {
    for (const [ws, client] of clients) {
      if (!client.alive) {
        disconnect(ws)
        continue
      }
      client.alive = false
      ws.ping()
    }
  }, 30_000).unref()

  const unsubscribe = core.onChange((chatId) => {
    const change = JSON.stringify({ type: 'change', chatId })
    for (const ws of clients.keys()) {
      if (ws.readyState === WebSocket.OPEN) ws.send(change)
    }
  })

  return {
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
      if (!allowedOrigin(req.headers)) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
        return
      }
      const device = session(core.db, req.headers)
      if (!device) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        return
      }
      server.handleUpgrade(req, socket, head, (ws) => {
        const client: Client = { deviceId: device.id, chatId: null, alive: true }
        clients.set(ws, client)
        ws.on('close', () => clients.delete(ws))
        ws.on('error', () => disconnect(ws))
        ws.on('pong', () => {
          client.alive = true
        })
        ws.on('message', (data, binary) => {
          try {
            if (binary) return disconnect(ws)
            client.chatId = visibility.parse(JSON.parse(data.toString())).chatId
          } catch {
            disconnect(ws)
          }
        })
      })
    },
    visible(chatId: string) {
      for (const client of clients.values()) {
        if (client.chatId === chatId) return true
      }
      return false
    },
    revoke(deviceId: string) {
      for (const [ws, client] of clients) {
        if (client.deviceId === deviceId) disconnect(ws)
      }
    },
    close() {
      clearInterval(heartbeat)
      unsubscribe()
      for (const ws of clients.keys()) disconnect(ws)
      server.close()
    },
  }
}
