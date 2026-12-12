import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, onTestFinished, test, vi } from 'vitest'
import { type CutoverHost, cutover, RecoveryFailed, RolledBack, recover } from '../src/cutover.ts'

vi.mock('node:fs', { spy: true })

const read = (path: string) => readFileSync(path, 'utf8').trim()

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'talaria-cutover-'))
  const data = join(home, 'data')
  const app = join(data, 'app')
  const plugin = join(home, 'plugins/talaria')
  const stage = join(home, 'stage')
  const journal = join(data, 'cutover.json')
  const dbPath = join(data, 'talaria.db')
  mkdirSync(join(app, 'web'), { recursive: true })
  mkdirSync(plugin, { recursive: true })
  mkdirSync(join(stage, 'plugin/talaria'), { recursive: true })
  mkdirSync(join(stage, 'web'))
  writeFileSync(join(app, 'version'), '1.0.0\n')
  writeFileSync(join(app, 'talaria.js'), 'server A')
  writeFileSync(join(app, 'web/index.html'), 'web A')
  writeFileSync(join(plugin, '__init__.py'), 'plugin A')
  writeFileSync(join(stage, 'talaria.js'), 'server B')
  writeFileSync(join(stage, 'web/index.html'), 'web B')
  writeFileSync(join(stage, 'plugin/talaria/__init__.py'), 'plugin B')
  const db = new DatabaseSync(dbPath)
  db.exec(
    'PRAGMA journal_mode=WAL; CREATE TABLE messages(id INTEGER); INSERT INTO messages VALUES(1)',
  )
  onTestFinished(() => {
    db.close()
    rmSync(home, { recursive: true, force: true })
  })

  const version = () => read(join(app, 'version'))
  const module = () => read(join(plugin, '__init__.py'))
  const gated = () => existsSync(journal)
  const host = {
    data,
    plugin,
    idle: vi.fn(async () => {}),
    refused: vi.fn(async () => true),
    phase: vi.fn<CutoverHost['phase']>(),
    systemctl: vi.fn((command: string, service: string) => {
      expect(gated()).toBe(true)
      expect(service).toBe('talaria.service')
      expect(['stop', 'start']).toContain(command)
    }),
    restartGateway: vi.fn(() => {
      expect(gated()).toBe(true)
    }),
    ready: vi.fn(async (expected: string) => {
      expect(gated()).toBe(true)
      expect(version()).toBe(expected)
    }),
  } satisfies CutoverHost
  const install = (restart = true) => cutover(host, stage, '1.0.0', '1.1.0', restart)
  return { data, app, plugin, stage, db, journal, host, version, module, gated, install }
}

test('web update leaves Hermes alone and keeps writes gated through the health check', async () => {
  const f = fixture()
  expect(await recover(f.host)).toBe(false)
  await f.install(false)
  expect(f.host.systemctl.mock.calls).toEqual([
    ['stop', 'talaria.service'],
    ['start', 'talaria.service'],
  ])
  expect(f.host.phase.mock.calls.flat()).toEqual(['installing', 'checking'])
  expect(f.host.ready).toHaveBeenCalledWith('1.1.0')
  expect(f.host.restartGateway).not.toHaveBeenCalled()
  expect(f.module()).toBe('plugin A')
  expect(read(join(f.app, 'talaria.js'))).toBe('server B')
  expect(read(join(f.app, 'web/index.html'))).toBe('web B')
  expect(JSON.parse(read(join(f.app, 'package.json')))).toEqual({ type: 'module' })
  expect(f.gated()).toBe(false)
})

test('plugin update checks activity before and after gating, after stop and before restarting Hermes', async () => {
  const f = fixture()
  const events: string[] = []
  f.host.idle.mockImplementation(async () => {
    events.push(f.gated() ? 'idle gated' : 'idle')
  })
  f.host.systemctl.mockImplementation((action) => {
    events.push(action)
  })
  f.host.restartGateway.mockImplementation(() => {
    events.push(f.module())
  })
  await f.install()
  expect(events).toEqual([
    'idle',
    'idle gated',
    'stop',
    'idle gated',
    'start',
    'idle gated',
    'plugin B',
  ])
  expect(f.version()).toBe('1.1.0')
  expect(f.gated()).toBe(false)
})

