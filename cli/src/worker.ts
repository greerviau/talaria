import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { type CutoverHost, cutover, RecoveryFailed, RolledBack, recover } from './cutover.ts'
import { assertIdle, unchangedGateway } from './gateway.ts'
import { type Job, read, save } from './jobs.ts'
import { compatible, latest, newer, pluginDigest, stage } from './release.ts'

function systemctl(...args: string[]) {
  return execFileSync('systemctl', ['--user', ...args], {
    encoding: 'utf8',
    timeout: 120000,
  }).trim()
}

async function health(version: string, digest: string, previous?: string) {
  const response = await fetch('http://127.0.0.1:7720/api/health', {
    signal: AbortSignal.timeout(1000),
    redirect: 'error',
  })
  if (!response.ok) return
  const h = await response.json()
  if (
    h?.ok &&
    h.version === version &&
    h.pluginSha256 === digest &&
    typeof h.gateway === 'string' &&
    h.gateway &&
    h.gateway !== previous &&
    h.pid > 0 &&
    systemctl('show', '--property=MainPID', '--value', 'talaria.service') === String(h.pid)
  )
    return h.gateway as string
}

export function localHost(data: string, home: string) {
  let identity: unknown
  const plugin = join(home, 'plugins/platforms/talaria')
  const profile = basename(dirname(home)) === 'profiles' ? [] : ['-p', 'default']
  return {
    data,
    plugin,
    systemctl,
    async idle(managed = false) {
      identity = await assertIdle(home, data, managed)
    },
    refused: () => unchangedGateway(home, identity).catch(() => false),
    restartGateway() {
      execFileSync(
        process.env.TALARIA_HERMES_BIN || 'hermes',
        [...profile, 'gateway', 'restart', '--detach'],
        {
          env: { ...process.env, HERMES_HOME: home },
          stdio: ['ignore', 'inherit', 'inherit'],
          timeout: 120000,
        },
      )
    },
    async connected(version: string, previous?: string) {
      const digest = pluginDigest(plugin)
      const deadline = Date.now() + 90000
      do {
        const gateway = await health(version, digest, previous).catch(() => undefined)
        if (gateway) return gateway
        await delay(500)
      } while (Date.now() < deadline)
      throw new Error('Talaria or its paired gateway did not reconnect.')
    },
  }
}

export async function applyUpdate(runtime: ReturnType<typeof localHost>, fetcher = fetch) {
  const { data, plugin } = runtime
  const pending = join(data, 'update.pending')
  const job = read<Job>(pending)
  if (!job) {
    if (existsSync(join(data, 'cutover.json'))) {
      await recover({
        ...runtime,
        phase: () => {},
        ready: async (version) => {
          await runtime.connected(version)
        },
      })
      const path = join(data, 'update.result')
      const last = read<Job>(path)
      if (last) save(path, { ...last, phase: 'rolled-back', message: 'Recovery completed.' })
    }
    return
  }
  const stageDir = join(data, 'staging')
  const journal = join(data, 'cutover.json')
  let original: string | undefined
  const host: CutoverHost = {
    ...runtime,
    idle: () => runtime.idle(job.restartGateway),
    phase(phase) {
      job.phase = phase
      save(pending, job)
    },
    async ready(version) {
      await runtime.connected(
        version,
        job.restartGateway && version === job.version ? original : undefined,
      )
    },
  }
  let outcome: Job['phase']
  try {
    if (['succeeded', 'failed', 'rolled-back', 'recovery-failed'].includes(job.phase)) {
      // The worker may have exited between persisting and archiving the result.
      outcome = job.phase
    } else if ((await recover(host)) || job.phase === 'rolling-back') {
      outcome = 'rolled-back'
    } else {
      const current = readFileSync(join(data, 'app/version'), 'utf8').trim()
      if (current === job.version && job.phase === 'checking') {
        // A kill after the journal was removed must never undo a committed update.
        await runtime.connected(current)
      } else {
        if (!newer(job.version, current)) throw new Error('Version is no longer newer.')
        await host.idle()
        original = await runtime.connected(current)
        job.phase = 'downloading'
        save(pending, job)
        const manifest = await latest(readFileSync(join(data, 'release.pub'), 'utf8'), fetcher)
        if (
          manifest.version !== job.version ||
          manifest.sha256 !== job.sha256 ||
          !compatible(manifest) ||
          job.restartGateway !== (pluginDigest(plugin) !== manifest.pluginSha256)
        )
          throw new Error('Release changed or needs manual maintenance.')
        rmSync(stageDir, { recursive: true, force: true })
        mkdirSync(stageDir, { mode: 0o700 })
        await stage(manifest, stageDir, fetcher)
        job.phase = 'verifying'
        save(pending, job)
        writeFileSync(join(stageDir, 'package.json'), '{"type":"module"}')
        const version = execFileSync(process.execPath, ['talaria.js', 'version'], {
          cwd: stageDir,
          encoding: 'utf8',
          timeout: 15000,
        }).trim()
        if (version !== job.version) throw new Error('Unexpected bundle version.')
        await cutover(host, stageDir, current, job.version, job.restartGateway)
      }
      outcome = 'succeeded'
    }
  } catch (error) {
    console.error('Talaria update failed', error)
    if (error instanceof RecoveryFailed || existsSync(journal)) {
      if ((job.recoveries ?? 0) < 8 && existsSync(journal)) {
        job.phase = 'rolling-back'
        job.recoveries = (job.recoveries ?? 0) + 1
        job.message = 'Waiting for Hermes before retrying recovery.'
        save(pending, job)
        // Restart=on-failure runs the independent worker again, including
        // when the gateway is slower to boot than the Talaria user service.
        throw error
      }
      outcome = 'recovery-failed'
      job.message = 'Recovery needs attention. Check the updater service log on the host.'
    } else if (error instanceof RolledBack) {
      outcome = 'rolled-back'
      job.message = 'Health checks or restart failed. The previous release is running.'
    } else {
      outcome = 'failed'
      job.message =
        error instanceof Error &&
        /^(Hermes may be busy|Cannot verify Hermes activity|Resolve pending prompts|Updates require Hermes|Plugin updates require)/.test(
          error.message,
        )
          ? error.message
          : 'Update failed. Check the updater log and retry.'
    }
  }
  if (outcome === 'rolled-back' && job.recoveries) job.message = 'Recovery completed.'
  job.phase = outcome
  save(pending, job)
  renameSync(pending, join(data, 'update.result'))
  rmSync(stageDir, { recursive: true, force: true })
}
