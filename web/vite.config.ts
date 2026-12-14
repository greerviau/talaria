import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { buildSync } from 'esbuild'
import { defineConfig, type Plugin } from 'vite'

// Generate the precache list from the finished Vite build so a new worker
// installs only when it can serve the complete new shell offline.
function serviceWorker(): Plugin {
  return {
    name: 'talaria-worker',
    apply: 'build',
    writeBundle(options) {
      if (!options.dir) throw new Error('Missing web output directory')
      const dir = options.dir
      const assets = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((file) => file.isFile() && file.name !== 'sw.js')
        .map((file) => join(file.parentPath, file.name).slice(dir.length))
        .sort()
      const digest = createHash('sha256')
      for (const path of assets) digest.update(readFileSync(join(dir, path)))
      buildSync({
        entryPoints: [join(import.meta.dirname, 'sw.js')],
        bundle: true,
        format: 'iife',
        target: 'es2022',
        define: {
          BUILD_ID: JSON.stringify(digest.digest('hex')),
          SHELL_URLS: JSON.stringify(assets),
        },
        outfile: join(dir, 'sw.js'),
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  // Preserve light-dark() so the selected theme can override the system preference.
  build: { outDir: '../dist/web', emptyOutDir: true, cssTarget: 'esnext' },
  server: {
    fs: { allow: ['..'] },
    proxy: { '/api': { target: 'http://127.0.0.1:7720', ws: true } },
  },
})
