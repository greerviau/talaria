import { generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { openDatabase } from '../../server/src/database.ts'
import { assertIdle } from '../src/gateway.ts'
import { updates } from '../src/jobs.ts'
import { signRelease } from '../src/release.ts'
import { applyUpdate } from '../src/worker.ts'

function setup() {
  const data = mkdtempSync(join(tmpdir(), 'job-'))
  const db = openDatabase(join(data, 'talaria.db'))
  onTestFinished(() => {
    db.close()
    rmSync(data, { recursive: true, force: true })
  })
  return { data, db }
}

test('idle checks cover other channels and pending prompts, failing closed without live data', async () => {
  const { data, db } = setup()
  await expect(assertIdle(data, data)).rejects.toThrow('Cannot verify')
  let work: object = { active_agents: 0, active_work: [{ kind: 'chat', session: 'another' }] }
  const server = createServer((socket) =>
    socket.once('data', (part) => {
      const { verb } = JSON.parse(part.toString())
      socket.end(
        `${JSON.stringify({ protocol: 1, ok: true, result: { pid: 2, ...(verb === 'identify' ? { code_version: '0.23.2' } : work) } })}\n`,
      )
    }),
  )
  server.listen(join(data, 'gateway.sock'))
  await once(server, 'listening')
  onTestFinished(() => {
    server.close()
  })
  await expect(assertIdle(data, data)).rejects.toThrow('busy')
  work = { active_agents: 0 }
  await expect(assertIdle(data, data)).rejects.toThrow('busy')
  work = { active_agents: 0, active_work: [] }
  await assertIdle(data, data)
  await expect(assertIdle(data, data, true)).rejects.toThrow('systemd-managed')
  db.exec(`INSERT INTO conversations(id,agent_id,state,last_activity) VALUES('c','hermes','inbox',0);
    INSERT INTO prompts(chat_id,request_id,kind,text,options) VALUES('c','request','approval','approve','[]')`)
  await expect(assertIdle(data, data)).rejects.toThrow('pending prompts')
})

function fixture(change = false) {
  const { data } = setup()
  const dist = join(data, 'dist')
  const plugin = join(data, 'plugin/talaria')
  const app = join(data, 'app')
  mkdirSync(app)
  writeFileSync(join(app, 'version'), '1.0.0')
  mkdirSync(join(dist, 'plugin/talaria'), { recursive: true })
  mkdirSync(join(dist, 'web'))
  writeFileSync(join(dist, 'web/index.html'), 'new')
  writeFileSync(join(dist, 'talaria.js'), "console.log('1.1.0')")
  writeFileSync(join(dist, 'plugin/talaria/__init__.py'), '')
  writeFileSync(join(dist, 'plugin/talaria/plugin.yaml'), 'name: talaria')
  cpSync(join(dist, 'plugin'), join(data, 'plugin'), { recursive: true })
  if (change) writeFileSync(join(plugin, '__init__.py'), 'old')
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  writeFileSync(join(data, 'release.pub'), publicKey.export({ format: 'pem', type: 'spki' }))
  const { assets } = signRelease(
    dist,
    { version: '1.1.0', notes: 'Changes', commit: '0'.repeat(40) },
    privateKey,
  )
  const fetcher = vi.fn<typeof fetch>(
    async (url) => new Response(new Uint8Array(assets[basename(String(url))] ?? [])),
  )
  const host = {
    data,
    plugin,
    idle: vi.fn(async () => {}),
    connected: vi.fn(async (v: string) => v),
    systemctl: vi.fn(() => ''),
    refused: async () => true,
    restartGateway: vi.fn(),
  }
  const api = updates(data, plugin, '1.0.0', fetcher)
  return { api, assets, host, fetcher, app }
}

test('coalesces daily checks and retains a stale result on verification failure', async () => {
  const { api, assets, fetcher } = fixture()
  await Promise.all([api.check(false), api.check(false)])
  await api.check(false)
  expect(fetcher).toHaveBeenCalledTimes(2)
  assets['manifest.sig'] = Buffer.alloc(64)
  expect(await api.check(true)).toMatchObject({ stale: true, latest: { version: '1.1.0' } })
  expect(api.install('1.1.0', api.status().latest?.review ?? '')).toBeUndefined()
})

test
  .skipIf(process.versions.node.split('.')[0] !== '22')
  .each(['web', 'plugin', 'tamper', 'offline', 'refusal'])(
  'persisted worker job %s',
  async (mode) => {
    const { api, assets, host, fetcher, app } = fixture(mode === 'plugin' || mode === 'refusal')
    await api.check(false)
    expect(api.install('1.0.0', api.status().latest?.review ?? '')).toBeUndefined()
    const job = api.install('1.1.0', api.status().latest?.review ?? '')?.job
    if (!job) throw new Error('Expected job')
    expect(api.install('1.1.0', api.status().latest?.review ?? '')?.job?.id).toBe(job.id)
    expect(api.install('1.2.0', api.status().latest?.review ?? '')).toBeUndefined()
    if (mode === 'tamper') assets['talaria.json.gz'] = Buffer.from('bad')
    if (mode === 'offline')
      host.connected.mockImplementation(async (v) => {
        if (v === '1.1.0') throw new Error('offline')
        return v
      })
    if (mode === 'refusal')
      host.restartGateway.mockImplementation(() => {
        throw new Error('busy')
      })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => log.mockRestore())
    await applyUpdate(host, fetcher)
    await applyUpdate(host, fetcher)
    const success = mode === 'web' || mode === 'plugin'
    expect(api.status().job).toMatchObject({
      id: job.id,
      phase: success ? 'succeeded' : mode === 'tamper' ? 'failed' : 'rolled-back',
    })
    expect(readFileSync(join(app, 'version'), 'utf8').trim()).toBe(success ? '1.1.0' : '1.0.0')
    expect(host.restartGateway).toHaveBeenCalledTimes(
      mode === 'plugin' || mode === 'refusal' ? 1 : 0,
    )
    if (mode === 'tamper') expect(host.systemctl).not.toHaveBeenCalled()
    if (mode === 'plugin') expect(host.connected).toHaveBeenCalledWith('1.1.0', '1.0.0')
  },
)

test.skipIf(!process.versions.node.startsWith('22.'))(
  'a busy gateway during recovery leaves a durable retry for the next worker',
  async () => {
    const { api, host, fetcher } = fixture(true)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => log.mockRestore())
    await api.check(false)
    api.install('1.1.0', api.status().latest?.review ?? '')
    host.connected.mockImplementation(async (version) => {
      if (version === '1.1.0') {
        host.idle.mockRejectedValueOnce(new Error('busy'))
        throw new Error('new plugin failed')
      }
      return version
    })
    await expect(applyUpdate(host, fetcher)).rejects.toThrow('recovery failed')
    expect(api.status().job?.phase).toBe('rolling-back')
    await applyUpdate(host, fetcher)
    expect(api.status().job?.phase).toBe('rolled-back')
    expect(host.restartGateway).toHaveBeenCalledTimes(2)
  },
)

test('confirmation binds the reviewed release and whether the gateway restarts', async () => {
  const { api, host } = fixture()
  const plan = (await api.check(false)).latest
  if (!plan) throw new Error('Missing release')
  expect(plan.restartGateway).toBe(false)
  writeFileSync(join(host.plugin, '__init__.py'), 'changed')
  expect(api.status().latest?.restartGateway).toBe(true)
  expect(api.install(plan.version, plan.review)).toBeUndefined()
  expect(api.status().job).toBeUndefined()
})