test.each([1, 2, 3, 4])(
  'busy or unknown activity at check %i prevents a gateway restart',
  async (at) => {
    const f = fixture()
    let count = 0
    f.host.idle.mockImplementation(async () => {
      if (++count === at) throw new Error('busy')
    })
    await expect(f.install()).rejects.toThrow('busy')
    if (at < 3) expect(f.host.systemctl).not.toHaveBeenCalled()
    else expect(f.host.ready).toHaveBeenCalledWith('1.0.0')
    expect(f.host.restartGateway).not.toHaveBeenCalled()
    expect(f.version()).toBe('1.0.0')
    expect(f.module()).toBe('plugin A')
    expect(f.gated()).toBe(false)
  },
)

test('Hermes refusal restores both trees without a second restart attempt', async () => {
  const f = fixture()
  f.host.restartGateway.mockImplementation(() => {
    throw new Error('refused')
  })
  await expect(f.install()).rejects.toThrow(RolledBack)
  expect(f.host.restartGateway).toHaveBeenCalledTimes(1)
  expect(f.host.ready.mock.calls).toEqual([['1.0.0']])
  expect(f.module()).toBe('plugin A')
  expect(read(join(f.app, 'talaria.js'))).toBe('server A')
  expect(f.gated()).toBe(false)
})

test('backup includes committed WAL at stop, rollback preserves later writes', async () => {
  const f = fixture()
  f.host.systemctl.mockImplementationOnce(() => {
    f.db.exec('INSERT INTO messages VALUES(2)')
  })
  const modules: string[] = []
  f.host.restartGateway.mockImplementation(() => {
    modules.push(f.module())
  })
  let rows: unknown
  f.host.ready.mockImplementationOnce(async () => {
    f.db.exec('INSERT INTO messages VALUES(3)')
    const snapshot = join(f.data, JSON.parse(read(f.journal)).app, 'talaria.db')
    const db = new DatabaseSync(snapshot, { readOnly: true })
    try {
      rows = db.prepare('SELECT * FROM messages').all()
    } finally {
      db.close()
    }
    throw new Error('plugin disconnected')
  })
  await expect(f.install()).rejects.toThrow('plugin disconnected')
  expect(rows).toEqual([{ id: 1 }, { id: 2 }])
  expect(f.db.prepare('SELECT * FROM messages').all()).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }])
  expect(f.host.phase).toHaveBeenLastCalledWith('rolling-back')
  expect(f.host.ready).toHaveBeenLastCalledWith('1.0.0')
  expect(modules).toEqual(['plugin B', 'plugin A'])
  expect(f.gated()).toBe(false)
})

test('failed server start restores the old release before touching Hermes', async () => {
  const f = fixture()
  f.host.systemctl.mockImplementation((action) => {
    if (action === 'start' && f.version() === '1.1.0') throw new Error('failed start')
  })
  await expect(f.install()).rejects.toThrow(RolledBack)
  expect(f.host.systemctl.mock.calls.map(([action]) => action)).toEqual([
    'stop',
    'start',
    'stop',
    'start',
  ])
  expect(f.host.restartGateway).not.toHaveBeenCalled()
  expect(f.host.ready.mock.calls).toEqual([['1.0.0']])
  expect(f.module()).toBe('plugin A')
  expect(f.gated()).toBe(false)
})

test('snapshot failure resumes the original service without replacing either tree', async () => {
  const f = fixture()
  f.host.systemctl.mockImplementationOnce(() => {
    const stats = statfsSync(f.data)
    vi.mocked(statfsSync).mockReturnValueOnce({ ...stats, bavail: 0 })
  })
  await expect(f.install()).rejects.toThrow('Insufficient disk space')
  expect(f.host.systemctl.mock.calls.map(([action]) => action)).toEqual(['stop', 'start'])
  expect(f.host.restartGateway).not.toHaveBeenCalled()
  expect(f.host.ready.mock.calls).toEqual([['1.0.0']])
  expect(f.module()).toBe('plugin A')
  expect(f.gated()).toBe(false)
})

