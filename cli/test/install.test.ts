import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'talaria install-'))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const hermes = join(home, '.hermes')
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
  mkdirSync(hermes)
  writeFileSync(config, original)
  writeFileSync(secrets, dotenv)
  mkdirSync(join(bundle, 'web'), { recursive: true })
  mkdirSync(join(bundle, 'plugin/talaria'), { recursive: true })
  writeFileSync(join(bundle, 'web/index.html'), 'web')
  writeFileSync(join(bundle, 'talaria.js'), 'server')
  writeFileSync(join(bundle, 'plugin/talaria/plugin.yaml'), 'plugin')
  const io = { out: vi.fn() }
  const host = {
    bundle,
    ask: vi.fn((_message: string, hidden?: boolean): string => (hidden ? password : '')),
    command: vi.fn((...args: string[]): string => {
      if (args[0] === 'loginctl') return 'no'
      if (args.includes('show')) return 'ActiveState=active\nUnitFileState=enabled'
      if (args[0] !== 'systemctl' && args[0] !== 'hermes') throw new Error('Unexpected command')
      return ''
    }),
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
  expect(read(unit)).not.toContain(vars.TALARIA_SECRET)
  expect(host.command).toHaveBeenCalledWith('loginctl', 'enable-linger')
  expect(host.command).toHaveBeenCalledWith('systemctl', '--user', 'enable', 'talaria.service')
  expect(host.command).toHaveBeenCalledWith('systemctl', '--user', 'restart', 'talaria.service')
  expect(host.command).toHaveBeenCalledWith('hermes', 'gateway', 'restart', '--detach')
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
  expect(host.command).toHaveBeenLastCalledWith('hermes', 'gateway', 'restart', '--detach')
  for (const path of [plugin, unit, join(data, 'app')]) expect(existsSync(path)).toBe(false)
  expect(read(config)).toBe(`${original}new_setting: true\n`)
  expect(read(secrets)).toBe(`${dotenv}\nNEW=keep`)
  expect(read(db)).toBe('conversation')
  expect(existsSync(env)).toBe(true)
  await install(io, host)
  writeFileSync(`${db}-wal`, 'wal')
  writeFileSync(`${db}-shm`, 'shm')
  host.ask.mockReturnValueOnce('yes')
  await uninstall(io, host)
  for (const path of [db, `${db}-wal`, `${db}-shm`, env]) expect(existsSync(path)).toBe(false)
})

test('a failed first gateway restart rolls back service, database, plugin and config', async () => {
  const f = fixture()
  const { io, host, config, secrets, env, db, plugin, unit } = f
  host.command.mockImplementation((...args) => {
    if (args[0] === 'hermes' && existsSync(unit)) {
      writeFileSync(db, 'new')
      throw new Error('restart failed')
    }
    return 'no'
  })
  await expect(install(io, host)).rejects.toThrow('restart failed')
  expect(read(config)).toBe(original)
  expect(read(secrets)).toBe(dotenv)
  for (const path of [env, db, plugin, unit]) expect(existsSync(path)).toBe(false)
  expect(host.command).toHaveBeenCalledWith(
    'systemctl',
    '--user',
    'disable',
    '--now',
    'talaria.service',
  )
  expect(host.command).toHaveBeenCalledWith('loginctl', 'disable-linger')
  expect(io.out).not.toHaveBeenCalled()
})

test.each([install, uninstall])(
  'a failed upgrade or purge restores the existing installation',
  async (operation) => {
    const f = fixture()
    const { io, host, config, secrets, env, db, plugin, unit } = f
    await install(io, host)
    writeFileSync(db, 'keep')
    const files = [config, secrets, env, db, join(plugin, 'plugin.yaml'), unit]
    const saved = files.map(read)
    writeFileSync(join(host.bundle, 'plugin/talaria/plugin.yaml'), 'replacement')
    host.ask.mockReturnValueOnce('yes')
    let failed = false
    host.command.mockImplementation((...args) => {
      if (args.includes('show')) return 'ActiveState=active\nUnitFileState=enabled'
      if (!failed && args[0] === 'hermes') {
        failed = true
        throw new Error('gateway down')
      }
      return 'yes'
    })
    await expect(operation(io, host)).rejects.toThrow('gateway down')
    expect(files.map(read)).toEqual(saved)
    expect(host.command).toHaveBeenLastCalledWith('hermes', 'gateway', 'restart', '--detach')
  },
)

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
