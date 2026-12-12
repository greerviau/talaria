import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import {
  copyFileSync,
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
import { basename, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { expect, onTestFinished, test, vi } from 'vitest'
import { compatible, latest, newer, pluginDigest, signRelease, stage } from '../src/release.ts'

const info = { version: '1.10.0', commit: '8'.repeat(40), notes: 'Fix file uploads.\n' }
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString()

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'talaria-release-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const dist = join(root, 'dist')
  const destination = join(root, 'stage')
  const plugin = join(dist, 'plugin/talaria')
  mkdirSync(destination)
  mkdirSync(plugin, { recursive: true })
  mkdirSync(join(dist, 'web/assets'), { recursive: true })
  writeFileSync(join(dist, 'talaria.js'), `console.log('${info.version}')`)
  writeFileSync(join(dist, 'web/index.html'), 'page')
  writeFileSync(join(dist, 'web/assets/icon.png'), Buffer.from([0, 255, 127]))
  writeFileSync(join(plugin, '__init__.py'), '')
  writeFileSync(join(plugin, 'plugin.yaml'), 'name: talaria')
  const { manifest, assets } = signRelease(dist, info, privateKey)
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    const asset = assets[basename(String(url))]
    if (!asset) throw new Error(`Missing asset ${url}`)
    return new Response(new Uint8Array(asset))
  })
  return { root, dist, plugin, destination, manifest, assets, fetcher }
}

test('round trip verifies exact release URLs and extracts only app and plugin files', async () => {
  const { dist, plugin, destination, manifest, assets, fetcher } = fixture()
  mkdirSync(join(plugin, '__pycache__'))
  writeFileSync(join(plugin, '__pycache__/unused'), 'cache')
  writeFileSync(join(plugin, 'module.pyc'), 'bytecode')
  writeFileSync(join(dist, 'release.pub'), 'another key')
  expect(signRelease(dist, info, privateKey).assets).toEqual(assets)
  const verified = await latest(pem, fetcher)
  expect(verified).toEqual(manifest)
  expect(verified).toMatchObject(info)
  expect(compatible(verified)).toBe(true)
  await stage(verified, destination, fetcher)
  const releases = 'https://github.com/greerviau/talaria/releases'
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    `${releases}/latest/download/manifest.json`,
    `${releases}/latest/download/manifest.sig`,
    `${releases}/download/v1.10.0/talaria.json.gz`,
  ])
  expect(readdirSync(destination).sort()).toEqual(['plugin', 'talaria.js', 'web'])
  expect(readdirSync(join(destination, 'plugin/talaria')).sort()).toEqual([
    '__init__.py',
    'plugin.yaml',
  ])
  expect(readFileSync(join(destination, 'web/assets/icon.png'))).toEqual(Buffer.from([0, 255, 127]))
  expect(pluginDigest(join(destination, 'plugin/talaria'))).toBe(pluginDigest(plugin))
  writeFileSync(join(dist, 'web/index.html'), 'updated')
  const next = signRelease(dist, info, privateKey).manifest
  expect(next.sha256).not.toBe(manifest.sha256)
  expect(next.pluginSha256).toBe(manifest.pluginSha256)
  writeFileSync(join(plugin, 'other.py'), '')
  expect(pluginDigest(plugin)).not.toBe(manifest.pluginSha256)
})

test('only the pinned Ed25519 key can authenticate the exact manifest bytes', async () => {
  const { assets, fetcher } = fixture()
  const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' })
  await expect(latest(String(other), fetcher)).rejects.toThrow('signature')
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey
  await expect(latest(String(ec.export({ type: 'spki', format: 'pem' })), fetcher)).rejects.toThrow(
    'Ed25519',
  )
  assets['manifest.json'] = Buffer.from('{')
  await expect(latest(pem, fetcher)).rejects.toThrow('signature')
})