test.each(['data', 'plugin'])(
  'rejects insufficient %s disk space before stopping Talaria',
  async (disk) => {
    const f = fixture()
    const stats = statfsSync(f.data)
    if (disk === 'plugin') vi.mocked(statfsSync).mockReturnValueOnce(stats)
    vi.mocked(statfsSync).mockReturnValueOnce({ ...stats, bavail: 0 })
    await expect(f.install()).rejects.toThrow('Insufficient disk space')
    expect(f.host.systemctl).not.toHaveBeenCalled()
    expect(f.version()).toBe('1.0.0')
    expect(f.gated()).toBe(false)
  },
)

test('cannot replace an existing journal or trust paths from a damaged journal', async () => {
  const f = fixture()
  const corrupt = '{"app":"../plugins","version":"1.0.0"}'
  writeFileSync(f.journal, corrupt)
  await expect(f.install()).rejects.toThrow('EEXIST')
  await expect(recover(f.host)).rejects.toThrow(RecoveryFailed)
  expect(read(f.journal)).toBe(corrupt)
  expect(f.host.systemctl).not.toHaveBeenCalled()
  expect(f.module()).toBe('plugin A')
})

test('an interrupted rollback stays gated and can resume without restarting a busy gateway', async () => {
  const f = fixture()
  f.host.ready.mockImplementationOnce(async () => {
    f.host.idle.mockRejectedValueOnce(new Error('busy'))
    throw new Error('startup failed')
  })
  await expect(f.install()).rejects.toThrow(RecoveryFailed)
  expect(f.gated()).toBe(true)
  expect(f.host.restartGateway).toHaveBeenCalledTimes(1)
  expect(f.version()).toBe('1.0.0')
  expect(f.module()).toBe('plugin A')
  f.host.ready.mockRejectedValueOnce(new Error('still offline'))
  await expect(recover(f.host)).rejects.toThrow(RecoveryFailed)
  expect(f.gated()).toBe(true)
  expect(await recover(f.host)).toBe(true)
  expect(f.host.restartGateway).toHaveBeenCalledTimes(2)
  expect(f.gated()).toBe(false)
  expect(await recover(f.host)).toBe(false)
})

test.each(['stop', 'start', 'checking'])(
  'startup recovers after the updater exits at %s',
  async (at) => {
    const f = fixture()
    const url = new URL('../src/cutover.ts', import.meta.url)
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `
    import { cutover } from ${JSON.stringify(url.href)}
    const interrupt = step => { if (step === "${at}") process.exit(42) }
    await cutover({
      data: process.argv[1], plugin: process.argv[2],
      idle: async () => {}, systemctl: interrupt, restartGateway() {}, phase: interrupt,
      ready: async () => {}
    }, process.argv[3], '1.0.0', '1.1.0', true)
  `,
        f.data,
        f.plugin,
        f.stage,
      ],
      { encoding: 'utf8' },
    )
    expect(child.status, child.stderr).toBe(42)
    expect(f.gated()).toBe(true)
    if (at === 'start') {
      // Simulate interruption between the two renames of the plugin directory.
      const record = JSON.parse(read(f.journal))
      renameSync(f.plugin, join(f.plugin, '..', record.plugin, 'new'))
    }
    expect(await recover(f.host)).toBe(true)
    expect(f.host.restartGateway).toHaveBeenCalledTimes(at === 'checking' ? 1 : 0)
    expect(f.host.ready).toHaveBeenCalledWith('1.0.0')
    expect(f.module()).toBe('plugin A')
    expect(f.gated()).toBe(false)
  },
)

test('a late restart failure restores the plugin and restarts the changed gateway', async () => {
  const f = fixture()
  f.host.refused.mockResolvedValue(false)
  f.host.restartGateway.mockImplementationOnce(() => {
    throw new Error('late error')
  })
  await expect(f.install()).rejects.toThrow(RolledBack)
  expect(f.host.restartGateway).toHaveBeenCalledTimes(2)
  expect(f.module()).toBe('plugin A')
})
