import { createHash, createPublicKey, type KeyObject, sign, verify } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

export type Manifest = {
  version: string
  commit: string
  notes: string
  sha256: string
  pluginSha256: string
  node: string
  hermes: string
  schema: number
}

const releases = 'https://github.com/greerviau/talaria/releases'
const nodeRange = '>=22.18.0 <23.0.0'
const maxManifest = 64 * 1024
const maxBundle = 32 * 1024 * 1024
const maxJson = 64 * 1024 * 1024
const maxFiles = 4096
const plugin = 'plugin/talaria'
const digest = /^[a-f0-9]{64}$/
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

function version(value: string) {
  if (typeof value !== 'string' || !stable.test(value)) return
  const parts = value.split('.').map(Number)
  if (parts.every(Number.isSafeInteger)) return parts
}

export function newer(candidate: string, current: string): boolean {
  const next = version(candidate)
  const prior = version(current)
  if (!next || !prior) return false
  for (const [index, part] of next.entries()) {
    const other = prior[index] as number
    if (part !== other) return part > other
  }
  return false
}

export function compatible(manifest: Manifest): boolean {
  const runtime = process.versions.node
  return (
    manifest.node === nodeRange &&
    runtime.startsWith('22.') &&
    (runtime === '22.18.0' || newer(runtime, '22.18.0')) &&
    manifest.hermes === '0.23.2' &&
    manifest.schema === 1
  )
}

function checkManifest(m: Manifest) {
  if (
    !m ||
    !version(m.version) ||
    typeof m.commit !== 'string' ||
    !/^[a-f0-9]{40}$/.test(m.commit) ||
    typeof m.notes !== 'string' ||
    !m.notes.trim() ||
    typeof m.sha256 !== 'string' ||
    !digest.test(m.sha256) ||
    typeof m.pluginSha256 !== 'string' ||
    !digest.test(m.pluginSha256) ||
    typeof m.node !== 'string' ||
    !m.node ||
    !version(m.hermes) ||
    !Number.isSafeInteger(m.schema) ||
    m.schema < 1
  )
    throw new Error('Invalid Talaria release manifest')
}

async function download(fetcher: typeof fetch, path: string, limit: number) {
  const response = await fetcher(`${releases}/${path}`, {
    signal: AbortSignal.timeout(limit === maxBundle ? 120_000 : 15_000),
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(`Release download failed (HTTP ${response.status})`)
  }
  const bytes = Buffer.alloc(limit)
  let size = 0
  for await (const chunk of response.body) {
    if (size + chunk.byteLength > limit) throw new Error('Release download too large')
    bytes.set(chunk, size)
    size += chunk.byteLength
  }
  return bytes.subarray(0, size)
}

export async function latest(publicKey: string, fetcher = fetch): Promise<Manifest> {
  const key = createPublicKey(publicKey)
  if (!publicKey.startsWith('-----BEGIN PUBLIC KEY-----') || key.asymmetricKeyType !== 'ed25519')
    throw new Error('Expected an Ed25519 public key')
  const [bytes, signature] = await Promise.all([
    download(fetcher, 'latest/download/manifest.json', maxManifest),
    download(fetcher, 'latest/download/manifest.sig', 64),
  ])
  if (!verify(null, bytes, key, signature)) throw new Error('Invalid release signature')
  const manifest = JSON.parse(bytes.toString('utf8'))
  checkManifest(manifest)
  return manifest
}

type File = [path: string, base64: string]

function cached(name: string) {
  return name === '__pycache__' || name.endsWith('.pyc')
}

function checkPath(path: string) {
  if (
    path.length > 512 ||
    !(path === 'talaria.js' || path.startsWith('web/') || path.startsWith(`${plugin}/`)) ||
    path
      .split('/')
      .some((part) => !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,254}$/.test(part) || cached(part))
  )
    throw new Error('Invalid release file path')
}

