import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: {
    // The logo and icons are imported from /design.
    fs: { allow: ['..'] },
    proxy: { '/api': { target: 'http://127.0.0.1:7720', ws: true } },
  },
})
