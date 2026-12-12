import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { startServer } from '../src/server.ts'

test('deep links serve the shell and missing assets and API calls stay 404', async () => {
  const webRoot = mkdtempSync(join(tmpdir(), 'talaria-web-'))
  writeFileSync(join(webRoot, 'index.html'), '<title>Inbox</title>')
  const server = await startServer({ port: 0, webRoot })
  const url = `http://127.0.0.1:${server.port}`
  try {
    for (const path of ['/', '/chat/123']) {
      const response = await fetch(url + path)
      expect(response.headers.get('content-type')).toMatch(/^text\/html/)
      expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
      expect(await response.text()).toContain('Inbox')
    }
    for (const path of ['/api/chats', '/assets/missing.js']) {
      const response = await fetch(url + path)
      expect(response.status).toBe(404)
      expect(response.headers.get('cache-control') ?? '').not.toContain('immutable')
    }
  } finally {
    await server.close()
    rmSync(webRoot, { recursive: true })
  }
})