function collect(entries: [source: string, path: string][]): File[] {
  const files: File[] = []
  let size = 0
  function visit(source: string, path: string) {
    const stat = lstatSync(source)
    if (!stat.isDirectory() || (path !== plugin && path !== 'web')) checkPath(path)
    if (stat.isDirectory()) {
      for (const name of readdirSync(source).sort()) {
        if (!cached(name)) visit(join(source, name), `${path}/${name}`)
      }
      return
    }
    if (!stat.isFile()) throw new Error(`Expected a regular file: ${path}`)
    size += stat.size
    if (files.length >= maxFiles || size > maxJson) throw new Error('Release bundle too large')
    files.push([path, readFileSync(source, 'base64')])
  }
  for (const [source, path] of entries) visit(source, path)
  return files
}

function sha256(data: Buffer | string) {
  return createHash('sha256').update(data).digest('hex')
}

function hashPlugin(files: File[]) {
  const entries = files.filter(([path]) => path.startsWith(`${plugin}/`))
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return sha256(JSON.stringify(entries))
}

export function pluginDigest(path: string): string {
  return hashPlugin(collect([[path, plugin]]))
}

function validate(files: File[]) {
  if (!Array.isArray(files) || files.length > maxFiles) throw new Error('Invalid release bundle')
  const paths = new Set<string>()
  for (const file of files) {
    if (
      !Array.isArray(file) ||
      file.length !== 2 ||
      typeof file[0] !== 'string' ||
      typeof file[1] !== 'string'
    )
      throw new Error('Invalid release file')
    const [path, body] = file
    checkPath(path)
    if (paths.has(path)) throw new Error('Duplicate release file')
    paths.add(path)
    if (Buffer.from(body, 'base64').toString('base64') !== body)
      throw new Error('Invalid release file encoding')
  }
  for (const path of paths) {
    for (let parent = dirname(path); parent !== '.'; parent = dirname(parent)) {
      if (paths.has(parent)) throw new Error('Conflicting release paths')
    }
  }
  for (const path of [
    'talaria.js',
    'web/index.html',
    `${plugin}/__init__.py`,
    `${plugin}/plugin.yaml`,
  ]) {
    if (!paths.has(path)) throw new Error(`Missing release file: ${path}`)
  }
}

export function signRelease(
  dist: string,
  info: Pick<Manifest, 'version' | 'commit' | 'notes'>,
  privateKey: KeyObject,
): { manifest: Manifest; assets: Record<string, Buffer> } {
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 signing key')
  if (!lstatSync(dist).isDirectory() || !lstatSync(join(dist, 'plugin')).isDirectory())
    throw new Error('Expected a release directory')
  const files = collect(['talaria.js', 'web', plugin].map((path) => [join(dist, path), path]))
  validate(files)
  const json = Buffer.from(JSON.stringify(files))
  if (json.length > maxJson) throw new Error('Release bundle too large')
  const bundle = gzipSync(json, { level: 9 })
  if (bundle.length > maxBundle) throw new Error('Release bundle too large')
  const manifest = {
    ...info,
    sha256: sha256(bundle),
    pluginSha256: hashPlugin(files),
    node: nodeRange,
    hermes: '0.23.2',
    schema: 1,
  }
  checkManifest(manifest)
  const bytes = Buffer.from(JSON.stringify(manifest))
  if (bytes.length > maxManifest) throw new Error('Release manifest too large')
  return {
    manifest,
    assets: {
      'manifest.json': bytes,
      'manifest.sig': sign(null, bytes, privateKey),
      'talaria.json.gz': bundle,
    },
  }
}

export async function stage(
  manifest: Manifest,
  destination: string,
  fetcher = fetch,
): Promise<void> {
  checkManifest(manifest)
  if (!compatible(manifest)) throw new Error('Incompatible Talaria release')
  const bundle = await download(fetcher, `download/v${manifest.version}/talaria.json.gz`, maxBundle)
  if (sha256(bundle) !== manifest.sha256) throw new Error('Release bundle digest mismatch')
  const files: File[] = JSON.parse(
    gunzipSync(bundle, { maxOutputLength: maxJson }).toString('utf8'),
  )
  validate(files)
  if (hashPlugin(files) !== manifest.pluginSha256) throw new Error('Plugin digest mismatch')
  if (!lstatSync(destination).isDirectory() || readdirSync(destination).length)
    throw new Error('Expected an empty staging directory')
  for (const [path, data] of files) {
    const file = join(destination, path)
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file, data, { encoding: 'base64', flag: 'wx', mode: 0o600 })
  }
}