test('rejects malformed signed manifests and unsupported releases before downloading a bundle', async () => {
  const { manifest, assets, fetcher, destination } = fixture()
  for (const invalid of [
    { version: '../../url' },
    { schema: '1' },
    { sha256: [] },
    { commit: 'abc' },
    { pluginSha256: 'x' },
    { notes: null },
  ]) {
    const bytes = Buffer.from(JSON.stringify({ ...manifest, ...invalid }))
    assets['manifest.json'] = bytes
    assets['manifest.sig'] = sign(null, bytes, privateKey)
    await expect(latest(pem, fetcher)).rejects.toThrow('manifest')
  }
  fetcher.mockClear()
  await expect(stage({ ...manifest, version: '1.2.3?url' }, destination, fetcher)).rejects.toThrow(
    'manifest',
  )
  for (const change of [{ node: '>=23' }, { hermes: '0.24.0' }, { schema: 2 }]) {
    const candidate = { ...manifest, ...change }
    expect(compatible(candidate)).toBe(false)
    await expect(stage(candidate, destination, fetcher)).rejects.toThrow('Incompatible')
  }
  expect(fetcher).not.toHaveBeenCalled()
})

test('HTTP errors and oversized streamed responses fail closed', async () => {
  const { assets, fetcher, manifest, destination } = fixture()
  await expect(latest(pem, async () => new Response(null, { status: 404 }))).rejects.toThrow('404')
  assets['manifest.json'] = Buffer.alloc(65537)
  await expect(latest(pem, fetcher)).rejects.toThrow('too large')
  const chunk = new Uint8Array(1024 * 1024)
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(chunk)
    },
  })
  await expect(stage(manifest, destination, async () => new Response(stream))).rejects.toThrow(
    'too large',
  )
  const member = gzipSync(chunk)
  const bundle = Buffer.concat(Array(65).fill(member))
  assets['talaria.json.gz'] = bundle
  const sha256 = createHash('sha256').update(bundle).digest('hex')
  await expect(stage({ ...manifest, sha256 }, destination, fetcher)).rejects.toMatchObject({
    code: 'ERR_BUFFER_TOO_LARGE',
  })
  expect(readdirSync(destination)).toEqual([])
})

test('checks the plugin before writing and checks the bundle before decompressing', async () => {
  const { manifest, assets, fetcher, destination } = fixture()
  await expect(
    stage({ ...manifest, pluginSha256: '0'.repeat(64) }, destination, fetcher),
  ).rejects.toThrow('Plugin digest')
  assets['talaria.json.gz'] = Buffer.from('invalid gzip')
  await expect(stage(manifest, destination, fetcher)).rejects.toThrow('bundle digest')
  expect(readdirSync(destination)).toEqual([])
})

test('rejects malformed or conflicting files before staging any data', async () => {
  const { manifest, assets, fetcher, destination } = fixture()
  const files = JSON.parse(gunzipSync(assets['talaria.json.gz'] as Buffer).toString())
  for (const extra of [
    [['web/../../outside', '']],
    [['web/../talaria.js', '']],
    [['web//index.html', '']],
    [['web/..\\outside', '']],
    [['/tmp/file', '']],
    [['release.pub', '']],
    [['plugin/talaria/__pycache__/mod.pyc', '']],
    [['web/logo', 'not base64']],
    [['web/logo', { symlink: '../' }]],
    [['talaria.js', '']],
    [['web/index.html/asset', '']],
    Array.from({ length: 4097 }, (_, i) => [`web/file${i}`, '']),
  ]) {
    const bundle = gzipSync(JSON.stringify([...files, ...extra]))
    assets['talaria.json.gz'] = bundle
    const sha256 = createHash('sha256').update(bundle).digest('hex')
    await expect(stage({ ...manifest, sha256 }, destination, fetcher)).rejects.toThrow(/release/i)
    expect(readdirSync(destination)).toEqual([])
  }
})

test('refuses links in a build, a linked staging directory or existing staging files', async () => {
  const { root, dist, plugin, manifest, fetcher, destination } = fixture()
  symlinkSync(dist, join(plugin, 'link'))
  expect(() => signRelease(dist, info, privateKey)).toThrow('regular file')
  expect(() => pluginDigest(plugin)).toThrow('regular file')
  const link = join(root, 'link')
  symlinkSync(destination, link)
  await expect(stage(manifest, link, fetcher)).rejects.toThrow('empty staging')
  symlinkSync(dist, join(destination, 'web'))
  await expect(stage(manifest, destination, fetcher)).rejects.toThrow('empty staging')
})

