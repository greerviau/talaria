import { cpSync, readFileSync, rmSync } from 'node:fs'
import { build } from 'esbuild'

const { version } = JSON.parse(readFileSync('../package.json', 'utf8'))
await build({
  define: { TALARIA_VERSION: JSON.stringify(version) },
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: '../dist/talaria.js',
  banner: {
    js: `#!/usr/bin/env node
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)`,
  },
})

rmSync('../dist/plugin', { recursive: true, force: true })
cpSync('../plugin/talaria', '../dist/plugin/talaria', {
  recursive: true,
  filter: (path) => !path.endsWith('__pycache__') && !path.endsWith('.pyc'),
})
