import { execFileSync } from 'node:child_process'
import { createPublicKey, randomBytes } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { hashPassword, passwordCheck } from '../../server/src/auth.ts'
import { pluginConfig, pluginEnv } from './install-hermes.ts'

import { version } from './version.ts'

const watcher = 'talaria-update.path'
const worker = 'talaria-update.service'
const service = 'talaria.service'
const serve = 'tailscale serve --bg --https=443 http://127.0.0.1:7720'
const output = {
  out(text: string) {
    process.stdout.write(text)
  },
  err(text: string) {
    process.stderr.write(text)
  },
}

function paths() {
  const home = process.env.HOME || homedir()
  const hermes = resolve(process.env.HERMES_HOME || join(home, '.hermes'))
  const config = process.env.XDG_CONFIG_HOME || join(home, '.config')
  const data = join(home, '.local/share/talaria')
  return {
    hermes,
    data,
    key: join(data, 'release.pub'),
    updater: join(data, 'updater'),
    watcher: join(config, 'systemd/user', watcher),
    worker: join(config, 'systemd/user', worker),
    config: join(hermes, 'config.yaml'),
    dotenv: join(hermes, '.env'),
    plugin: join(hermes, 'plugins/platforms/talaria'),
    unit: join(config, 'systemd/user', service),
    app: join(data, 'app'),
    db: join(data, 'talaria.db'),
    env: join(data, 'server.env'),
  }
}

function command(program: string, ...args: string[]) {
  const result = execFileSync(program, args, {
    encoding: 'utf8',
    stdio: ['inherit', program === 'hermes' ? 'inherit' : 'pipe', 'inherit'],
    env: { ...process.env, HERMES_HOME: paths().hermes },
  })
  return result?.replace(/\r?\n$/, '') ?? ''
}

function ask(message: string, secret = false) {
  if (!process.stdin.isTTY) throw new Error('Run this command in a terminal')
  return command(
    'systemd-ask-password',
    '--timeout=0',
    secret ? '--echo=no' : '--echo=yes',
    message,
  )
}

const runtime = { command, ask, bundle: import.meta.dirname, fetch, pause: () => delay(250) }

async function waitForService(
  systemctl: (...args: string[]) => string,
  { fetch, pause }: typeof runtime,
) {
  const url = 'http://127.0.0.1:7720/api/health'
  for (let attempt = 0; attempt < 40; attempt++) {
    if (attempt) await pause()
    let health: { ok?: boolean; pid?: number } | null
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(750), redirect: 'error' })
      if (!response.ok) {
        await response.body?.cancel()
        continue
      }
      health = await response.json()
    } catch {
      continue
    }
    if (health?.ok !== true || !health.pid || !Number.isSafeInteger(health.pid) || health.pid < 1)
      continue
    const pid = systemctl('show', '--property=MainPID', '--value', service)
    if (pid !== String(health.pid)) throw new Error(`Another process answered at ${url}`)
    systemctl('is-active', '--quiet', service)
    return
  }
  throw new Error(`${service} did not become ready at ${url}`)
}

