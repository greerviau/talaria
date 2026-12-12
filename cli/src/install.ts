import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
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
import { dirname, join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { hashPassword, passwordCheck } from '../../server/src/auth.ts'
import { pluginConfig, pluginEnv } from './install-hermes.ts'

const service = 'talaria.service'
const serve = 'tailscale serve --bg --https=443 http://127.0.0.1:7720'
const output = {
  out(text: string) {
    process.stdout.write(text)
  },
}

function paths() {
  const home = process.env.HOME || homedir()
  const hermes = resolve(process.env.HERMES_HOME || join(home, '.hermes'))
  const config = process.env.XDG_CONFIG_HOME || join(home, '.config')
  const data = join(home, '.local/share/talaria')
  return {
    hermes,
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

const runtime = { command, ask, bundle: import.meta.dirname }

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
    if (errors.length > 1) {
      throw new AggregateError(
        errors,
        `${error}. Rollback incomplete. Check ${this.backups.join(', ')}`,
      )
    }
    this.clean()
    throw error
  }

  clean() {
    for (const tmp of this.backups) rmSync(tmp, { recursive: true, force: true })
  }
}

function unit() {
  const node = JSON.stringify(process.execPath.replaceAll('%', '%%').replaceAll('$', () => '$$'))
  return `[Unit]
Description=Talaria

[Service]
Type=exec
EnvironmentFile=%h/.local/share/talaria/server.env
ExecStart=${node} "%h/.local/share/talaria/app/talaria.js" serve
UMask=0077
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
`
}

async function apply(
  installing: boolean,
  io: typeof output,
  { command, ask, bundle }: typeof runtime,
) {
  const p = paths()
  const previous = read(p.env)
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
    !installing && /^y(es)?$/i.test(ask('Delete conversations, devices and credentials? [y/N]'))
  const config = pluginConfig(read(p.config), installing)
  const dotenv = pluginEnv(read(p.dotenv), installing ? secret : undefined)
  const systemctl = (...args: string[]) => command('systemctl', '--user', ...args)
  const restartGateway = () => command('hermes', 'gateway', 'restart', '--detach')
  const state = installed ? systemctl('show', '--property=ActiveState,UnitFileState', service) : ''
  const changes = new Changes()
  let gateway = false
  try {
    if (
      installing &&
      command('loginctl', 'show-user', String(userInfo().uid), '--property=Linger', '--value') !==
        'yes'
    ) {
      command('loginctl', 'enable-linger')
      changes.undo.push(() => command('loginctl', 'disable-linger'))
    }
    changes.undo.push(() => {
      if (gateway) restartGateway()
    })
    changes.undo.push(() => {
      systemctl('daemon-reload')
      if (installed) {
        systemctl(state.includes('UnitFileState=enabled') ? 'enable' : 'disable', service)
        systemctl(state.includes('ActiveState=active') ? 'restart' : 'stop', service)
      }
    })
    if (!installing && installed) systemctl('disable', '--now', service)
    if (installing) {
      changes.replace(p.app, (stage) => {
        mkdirSync(stage)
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
    } else {
      for (const path of [p.app, p.plugin, p.unit]) changes.replace(path)
      if (purge) {
        for (const path of [p.env, ...database]) changes.replace(path)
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
    }
    gateway = true
    restartGateway()
    if (installing) systemctl('is-active', '--quiet', service)
  } catch (error) {
    changes.rollback(error)
  }
  changes.clean()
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
