import { existsSync, readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// Match Hermes v0.23.2's control protocol. Never fall back to a stale state file.
function control(home: string, verb: 'identify' | 'active-work' | 'status') {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const path = join(home, 'gateway.sock')
    const socket = createConnection(
      existsSync(path) ? path : readFileSync(`${path}.path`, 'utf8').trim(),
    )
    const deadline = setTimeout(() => socket.destroy(new Error('Gateway timeout')), 6000)
    let response = ''
    socket.on('connect', () => socket.write(`${JSON.stringify({ verb, protocol: 1, id: 1 })}\n`))
    socket.setEncoding('utf8')
    socket.on('data', (part) => {
      response += part
      if (response.length > 1024 * 1024) return socket.destroy()
      if (!response.includes('\n')) return
      try {
        const reply = JSON.parse(response)
        if (reply?.protocol === 1 && reply.ok === true && reply.result) resolve(reply.result)
      } catch {
        // The close handler rejects malformed and incomplete replies.
      }
      socket.destroy()
    })
    socket.on('error', reject)
    socket.on('close', () => {
      clearTimeout(deadline)
      reject(new Error('Invalid gateway reply'))
    })
  })
}

export async function assertIdle(home: string, data: string, managed = false) {
  const [identity, work] = await Promise.all([
    control(home, 'identify'),
    control(home, 'active-work'),
  ]).catch(() => {
    throw new Error('Cannot verify Hermes activity. Retry when the gateway is online.')
  })
  if (managed && identity.supervisor !== 'systemd')
    throw new Error('Plugin updates require a systemd-managed Hermes gateway.')
  if (identity.code_version !== '0.23.2') throw new Error('Updates require Hermes 0.23.2.')
  if (
    !Number.isSafeInteger(identity.pid) ||
    identity.pid !== work.pid ||
    identity.state === 'draining' ||
    work.active_agents !== 0 ||
    !Array.isArray(work.active_work) ||
    work.active_work.length
  )
    throw new Error('Hermes may be busy. Retry when all channels are idle.')
  const db = new DatabaseSync(join(data, 'talaria.db'), { readOnly: true })
  try {
    if (
      db
        .prepare(
          "SELECT 1 FROM commands UNION ALL SELECT 1 FROM pending UNION ALL SELECT 1 FROM conversations WHERE active=1 OR state='working' LIMIT 1",
        )
        .get()
    )
      throw new Error(
        'Resolve pending prompts and wait for Talaria messages to finish. Then retry.',
      )
    return identity.instance_id
  } finally {
    db.close()
  }
}

export async function unchangedGateway(home: string, before: unknown) {
  if (typeof before !== 'string' || !before) return false
  const [identity, status] = await Promise.all([control(home, 'identify'), control(home, 'status')])
  return (
    identity.instance_id === before &&
    identity.state === 'ready' &&
    status.answering_pid === identity.pid &&
    status.restart_requested === false &&
    status.gateway_state === 'running'
  )
}