function read(path: string) {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Refusing to replace a symbolic link: ${path}`)
  }
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

// Keep each backup on its original filesystem, outside the plugin discovery
// path. Rename back in reverse order if a copy, reload or restart fails.
class Changes {
  private backups: string[] = []
  undo: (() => void)[] = []

  replace(path: string, write?: (stage: string) => void) {
    const previous = lstatSync(path, { throwIfNoEntry: false })
    if (previous?.isSymbolicLink()) throw new Error(`Refusing to replace a symbolic link: ${path}`)
    if (!previous && !write) return
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const tmp = mkdtempSync(join(dirname(path), '.talaria-'))
    this.backups.push(tmp)
    const old = join(tmp, 'old')
    const stage = join(tmp, 'new')
    write?.(stage)
    if (previous) renameSync(path, old)
    this.undo.push(() => {
      rmSync(path, { recursive: true, force: true })
      if (previous) renameSync(old, path)
    })
    if (write) renameSync(stage, path)
  }

  file(path: string, text: string) {
    this.replace(path, (stage) => writeFileSync(stage, text, { mode: 0o600 }))
  }

  rollback(error: unknown) {
    const errors = [error]
    for (const undo of this.undo.reverse()) {
      try {
        undo()
      } catch (e) {
        errors.push(e)
      }
    }
    const retained = this.backups.filter((tmp) => existsSync(join(tmp, 'old')))
    for (const tmp of this.backups) {
      if (!retained.includes(tmp)) rmSync(tmp, { recursive: true, force: true })
    }
    if (errors.length > 1) {
      const recovery = retained.length ? ` Check ${retained.join(', ')}` : ''
      throw new AggregateError(errors, `${error}. Rollback incomplete.${recovery}`)
    }
    throw error
  }

  clean() {
    for (const tmp of this.backups) rmSync(tmp, { recursive: true, force: true })
  }
}

function nodePath() {
  return JSON.stringify(process.execPath.replaceAll('%', '%%').replaceAll('$', () => '$$'))
}

function unit() {
  return `[Unit]
Description=Talaria

[Service]
Type=exec
EnvironmentFile=%h/.local/share/talaria/server.env
ExecStart=${nodePath()} "%h/.local/share/talaria/app/talaria.js" serve
UMask=0077
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
`
}

const pathUnit = `[Unit]
Description=Watch for confirmed Talaria updates

[Path]
PathExists=%h/.local/share/talaria/update.pending

[Install]
WantedBy=default.target
`

function workerUnit() {
  return `[Unit]
Description=Apply a confirmed Talaria update

[Service]
Type=oneshot
EnvironmentFile=%h/.local/share/talaria/updater/env
ExecStart=${nodePath()} "%h/.local/share/talaria/updater/talaria.js" apply-update
UMask=0077
TimeoutStartSec=20min
Restart=on-failure
RestartSec=20
`
}

async function apply(installing: boolean, io: typeof output, host: typeof runtime) {
  const { command, ask, bundle } = host
  const p = paths()
  const previous = read(p.env)
  const updating = () =>
    ['cutover.json', 'update.pending'].some((file) => existsSync(join(p.data, file)))
  if (updating())
    throw new Error(
      'Finish the active update or recover it with systemctl --user start talaria-update.service',
    )
  const watched = existsSync(p.watcher)
  const key = installing && (read(join(bundle, 'release.pub')) || read(p.key))
  if (
    key &&
    (!key.startsWith('-----BEGIN PUBLIC KEY-----') ||
      createPublicKey(key).asymmetricKeyType !== 'ed25519')
  )
    throw new Error('Expected an Ed25519 release public key')
  const hermesBin = key ? command('which', 'hermes') : ''
  if (key && !hermesBin?.startsWith('/')) throw new Error('Cannot locate Hermes')
  const database = [p.db, `${p.db}-wal`, `${p.db}-shm`]
  const installed = existsSync(p.unit)
  if (!previous && [p.app, p.unit, p.plugin, ...database].some((path) => existsSync(path))) {
    throw new Error('Found an existing Talaria installation without server.env')
  }
  if (!installing && !previous) return
  if (installing) {
    for (const file of ['talaria.js', 'web/index.html', 'plugin/talaria/plugin.yaml']) {
      if (!existsSync(join(bundle, file)))
        throw new Error(`Incomplete Talaria bundle: missing ${file}`)
    }
  }
  const { TALARIA_SECRET, TALARIA_PASSWORD_HASH, TALARIA_HERMES_HOME } = parseEnv(previous)
  if (previous) {
    if (TALARIA_HERMES_HOME !== p.hermes)
      throw new Error('Use the original HERMES_HOME for Talaria')
    if (!TALARIA_SECRET || !TALARIA_PASSWORD_HASH) throw new Error('Incomplete Talaria server.env')
    passwordCheck(TALARIA_PASSWORD_HASH)
  }
  const secret = TALARIA_SECRET || randomBytes(32).toString('hex')
  const hash = TALARIA_PASSWORD_HASH || (await hashPassword(ask('New Talaria password', true)))
  const purge =
    !installing &&
    /^y(es)?$/i.test(ask('Delete conversations, queued messages, devices and credentials? [y/N]'))
  const config = pluginConfig(read(p.config), installing)
  const dotenv = pluginEnv(read(p.dotenv), installing ? secret : undefined)
  const systemctl = (...args: string[]) => command('systemctl', '--user', ...args)
  const profile = basename(dirname(p.hermes)) === 'profiles' ? [] : ['-p', 'default']
  const gateway = ['hermes', ...profile, 'gateway', 'restart', '--detach'] as const
  const restartGateway = () => command(...gateway)
  const state = installed ? systemctl('show', '--property=ActiveState,UnitFileState', service) : ''
  const changes = new Changes()
  try {
    if (
      installing &&
      command('loginctl', 'show-user', String(userInfo().uid), '--property=Linger', '--value') !==
        'yes'
    ) {
      command('loginctl', 'enable-linger')
      changes.undo.push(() => command('loginctl', 'disable-linger'))
    }
    if (watched) {
      systemctl('disable', '--now', watcher)
      changes.undo.push(() => systemctl('enable', '--now', watcher))
      const state = systemctl('show', '--property=ActiveState', '--value', worker)
      if (!['inactive', 'failed'].includes(state) || updating())
        throw new Error('Finish the active update first')
    }
    changes.undo.push(() => {
      systemctl('daemon-reload')
      if (installed) {
        systemctl(state.includes('UnitFileState=enabled') ? 'enable' : 'disable', service)
        systemctl(state.includes('ActiveState=active') ? 'restart' : 'stop', service)
      }
    })
    if (watched && installed) {
      // A request can arrive between disabling the watcher and stopping the server.
      systemctl('stop', service)
      if (updating()) throw new Error('Finish the active update first')
    }
    if (!installing && installed) systemctl('disable', '--now', service)
    if (installing) {
      changes.replace(p.app, (stage) => {
        mkdirSync(stage)
        writeFileSync(join(stage, 'version'), `${version}\n`)
        writeFileSync(join(stage, 'package.json'), '{"type":"module"}\n')
        cpSync(join(bundle, 'talaria.js'), join(stage, 'talaria.js'))
        cpSync(join(bundle, 'web'), join(stage, 'web'), { recursive: true })
      })
      changes.replace(p.plugin, (stage) =>
        cpSync(join(bundle, 'plugin/talaria'), stage, { recursive: true }),
      )
      changes.file(
        p.env,
        `TALARIA_SECRET=${secret}
TALARIA_PASSWORD_HASH=${hash}
TALARIA_DB=${JSON.stringify(p.db)}
TALARIA_WEB_ROOT=${JSON.stringify(join(p.app, 'web'))}
TALARIA_HERMES_HOME=${JSON.stringify(p.hermes)}
TALARIA_PORT=7720
`,
      )
      changes.file(p.unit, unit())
      if (key) {
        changes.file(p.key, key)
        changes.file(p.watcher, pathUnit)
        changes.file(p.worker, workerUnit())
        changes.replace(p.updater, (stage) => {
          mkdirSync(stage, { mode: 0o700 })
          writeFileSync(join(stage, 'package.json'), '{"type":"module"}')
          cpSync(join(bundle, 'talaria.js'), join(stage, 'talaria.js'))
          writeFileSync(
            join(stage, 'env'),
            `TALARIA_DB=${JSON.stringify(p.db)}
TALARIA_HERMES_HOME=${JSON.stringify(p.hermes)}
TALARIA_HERMES_BIN=${JSON.stringify(hermesBin)}
`,
            { mode: 0o600 },
          )
        })
      }
    } else {
      for (const path of [
        p.app,
        p.plugin,
        p.unit,
        p.updater,
        p.watcher,
        p.worker,
        join(p.data, 'staging'),
      ])
        changes.replace(path)
      if (purge) {
        const directory = join(p.hermes, 'talaria')
        if (lstatSync(directory, { throwIfNoEntry: false })?.isSymbolicLink())
          throw new Error('Refusing to purge a linked gateway outbox')
        const outbox = join(directory, 'outbox.db')
        for (const path of [
          p.env,
          p.key,
          join(p.data, 'update.result'),
          join(p.data, 'releases.json'),
          ...database,
          outbox,
          `${outbox}-journal`,
          `${outbox}-wal`,
          `${outbox}-shm`,
        ])
          changes.replace(path)
      }
    }
    changes.file(p.config, config)
    changes.file(p.dotenv, dotenv)
    systemctl('daemon-reload')
    if (installing) {
      if (!installed)
        changes.undo.push(() => {
          systemctl('disable', '--now', service)
          if (!previous) for (const file of database) rmSync(file, { force: true })
        })
      systemctl('enable', service)
      systemctl('restart', service)
      await waitForService(systemctl, host)
      if (key) {
        changes.undo.push(() => systemctl('disable', '--now', watcher))
        systemctl('enable', '--now', watcher)
      }
      restartGateway()
    }
  } catch (error) {
    changes.rollback(error)
  }
  changes.clean()
  if (!installing) {
    try {
      restartGateway()
    } catch {
      io.err(`Warning: Hermes gateway restart failed. Run ${gateway.join(' ')} manually.\n`)
    }
  }
  io.out(
    installing ? `Talaria installed. To enable HTTPS, run:\n${serve}\n` : 'Talaria uninstalled.\n',
  )
}

export async function install(io = output, host = runtime) {
  await apply(true, io, host)
}

export async function uninstall(io = output, host = runtime) {
  await apply(false, io, host)
}
