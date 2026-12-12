import { createHash, randomUUID } from 'node:crypto'
import { existsSync, linkSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compatible, latest, type Manifest, newer, pluginDigest } from './release.ts'

export type Job = {
  id: string
  version: string
  sha256: string
  restartGateway: boolean
  phase:
    | 'queued'
    | 'downloading'
    | 'verifying'
    | 'installing'
    | 'checking'
    | 'rolling-back'
    | 'succeeded'
    | 'rolled-back'
    | 'failed'
    | 'recovery-failed'
  recoveries?: number
  message?: string
}

function review(manifest: Manifest, restartGateway: boolean) {
  return createHash('sha256').update(JSON.stringify({ manifest, restartGateway })).digest('hex')
}

type Cache = { checkedAt: number; manifest?: Manifest; stale?: boolean }

export function read<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
}

// A hard link publishes a complete request to systemd exactly once, even
// when two devices confirm the same version concurrently.
export function save(path: string, value: unknown, exclusive = false) {
  const tmp = `${path}.${randomUUID()}`
  try {
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx', flush: true })
    if (exclusive) linkSync(tmp, path)
    else renameSync(tmp, path)
  } finally {
    rmSync(tmp, { force: true })
  }
}

export function updates(data: string, plugin: string, installed: string, fetcher = fetch) {
  const cachePath = join(data, 'releases.json')
  const pending = join(data, 'update.pending')
  const result = join(data, 'update.result')
  const key = readFileSync(join(data, 'release.pub'), 'utf8')
  let checking: Promise<void> | undefined

  function status() {
    const cache = read<Cache>(cachePath)
    const job = read<Job>(pending) ?? read<Job>(result)
    const manifest = cache?.manifest
    let release:
      | { version: string; notes: string; compatible: boolean; restartGateway: boolean }
      | undefined
    if (manifest) {
      try {
        release = {
          version: manifest.version,
          notes: manifest.notes,
          compatible: compatible(manifest),
          restartGateway: pluginDigest(plugin) !== manifest.pluginSha256,
        }
      } catch {
        release = {
          version: manifest.version,
          notes: manifest.notes,
          compatible: false,
          restartGateway: true,
        }
      }
    }
    return {
      installed,
      enabled: true,
      checkedAt: cache?.checkedAt,
      stale: cache?.stale,
      error: cache?.stale ? 'Could not verify the latest release. Check again later.' : undefined,
      latest: release &&
        manifest && { ...release, review: review(manifest, release.restartGateway) },
      job: job && { id: job.id, version: job.version, phase: job.phase, message: job.message },
    }
  }

  async function check(force: boolean) {
    const cache = read<Cache>(cachePath)
    if (checking) await checking
    else if (force || !cache || Date.now() - cache.checkedAt >= 86400000) {
      checking = latest(key, fetcher)
        .then(
          (manifest) => save(cachePath, { manifest, checkedAt: Date.now() }),
          () => save(cachePath, { manifest: cache?.manifest, checkedAt: Date.now(), stale: true }),
        )
        .finally(() => {
          checking = undefined
        })
      await checking
    }
    return status()
  }

  function install(version: string, confirmed: string) {
    const active = read<Job>(pending)
    if (active) return active.version === version ? status() : undefined
    const cache = read<Cache>(cachePath)
    const m = cache?.manifest
    if (
      !m ||
      cache.stale ||
      m.version !== version ||
      !newer(version, installed) ||
      !compatible(m) ||
      existsSync(join(data, 'cutover.json'))
    )
      return
    const restartGateway = pluginDigest(plugin) !== m.pluginSha256
    if (review(m, restartGateway) !== confirmed) return
    const job: Job = {
      id: randomUUID(),
      version,
      sha256: m.sha256,
      phase: 'queued',
      restartGateway,
    }
    save(pending, job, true)
    return status()
  }
  return { status, check, install }
}
