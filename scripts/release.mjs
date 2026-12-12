import { execFileSync } from 'node:child_process'
import { createPrivateKey, generateKeyPairSync } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openAsBlob,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { latest, signRelease, stage } from '../cli/src/release.ts'

const repo = dirname(import.meta.dirname)

function outsideRepo(path) {
  if (path === repo || path.startsWith(repo + sep))
    throw new Error('Keep release keys outside the checkout')
}

function keygen(directory) {
  const target = resolve(directory)
  outsideRepo(join(realpathSync(dirname(target)), basename(target)))
  mkdirSync(target, { mode: 0o700 })
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  writeFileSync(join(target, 'release.key'), privateKey.export({ type: 'pkcs8', format: 'pem' }), {
    mode: 0o600,
    flag: 'wx',
  })
  writeFileSync(join(target, 'release.pub'), publicKey.export({ type: 'spki', format: 'pem' }), {
    flag: 'wx',
  })
}

function git(...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: repo,
    encoding: 'utf8',
  }).trim()
}

function create(key, notesFile, output) {
  const { version } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))
  if (git('status', '--porcelain', '--untracked-files=all'))
    throw new Error('Release requires a clean checkout')
  const commit = git('rev-parse', 'HEAD')
  if (git('rev-parse', '--verify', `refs/tags/v${version}^{commit}`) !== commit)
    throw new Error(`HEAD must match the v${version} tag`)
  outsideRepo(realpathSync(key))
  // Rebuild all three components before signing. The version alone cannot
  // distinguish stale output from another checkout of the same version.
  execFileSync('npm', ['run', 'build'], { cwd: repo, stdio: 'inherit' })
  if (
    git('status', '--porcelain', '--untracked-files=all') ||
    git('rev-parse', 'HEAD') !== commit ||
    git('rev-parse', '--verify', `refs/tags/v${version}^{commit}`) !== commit
  )
    throw new Error('Sources changed during the release build')
  const dist = join(repo, 'dist')
  const server = join(dist, 'talaria.js')
  if (
    !lstatSync(dist).isDirectory() ||
    !lstatSync(server).isFile() ||
    execFileSync(process.execPath, [server, 'version'], { encoding: 'utf8' }).trim() !== version
  )
    throw new Error(`Rebuild dist for v${version}`)
  const notes = readFileSync(notesFile, 'utf8')
  const { assets } = signRelease(
    dist,
    { version, commit, notes },
    createPrivateKey(readFileSync(key)),
  )
  mkdirSync(output)
  for (const [name, data] of Object.entries(assets))
    writeFileSync(join(output, name), data, { flag: 'wx' })
}

async function verify(key, directory) {
  const local = async (url) => new Response(await openAsBlob(join(directory, basename(url))))
  const manifest = await latest(readFileSync(key, 'utf8'), local)
  const staging = mkdtempSync(join(tmpdir(), 'talaria-verify-'))
  try {
    await stage(manifest, staging, local)
    console.log(
      `Verified v${manifest.version} at ${manifest.commit}\n${manifest.sha256}  talaria.json.gz`,
    )
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

const [command, ...args] = process.argv.slice(2)
if (command === 'keygen' && args.length === 1) keygen(...args)
else if (command === 'create' && args.length === 3) create(...args)
else if (command === 'verify' && args.length === 2) await verify(...args)
else
  throw new Error(
    'Use keygen DIR, create PRIVATE_KEY NOTES_FILE OUTPUT_DIR or verify PUBLIC_KEY OUTPUT_DIR',
  )
