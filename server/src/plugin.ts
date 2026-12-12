import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import type { Core } from './core.ts'
import { frame, hello, identifier, MAX_FRAME } from './protocol.ts'

function authorized(req: IncomingMessage, secret?: string) {
  if (!secret || req.headers.origin !== undefined) return false
  const expected = Buffer.from(`Bearer ${secret}`)
  const actual = Buffer.from(req.headers.authorization ?? '')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function mountPlugin(core: Core, secret?: string, paused = () => false) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME })
  const gateways = new Map<string, WebSocket>()

  let instanceId: string | undefined
  let pluginSha256: string | undefined

  function connect(ws: WebSocket) {
    let agent: string | undefined
    let inFlight: string | undefined
    let recovering: string | undefined
    let alive = true
    let waiting: NodeJS.Timeout | undefined
    const handshake = setTimeout(() => ws.terminate(), 10_000)
    let unsubscribe: (() => void) | undefined

    function deliver() {
      if (
        paused() ||
        recovering ||
        !agent ||
        gateways.get(agent) !== ws ||
        ws.readyState !== WebSocket.OPEN
      )
        return
      if (inFlight && core.db.prepare('SELECT 1 FROM commands WHERE id=?').get(inFlight)) return
      const command = core.nextCommand(agent)
      inFlight = command?.id
      if (command) ws.send(command.payload)
    }

    const timer = setInterval(() => {
      if (!alive) return ws.terminate()
      alive = false
      ws.ping()
      inFlight = undefined
      deliver()
    }, 30_000)
    ws.on('pong', () => {
      alive = true
    })
    ws.on('close', () => {
      clearTimeout(handshake)
      clearInterval(timer)
      clearInterval(waiting)
      unsubscribe?.()
      if (agent && gateways.get(agent) === ws) gateways.delete(agent)
    })
    ws.on('error', () => ws.terminate())

    ws.on('message', (data, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return
      if (binary) return ws.close(1003, 'Expected text')
      let raw: unknown
      try {
        raw = JSON.parse(data.toString())
      } catch {
        return ws.close(1007, 'Invalid JSON')
      }
      try {
        if (!agent) {
          const parsed = hello.safeParse(raw)
          if (!parsed.success) return ws.close(1008, 'Expected v1 hello')
          clearTimeout(handshake)
          agent = parsed.data.agent
          const gateway = parsed.data.role === 'gateway'
          if (gateway) {
            gateways.get(agent)?.terminate()
            gateways.set(agent, ws)
            if (agent === 'hermes') {
              instanceId = parsed.data.instanceId
              pluginSha256 = parsed.data.pluginSha256
            }
          }
          // Authenticate during health checks, but do not release the gateway
          // outbox or touch the database until the switch has committed.
          const resume = () => {
            if (paused() || !agent || ws.readyState !== WebSocket.OPEN) return
            clearInterval(waiting)
            waiting = undefined
            core.register(agent, parsed.data.name)
            ws.send(JSON.stringify({ type: 'ready', version: 1 }))
            if (gateway) {
              const instance = parsed.data.instanceId
              if (instance && !core.started(agent, instance)) recovering = instance
              unsubscribe = core.onChange(deliver)
              deliver()
            }
          }
          if (paused())
            waiting = setInterval(() => {
              try {
                resume()
              } catch {
                ws.terminate()
              }
            }, 200)
          else resume()
          return
        }

        if (waiting || paused()) return ws.close(1012, 'Retry after update')
        const parsed = frame.safeParse(raw)
        if (!parsed.success) {
          const id = identifier.safeParse((raw as { id?: unknown } | null)?.id)
          if (!id.success) return ws.close(1008, 'Invalid frame')
          return ws.send(
            JSON.stringify({
              type: 'error',
              id: id.data,
              code: 'invalid',
              message: 'Invalid frame',
            }),
          )
        }
        const event = parsed.data
        if (event.type === 'restart') {
          if (gateways.get(agent) !== ws) return ws.close(1008, 'Gateway required')
          core.restart(agent, event.id)
          ws.send(JSON.stringify({ type: 'ack', id: event.id }))
          if (recovering === event.id) recovering = undefined
          deliver()
          return
        }
        if (event.type === 'ack' || event.type === 'error') {
          if (gateways.get(agent) !== ws || inFlight !== event.id) return
          core.settle(agent, event.id, event.type === 'error' ? event.message : undefined)
          deliver()
          return
        }
        try {
          const chatId = core.receive(agent, event)
          ws.send(JSON.stringify({ type: 'ack', id: event.id, chatId }))
        } catch (error) {
          if (!(error instanceof Error && 'status' in error)) throw error
          ws.send(
            JSON.stringify({
              type: 'error',
              id: event.id,
              code: String(error.status),
              message: error.message,
            }),
          )
        }
      } catch (error) {
        console.error('Plugin transaction failed', error)
        ws.close(1011, 'Retry after reconnect')
      }
    })
  }

  function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    if (!authorized(req, secret)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      return
    }
    sockets.handleUpgrade(req, socket, head, connect)
  }

  return {
    upgrade,
    digest: () => pluginSha256,
    gateway: () => (gateways.get('hermes')?.readyState === WebSocket.OPEN ? instanceId : undefined),
    close() {
      for (const ws of sockets.clients) ws.terminate()
      sockets.close()
    },
  }
}
