import {
  closeSync,
  cpSync,
  existsSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'

export type CutoverHost = {
  data: string
  plugin: string
  idle: () => Promise<void>
  systemctl: (...args: string[]) => void
  restartGateway: () => void
  refused?: () => Promise<boolean>
  ready: (version: string) => Promise<void>
  phase: (name: 'installing' | 'checking' | 'rolling-back') => void
}

export class RolledBack extends Error {}
export class RecoveryFailed extends Error {}

const service = 'talaria.service'
type Journal = { version: string; app: string; plugin?: string }

function journal(host: CutoverHost) {
  return join(host.data, 'cutover.json')
}

function sync(path: string) {
  const fd = openSync(path, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function marker(path: string) {
  writeFileSync(path, '', { flag: 'wx', flush: true })
  sync(dirname(path))
}

function remove(path: string) {
  unlinkSync(path)
  sync(dirname(path))
}

function checkSpace(directory: string, bytes: number) {
  const { bavail, bsize } = statfsSync(directory)
  // Leave room for the journal, SQLite sidecars and service startup.
  if (bavail * bsize < bytes + 16 * 1024 * 1024) throw new Error('Insufficient disk space')
}

function size(path: string): number {
  const stat = lstatSync(path)
  if (stat.isFile()) return stat.size
  if (!stat.isDirectory()) throw new Error(`Unexpected file type: ${path}`)
  return readdirSync(path).reduce((sum, name) => sum + size(join(path, name)), 0)
}

function checkDatabaseSpace(host: CutoverHost, extra = 0) {
  const db = join(host.data, 'talaria.db')
  const stat = lstatSync(db)
  if (!stat.isFile() || !stat.size) throw new Error('Invalid Talaria database')
  const wal = lstatSync(`${db}-wal`, { throwIfNoEntry: false })
  if (wal && !wal.isFile()) throw new Error('Invalid Talaria WAL')
  checkSpace(host.data, stat.size + (wal?.size ?? 0) + extra)
}

async function snapshot(host: CutoverHost, work: string) {
  checkDatabaseSpace(host)
  const db = new DatabaseSync(join(host.data, 'talaria.db'), { readOnly: true })
  try {
    await backup(db, join(work, 'talaria.db'))
  } finally {
    db.close()
  }
}

function swap(live: string, work: string) {
  renameSync(live, join(work, 'old'))
  sync(work)
  renameSync(join(work, 'new'), live)
  sync(dirname(live))
}

function restore(live: string, work: string) {
  const old = join(work, 'old')
  if (!existsSync(old)) return
  // Both renames can be interrupted. Keep old until it is back in place.
  if (existsSync(live)) renameSync(live, join(work, 'new'))
  renameSync(old, live)
  sync(dirname(live))
  sync(work)
}

function clean(directory: string) {
  try {
    rmSync(directory, { recursive: true, force: true })
  } catch {
    // Cleanup after releasing the write gate must never trigger rollback.
  }
}

function finish(host: CutoverHost, app: string, plugin?: string) {
  remove(journal(host))
  clean(app)
  if (plugin) clean(plugin)
}

async function rollback(host: CutoverHost, record: Journal) {
  const app = join(host.data, record.app)
  const plugin = record.plugin && join(dirname(host.plugin), record.plugin)
  if (!lstatSync(app).isDirectory() || (plugin && !lstatSync(plugin).isDirectory()))
    throw new Error('Missing cutover directory')
  if (existsSync(join(app, 'stopping'))) {
    try {
      host.phase('rolling-back')
    } catch {
      // A status write failure must not prevent recovery.
    }
    if (existsSync(join(app, 'old')) || (plugin && existsSync(join(plugin, 'old'))))
      host.systemctl('stop', service)
    if (plugin) restore(host.plugin, plugin)
    restore(join(host.data, 'app'), app)
    // Compatible releases share the live database. Never rewind accepted writes.
    host.systemctl('start', service)
    const gateway = join(app, 'gateway')
    if (existsSync(gateway)) {
      await host.idle()
      host.restartGateway()
      remove(gateway)
    }
    await host.ready(record.version)
  }
  finish(host, app, plugin)
}

export async function recover(host: CutoverHost): Promise<boolean> {
  try {
    const file = journal(host)
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (!stat) return false
    if (!stat.isFile()) throw new Error('Invalid cutover journal')
    const record = JSON.parse(readFileSync(file, 'utf8'))
    const valid = (name: unknown) =>
      typeof name === 'string' && /^\.talaria-[a-zA-Z0-9]{6}$/.test(name)
    if (
      !valid(record.app) ||
      (record.plugin !== undefined && !valid(record.plugin)) ||
      typeof record.version !== 'string' ||
      !record.version
    )
      throw new Error('Invalid cutover journal')
    await rollback(host, record)
    return true
  } catch (cause) {
    throw new RecoveryFailed(`Talaria recovery failed: ${cause}`, { cause })
  }
}

export async function cutover(
  host: CutoverHost,
  stageDir: string,
  currentVersion: string,
  nextVersion: string,
  restartGateway: boolean,
): Promise<void> {
  const live = join(host.data, 'app')
  const source = join(stageDir, 'plugin/talaria')
  const web = join(stageDir, 'web')
  const server = join(stageDir, 'talaria.js')
  if (!lstatSync(live).isDirectory() || (restartGateway && !lstatSync(host.plugin).isDirectory()))
    throw new Error('Invalid Talaria installation')
  checkDatabaseSpace(host, size(server) + size(web))
  if (restartGateway) checkSpace(dirname(host.plugin), size(source))
  await host.idle()

  // Keep each replacement and its original on the same filesystem.
  const app = mkdtempSync(join(host.data, '.talaria-'))
  let plugin: string | undefined
  try {
    const next = join(app, 'new')
    mkdirSync(next)
    cpSync(server, join(next, 'talaria.js'))
    cpSync(web, join(next, 'web'), { recursive: true })
    writeFileSync(join(next, 'package.json'), '{"type":"module"}\n')
    writeFileSync(join(next, 'version'), `${nextVersion}\n`)
    if (restartGateway) {
      plugin = mkdtempSync(join(dirname(host.plugin), '.talaria-'))
      cpSync(source, join(plugin, 'new'), { recursive: true })
      checkSpace(plugin, 0)
      sync(dirname(plugin))
    }
    checkDatabaseSpace(host)
    const record: Journal = {
      version: currentVersion,
      app: basename(app),
      plugin: plugin && basename(plugin),
    }
    const file = join(app, 'journal')
    writeFileSync(file, JSON.stringify(record), { mode: 0o600, flush: true })
    sync(app)
    linkSync(file, journal(host))
  } catch (cause) {
    clean(app)
    if (plugin) clean(plugin)
    throw cause
  }

  let stopping = false
  try {
    sync(host.data)
    await host.idle()
    host.phase('installing')
    marker(join(app, 'stopping'))
    stopping = true
    host.systemctl('stop', service)
    await snapshot(host, app)
    await host.idle()
    swap(live, app)
    if (plugin) swap(host.plugin, plugin)
    host.systemctl('start', service)
    if (plugin) {
      await host.idle()
      const gateway = join(app, 'gateway')
      marker(gateway)
      try {
        host.restartGateway()
      } catch (cause) {
        if (await host.refused?.()) remove(gateway)
        throw cause
      }
    }
    host.phase('checking')
    await host.ready(nextVersion)
    finish(host, app, plugin)
  } catch (cause) {
    const recovered = await recover(host)
    if (!recovered || !stopping) throw cause
    throw new RolledBack(`Talaria update rolled back: ${cause}`, { cause })
  }
}