test('compares only canonical stable versions numerically', () => {
  expect(newer('1.10.0', '1.9.11')).toBe(true)
  expect(newer('1.10.0', '2.0.0')).toBe(false)
  expect(newer('0.0.1', '0.0.0')).toBe(true)
  expect(newer('1.0.0', '1.0.0')).toBe(false)
  for (const value of [
    'v2.0.0',
    '02.0.0',
    '2.0',
    '2.1.1-alpha',
    '2.1.1+tag',
    '2.0.0\n',
    '9007199254740992.0.0',
  ]) {
    expect(newer(value, '1.0.0')).toBe(false)
    expect(newer('3.0.0', value)).toBe(false)
  }
})

test('release CLI requires clean tagged sources and matching build, pins the verify key and never overwrites keys', () => {
  const { root, dist } = fixture()
  const parent = mkdtempSync(join(tmpdir(), 'talaria-keys-'))
  const keys = join(parent, 'keys')
  onTestFinished(() => rmSync(parent, { recursive: true, force: true }))
  const repo = join(import.meta.dirname, '../..')
  for (const path of ['scripts', 'cli/src']) mkdirSync(join(root, path), { recursive: true })
  for (const path of ['scripts/release.mjs', 'cli/src/release.ts'])
    copyFileSync(join(repo, path), join(root, path))
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ type: 'module', version: info.version }),
  )
  writeFileSync(join(root, 'notes'), info.notes)
  writeFileSync(
    join(root, 'git'),
    `#!/bin/sh
case "$*" in
  "--no-optional-locks status --porcelain --untracked-files=all") echo "$DIRTY" ;;
  "--no-optional-locks rev-parse HEAD") echo "${info.commit}" ;;
  "--no-optional-locks rev-parse --verify refs/tags/v${info.version}^{commit}") echo "$TAG" ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o700 },
  )
  writeFileSync(
    join(root, 'npm'),
    `#!/bin/sh
test "$*" = "run build" || exit 1
echo 'fresh' > dist/web/index.html
`,
    { mode: 0o700 },
  )
  const env = { ...process.env, PATH: `${root}:${process.env.PATH}`, DIRTY: '', TAG: info.commit }
  const run = (...args: string[]) =>
    execFileSync(process.execPath, ['scripts/release.mjs', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: 'pipe',
      env,
    })
  const create = () => run('create', join(keys, 'release.key'), 'notes', 'out')
  expect(() => run('keygen', 'keys')).toThrow('outside')
  run('keygen', keys)
  expect(statSync(keys).mode & 0o777).toBe(0o700)
  expect(statSync(join(keys, 'release.key')).mode & 0o777).toBe(0o600)
  expect(() => run('keygen', keys)).toThrow('EEXIST')
  env.DIRTY = ' M file'
  expect(create).toThrow('clean checkout')
  env.DIRTY = ''
  env.TAG = '9'.repeat(40)
  expect(create).toThrow('HEAD must match')
  env.TAG = info.commit
  expect(() => run('create', 'notes', 'notes', 'out')).toThrow('outside')
  create()
  const signed = JSON.parse(gunzipSync(readFileSync(join(root, 'out/talaria.json.gz'))).toString())
  expect(signed).toContainEqual(['web/index.html', Buffer.from('fresh\n').toString('base64')])
  expect(run('verify', join(keys, 'release.pub'), 'out')).toContain(
    `Verified v${info.version} at ${info.commit}`,
  )
  writeFileSync(join(root, 'out/talaria.json.gz'), 'broken')
  expect(() => run('verify', join(keys, 'release.pub'), 'out')).toThrow('bundle digest')
  writeFileSync(join(dist, 'talaria.js'), "console.log('0.0.0')")
  expect(create).toThrow('Rebuild dist')
}, 120000)

test('runtime, signing key and manifest size limits', () => {
  const { manifest, dist } = fixture()
  expect(compatible(manifest, '22.17.9')).toBe(false)
  expect(compatible(manifest, '23.0.0')).toBe(false)
  expect(compatible(manifest, '22.18.0')).toBe(true)
  expect(() =>
    signRelease(dist, info, generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey),
  ).toThrow('Ed25519')
  expect(() => signRelease(dist, { ...info, notes: 'x'.repeat(65536) }, privateKey)).toThrow(
    'too large',
  )
})
