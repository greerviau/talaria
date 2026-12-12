import { generateKeyPairSync } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { parse } from 'yaml'
import { passwordCheck } from '../../server/src/auth.ts'
import { install, uninstall } from '../src/install.ts'
import { pluginConfig } from '../src/install-hermes.ts'

const original =
  '# keep\nplugins:\n  enabled:\n    - other # keep\nplatforms:\n  slack: {enabled: true}\n'
const dotenv = '# tokens\nDISCORD_BOT_TOKEN=sample\nTALARIA_OTHER=keep'
const password = 'sample password with spaces '
const read = (path: string) => readFileSync(path, 'utf8')

const gateway = ['hermes', '-p', 'default', 'gateway', 'restart', '--detach']

function command(...args: string[]): string {
  if (args[0] === 'loginctl') return 'no'
  if (args.includes('--property=ActiveState')) return 'inactive'
  if (args.includes('--property=MainPID')) return '123'
  if (args.includes('show')) return 'ActiveState=active\nUnitFileState=enabled'
  if (args[0] !== 'systemctl' && args[0] !== 'hermes') throw new Error('Unexpected command')
  return ''
}

function backups(home: string) {
  return readdirSync(home, { recursive: true }).filter((path) => path.includes('.talaria-'))
}

function fixture(profile = '') {
  const home = mkdtempSync(join(tmpdir(), 'talaria install-'))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const hermes = join(home, '.hermes', profile)
  const bundle = join(home, 'dist')
  const data = join(home, '.local/share/talaria')
  const env = join(data, 'server.env')
  const db = join(data, 'talaria.db')
  const plugin = join(hermes, 'plugins/platforms/talaria')
  const unit = join(home, '.config/systemd/user/talaria.service')
  const config = join(hermes, 'config.yaml')
  const secrets = join(hermes, '.env')
  vi.stubEnv('HOME', home)
  vi.stubEnv('HERMES_HOME', hermes)
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'))
  mkdirSync(hermes, { recursive: true })
  writeFileSync(config, original)
  writeFileSync(secrets, dotenv)
  mkdirSync(join(bundle, 'web'), { recursive: true })
  mkdirSync(join(bundle, 'plugin/talaria'), { recursive: true })
  writeFileSync(join(bundle, 'web/index.html'), 'web')
  writeFileSync(join(bundle, 'talaria.js'), 'server')
  writeFileSync(join(bundle, 'plugin/talaria/plugin.yaml'), 'plugin')
  const io = { out: vi.fn(), err: vi.fn() }
  const host = {
    bundle,
    ask: vi.fn((_message: string, hidden?: boolean): string => (hidden ? password : '')),
    command: vi.fn(command),
    fetch: vi.fn<typeof fetch>(async () => Response.json({ ok: true, pid: 123 })),
    pause: vi.fn(async () => {}),
  }
  return { home, io, host, data, env, db, config, secrets, unit, plugin }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

test('install enables the service at boot and pairs Hermes. Upgrade preserves data and credentials', async () => {
  const f = fixture()
  const { io, host, env, secrets, config, unit, plugin, db, data } = f
  await install(io, host)
  const settings = read(env)
  const vars = parseEnv(settings)
  expect(statSync(env).mode & 0o777).toBe(0o600)
  expect(statSync(secrets).mode & 0o777).toBe(0o600)
  expect(settings).not.toContain(password)
  expect(await passwordCheck(String(vars.TALARIA_PASSWORD_HASH))(password)).toBe('valid')
  expect(vars.TALARIA_SECRET).toMatch(/^[a-f0-9]{64}$/)
  expect(vars.TALARIA_DB).toBe(db)
  expect(vars.TALARIA_PORT).toBe('7720')
  expect(read(join(String(vars.TALARIA_WEB_ROOT), 'index.html'))).toBe('web')
  expect(parseEnv(read(secrets))).toMatchObject({
    TALARIA_SECRET: vars.TALARIA_SECRET,
    TALARIA_URL: 'ws://127.0.0.1:7720/api/plugin',
    TALARIA_HOME_CHANNEL: 'home',
    TALARIA_ALLOWED_USERS: 'owner',
  })
  expect(read(unit)).toContain('EnvironmentFile=%h/.local/share/talaria/server.env')
  expect(read(unit)).toContain('talaria.js" serve')
  expect(read(unit)).toContain('WantedBy=default.target')
  expect(JSON.parse(read(join(data, 'app/package.json')))).toEqual({ type: 'module' })
  expect(read(unit)).not.toContain(vars.TALARIA_SECRET)
  expect(host.command).toHaveBeenCalledWith('loginctl', 'enable-linger')
  expect(host.command).toHaveBeenCalledWith('systemctl', '--user', 'enable', 'talaria.service')
  expect(host.command).toHaveBeenCalledWith('systemctl', '--user', 'restart', 'talaria.service')
  expect(host.command).toHaveBeenCalledWith(...gateway)
  expect(io.out.mock.calls[0]?.[0].split('\n')).toContain(
    'tailscale serve --bg --https=443 http://127.0.0.1:7720',
  )
  writeFileSync(db, 'conversation')
  writeFileSync(join(host.bundle, 'plugin/talaria/plugin.yaml'), 'updated plugin')
  writeFileSync(join(host.bundle, 'talaria.js'), 'updated server')
  writeFileSync(join(plugin, 'stale.py'), 'old')
  await install(io, host)
  expect(read(env)).toBe(settings)
  expect(read(db)).toBe('conversation')
  expect(host.ask).toHaveBeenCalledTimes(1)
  expect(read(join(plugin, 'plugin.yaml'))).toBe('updated plugin')
  expect(existsSync(join(plugin, 'stale.py'))).toBe(false)
  expect(read(join(data, 'app/talaria.js'))).toBe('updated server')
  expect(parse(read(config)).plugins.enabled).toEqual(['platforms/talaria', 'other'])
  expect(read(secrets).match(/TALARIA_SECRET=/g)).toHaveLength(1)
})

test('uninstall keeps data by default and removes only Talaria settings. Explicit deletion purges SQLite sidecars', async () => {
  const f = fixture()
  const { io, host, config, secrets, env, db, unit, plugin, data } = f
  await install(io, host)
  writeFileSync(db, 'conversation')
  const folder = join(f.home, '.hermes', 'talaria')
  const outbox = join(folder, 'outbox.db')
  mkdirSync(folder)
  writeFileSync(outbox, 'notice')
  writeFileSync(join(folder, 'keep'), 'other data')
  writeFileSync(config, `${read(config)}new_setting: true\n`)
  writeFileSync(secrets, `${read(secrets)}\nNEW=keep`)
  await uninstall(io, host)
  expect(host.command).toHaveBeenCalledWith(
    'systemctl',
    '--user',
    'disable',
    '--now',
    'talaria.service',
  )
  expect(host.command).toHaveBeenLastCalledWith(...gateway)
  for (const path of [plugin, unit, join(data, 'app')]) expect(existsSync(path)).toBe(false)
  expect(read(config)).toBe(`${original}new_setting: true\n`)
  expect(read(secrets)).toBe(`${dotenv}\nNEW=keep`)
  expect(read(db)).toBe('conversation')
  expect(read(outbox)).toBe('notice')
  expect(existsSync(env)).toBe(true)
  await install(io, host)
  writeFileSync(`${db}-wal`, 'wal')
  writeFileSync(`${db}-shm`, 'shm')
  host.ask.mockReturnValueOnce('yes')
  await uninstall(io, host)
  expect(read(join(folder, 'keep'))).toBe('other data')
  for (const path of [db, `${db}-wal`, `${db}-shm`, env, outbox])
    expect(existsSync(path)).toBe(false)
})

test('install waits for a healthy active service before restarting the selected profile', async () => {
  const { io, host } = fixture('profiles/work')
  host.fetch
    .mockRejectedValueOnce(new Error('connection refused'))
    .mockResolvedValueOnce(new Response('starting', { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ok: false, pid: 123 }))
  await install(io, host)
  expect(host.fetch).toHaveBeenCalledTimes(4)
  expect(host.fetch).toHaveBeenLastCalledWith(
    'http://127.0.0.1:7720/api/health',
    expect.objectContaining({ redirect: 'error' }),
  )
  expect(host.pause).toHaveBeenCalledTimes(3)
  expect(host.command.mock.calls.slice(-4)).toEqual([
    ['systemctl', '--user', 'restart', 'talaria.service'],
    ['systemctl', '--user', 'show', '--property=MainPID', '--value', 'talaria.service'],
    ['systemctl', '--user', 'is-active', '--quiet', 'talaria.service'],
    ['hermes', 'gateway', 'restart', '--detach'],
  ])
  const order = host.command.mock.invocationCallOrder
  expect(host.fetch.mock.invocationCallOrder[0]).toBeGreaterThan(Number(order.at(-4)))
  expect(host.fetch.mock.invocationCallOrder.at(-1)).toBeLessThan(Number(order.at(-3)))
})

test.each([
  ['unreachable', 'did not become ready'],
  ['wrong pid', 'Another process'],
  ['inactive', 'unit inactive'],
])('an %s service rolls back before any gateway restart', async (failure, message) => {
  const f = fixture()
  if (failure === 'unreachable') f.host.fetch.mockRejectedValue(new Error('connection refused'))
  if (failure === 'wrong pid') f.host.fetch.mockResolvedValue(Response.json({ ok: true, pid: 456 }))
  if (failure === 'inactive')
    f.host.command.mockImplementation((...args) => {
      if (args.includes('is-active')) throw new Error('unit inactive')
      return command(...args)
    })
  await expect(install(f.io, f.host)).rejects.toThrow(message)
  expect(f.host.command.mock.calls.some(([name]) => name === 'hermes')).toBe(false)
  expect(read(f.config)).toBe(original)
  expect(read(f.secrets)).toBe(dotenv)
  expect(existsSync(f.unit)).toBe(false)
  expect(existsSync(f.plugin)).toBe(false)
  expect(backups(f.home)).toEqual([])
})

test('a gateway refusal rolls back a fresh install without retrying Hermes', async () => {
  const { home, io, host, config, secrets, env, db, plugin, unit } = fixture()
  host.command.mockImplementation((...args) => {
    if (args[0] === 'hermes') {
      writeFileSync(db, 'new')
      throw new Error('restart failed')
    }
    return command(...args)
  })
  await expect(install(io, host)).rejects.toThrow('restart failed')
  expect(read(config)).toBe(original)
  expect(read(secrets)).toBe(dotenv)
  for (const path of [env, db, plugin, unit]) expect(existsSync(path)).toBe(false)
  expect(host.command.mock.calls.filter(([name]) => name === 'hermes')).toEqual([gateway])
  expect(host.command.mock.calls.slice(-4)).toEqual([
    gateway,
    ['systemctl', '--user', 'disable', '--now', 'talaria.service'],
    ['systemctl', '--user', 'daemon-reload'],
    ['loginctl', 'disable-linger'],
  ])
  expect(backups(home)).toEqual([])
  expect(io.out).not.toHaveBeenCalled()
})

test('a refused upgrade restores the previous files and restarts the old service', async () => {
  const { home, io, host, config, secrets, env, db, plugin, unit } = fixture()
  await install(io, host)
  writeFileSync(db, 'keep')
  const files = [config, secrets, env, db, join(plugin, 'plugin.yaml'), unit]
  const saved = files.map(read)
  writeFileSync(join(host.bundle, 'plugin/talaria/plugin.yaml'), 'replacement')
  host.command.mockClear().mockImplementation((...args) => {
    if (args[0] === 'hermes') throw new Error('gateway down')
    if (args[0] === 'loginctl') return 'yes'
    return command(...args)
  })
  await expect(install(io, host)).rejects.toThrow('gateway down')
  expect(files.map(read)).toEqual(saved)
  expect(host.command.mock.calls.filter(([name]) => name === 'hermes')).toEqual([gateway])
  expect(host.command.mock.calls.slice(-4)).toEqual([
    gateway,
    ['systemctl', '--user', 'daemon-reload'],
    ['systemctl', '--user', 'enable', 'talaria.service'],
    ['systemctl', '--user', 'restart', 'talaria.service'],
  ])
  expect(backups(home)).toEqual([])
})

test('a purge rolls back files when systemd fails and cleans restored backups', async () => {
  const { home, io, host, config, secrets, env, db, plugin, unit } = fixture()
  await install(io, host)
  writeFileSync(db, 'keep')
  const files = [config, secrets, env, db, join(plugin, 'plugin.yaml'), unit]
  const saved = files.map(read)
  host.ask.mockReturnValueOnce('yes')
  host.command.mockClear().mockImplementation((...args) => {
    if (args.includes('daemon-reload')) throw new Error('reload failed')
    return command(...args)
  })
  await expect(uninstall(io, host)).rejects.toThrow('Rollback incomplete')
  expect(files.map(read)).toEqual(saved)
  expect(backups(home)).toEqual([])
  expect(host.command.mock.calls.some(([name]) => name === 'hermes')).toBe(false)
})

test.each(['', 'profiles/work'])('uninstall survives a refused restart for %j', async (profile) => {
  const { home, io, host, config, secrets, env, db, plugin, unit, data } = fixture(profile)
  await install(io, host)
  writeFileSync(db, 'delete')
  host.ask.mockReturnValueOnce('yes')
  host.command.mockClear().mockImplementation((...args) => {
    if (args[0] === 'hermes') throw new Error('restart refused')
    return command(...args)
  })
  await uninstall(io, host)
  const manual = profile ? ['hermes', 'gateway', 'restart', '--detach'] : gateway
  expect(host.command.mock.calls.filter(([name]) => name === 'hermes')).toEqual([manual])
  expect(io.err).toHaveBeenCalledWith(expect.stringContaining(manual.join(' ')))
  expect(io.out).toHaveBeenLastCalledWith('Talaria uninstalled.\n')
  expect(read(config)).toBe(original)
  expect(read(secrets)).toBe(dotenv)
  for (const path of [env, db, plugin, unit, join(data, 'app')])
    expect(existsSync(path)).toBe(false)
  expect(backups(home)).toEqual([])
})

test('a symlink cannot redirect a config write', async () => {
  const f = fixture()
  rmSync(f.secrets)
  symlinkSync(f.config, f.secrets)
  await expect(install(f.io, f.host)).rejects.toThrow('symbolic link')
  expect(read(f.config)).toBe(original)
  expect(f.host.command).not.toHaveBeenCalled()
})

test('a service startup failure restores Hermes files without restarting the gateway', async () => {
  const f = fixture()
  f.host.command.mockImplementation((...args: string[]) => {
    if (args.includes('restart')) throw new Error('service failed')
    return 'yes'
  })
  await expect(install(f.io, f.host)).rejects.toThrow('service failed')
  expect(read(f.config)).toBe(original)
  expect(read(f.secrets)).toBe(dotenv)
  expect(existsSync(f.unit)).toBe(false)
  expect(existsSync(f.plugin)).toBe(false)
  expect(f.host.command.mock.calls.some(([name]) => name === 'hermes')).toBe(false)
  expect(f.host.command.mock.calls.some((args) => args.includes('disable-linger'))).toBe(false)
})

test('an incomplete bundle fails before the password prompt or service changes', async () => {
  const f = fixture()
  rmSync(join(f.host.bundle, 'web/index.html'))
  await expect(install(f.io, f.host)).rejects.toThrow('web/index.html')
  expect(f.host.ask).not.toHaveBeenCalled()
  expect(f.host.command).not.toHaveBeenCalled()
  expect(read(f.config)).toBe(original)
})

test.each([
  '',
  '# keep\n',
  'model: x\n',
  'plugins: {}\n',
  'plugins: {disabled: [third]}\n',
  'plugins:\n  enabled: []\n',
  'plugins:\n  enabled: [one, "two"] # comment\n',
  'plugins:\n  enabled: [ # another plugin\n    other\n  ]\n',
  'plugins:\r\n  enabled:\r\n    - other\r\n',
  'plugins:\n  enabled:\n  - one\n  - two\n',
])('plugin settings survive an install and uninstall in %j', (yaml) => {
  const config = pluginConfig(yaml, true)
  expect(parse(config).plugins.enabled).toContain('platforms/talaria')
  expect(pluginConfig(config, false)).toBe(yaml)
})

test('an explicit install clears only the Talaria aliases from the disabled list', () => {
  const yaml = 'plugins:\n  disabled: [talaria, other, platforms/talaria]\n'
  const config = pluginConfig(yaml, true)
  expect(parse(config).plugins).toEqual({ disabled: ['other'], enabled: ['platforms/talaria'] })
  expect(parse(pluginConfig(config, false)).plugins).toEqual({ disabled: ['other'] })
})

test.each([
  '---\n',
  '--- # document\n...\n',
  'plugins:\n',
  'plugins: null\n',
  '{plugins}\n',
  'plugins: {enabled}\n',
  'plugins: # note\nrest: keep\n',
  'plugins:\n  enabled:\n',
  'plugins: {enabled: null, extra: keep}\n',
  'plugins:\n  enabled: # note\n  disabled: [other]\n',
])('install fills empty Hermes settings in %j', (yaml) => {
  const installed = pluginConfig(yaml, true)
  expect(parse(installed).plugins.enabled).toEqual(['platforms/talaria'])
  expect(pluginConfig(installed, true)).toBe(installed)
  const removed = pluginConfig(installed, false)
  expect(parse(removed)?.plugins?.enabled ?? []).toEqual([])
  if (yaml.includes('# note')) expect(removed).toContain('# note')
  if (yaml.includes('keep')) expect(removed).toContain('keep')
})

test.each([
  '  enabled: [platforms/talaria, talaria, other, platforms/talaria,]\n',
  '  enabled:\n  - talaria\n  - other\n  - platforms/talaria\n',
  '  enabled:\n    - other\n    - "talaria"\n    - platforms/talaria\n',
])('uninstall removes all aliases after Hermes rewrites %j', (enabled) => {
  const rest = 'platforms:\n  slack: { enabled: true } # keep\n'
  const yaml = `---\nplugins:\n${enabled}  disabled: [other2, talaria, platforms/talaria]\n${rest}`
  const removed = pluginConfig(yaml, false)
  expect(parse(removed).plugins).toEqual({ enabled: ['other'], disabled: ['other2'] })
  expect(removed.endsWith(rest)).toBe(true)
  expect(pluginConfig(removed, false)).toBe(removed)
})

test('a comment between flow entries survives removal of the first plugin', () => {
  const yaml = 'plugins:\n  enabled: [platforms/talaria, # keep\n    other, talaria]\n'
  const removed = pluginConfig(yaml, false)
  expect(parse(removed).plugins.enabled).toEqual(['other'])
  expect(removed).toContain('# keep')
})

test('removing the last indentless entry keeps the next setting and its comment', () => {
  const yaml = 'plugins:\n  enabled:\n  - talaria\n  disabled: [other] # keep\n'
  const removed = pluginConfig(yaml, false)
  expect(parse(removed).plugins).toEqual({ enabled: [], disabled: ['other'] })
  expect(removed).toContain('  disabled: [other] # keep\n')
})

test('a public key provisions an independent worker and path unit, retained trust survives manual updates', async () => {
  const { io, host, unit, data } = fixture()
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const key = join(host.bundle, 'release.pub')
  writeFileSync(key, privateKey.export({ format: 'pem', type: 'pkcs8' }))
  await expect(install(io, host)).rejects.toThrow('public key')
  const pem = publicKey.export({ format: 'pem', type: 'spki' })
  writeFileSync(key, pem)
  host.command.mockImplementation((...args) =>
    args[0] === 'which' ? '/bin/hermes' : command(...args),
  )
  await install(io, host)
  const watcher = unit.replace('talaria.service', 'talaria-update.path')
  const worker = watcher.replace('.path', '.service')
  expect(read(watcher)).toContain('PathExists=%h/.local/share/talaria/update.pending')
  expect(read(worker)).toContain('updater/talaria.js" apply-update')
  expect(read(join(data, 'updater/env'))).not.toContain('PASSWORD')
  expect(host.command).toHaveBeenCalledWith(
    'systemctl',
    '--user',
    'enable',
    '--now',
    'talaria-update.path',
  )
  rmSync(key)
  await install(io, host)
  expect(read(join(data, 'release.pub'))).toBe(pem)
  const pending = join(data, 'update.pending')
  writeFileSync(pending, '{}')
  await expect(uninstall(io, host)).rejects.toThrow('active update')
  rmSync(pending)
  host.ask.mockImplementationOnce(() => {
    writeFileSync(pending, '{}')
    return ''
  })
  await expect(uninstall(io, host)).rejects.toThrow('active update')
  expect(host.command).toHaveBeenLastCalledWith(
    'systemctl',
    '--user',
    'enable',
    '--now',
    'talaria-update.path',
  )
  rmSync(pending)
  await uninstall(io, host)
  for (const file of [watcher, worker, join(data, 'updater')]) expect(existsSync(file)).toBe(false)
})
