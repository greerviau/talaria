import { parseArgs } from 'node:util'
import { startServer } from '@talaria/server'
import { install, uninstall } from './install.ts'

declare const TALARIA_VERSION: string
export const version = typeof TALARIA_VERSION === 'string' ? TALARIA_VERSION : 'development'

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
  switch (command) {
    case 'version':
      output.out(version + '\n')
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
