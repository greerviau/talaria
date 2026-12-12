import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { startServer } from '@talaria/server'
import { install, uninstall } from './install.ts'
import { updates } from './jobs.ts'
import { version } from './version.ts'
import { applyUpdate, localHost } from './worker.ts'

const USAGE = `Usage: talaria <command>

Commands:
  version                 Print the bundled version
  install                 Install or update the service and Hermes plugin
  uninstall               Remove the service and plugin
  serve [--port <port>]   Run the Talaria server on 127.0.0.1 (default port 7720)
`

export interface Output {
  out(text: string): void
  err(text: string): void
}

/** Runs one command and returns its exit code. */
export async function run(args: string[], output: Output): Promise<number> {
  const [command, ...rest] = args
  const data = process.env.TALARIA_DB && dirname(process.env.TALARIA_DB)
  const home = process.env.TALARIA_HERMES_HOME
  switch (command) {
    case 'apply-update':
      if (!data || !home || !process.env.INVOCATION_ID || rest.length) return 2
      await applyUpdate(localHost(data, home))
      return 0
    case 'version':
      output.out(`${version}\n`)
      return 0
    case 'install':
    case 'uninstall':
      if (rest.length) {
        output.err(USAGE)
        return 2
      }
      try {
        await (command === 'install' ? install : uninstall)(output)
        return 0
      } catch (error) {
        output.err(`Talaria: ${error instanceof Error ? error.message : String(error)}\n`)
        return 1
      }
    case 'serve': {
      const { values } = parseArgs({ args: rest, options: { port: { type: 'string' } } })
      const server = await startServer({
        port: Number(values.port ?? process.env.TALARIA_PORT ?? 7720),
        version,
        updates:
          data &&
          home &&
          existsSync(join(data, 'release.pub')) &&
          existsSync(join(data, 'updater/env'))
            ? updates(data, join(home, 'plugins/platforms/talaria'), version)
            : undefined,
        paused: data ? () => existsSync(join(data, 'cutover.json')) : undefined,
        dbPath: process.env.TALARIA_DB,
        secret: process.env.TALARIA_SECRET,
        passwordHash: process.env.TALARIA_PASSWORD_HASH,
        webRoot: process.env.TALARIA_WEB_ROOT,
      })
      output.out(`Talaria is listening on http://127.0.0.1:${server.port}\n`)
      return 0
    }
    case 'help':
    case '--help':
      output.out(USAGE)
      return 0
    default:
      output.err(USAGE)
      return 2
  }
}
