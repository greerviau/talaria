import { afterEach, expect, test } from 'vitest'
import { type RunningServer, startServer } from '../src/server.ts'

let server: RunningServer | undefined

afterEach(async () => {
  await server?.close()
  server = undefined
})

test('answers a health check on loopback', async () => {
  server = await startServer({ port: 0 })
  const response = await fetch(`http://127.0.0.1:${server.port}/api/health`)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ ok: true, pid: process.pid })
})

test('reports a port that is already in use', async () => {
  server = await startServer({ port: 0 })
  await expect(startServer({ port: server.port })).rejects.toThrow('EADDRINUSE')
})
