import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { demoEntry, siteBase, staticSite } from './demo/static-site'

const shim = (file: string) => resolve('demo/shims', file)

export default defineConfig({
  base: siteBase(process.env.DEMO_BASE),
  plugins: [demoEntry(), react(), staticSite()],
  define: {
    'process.env.DEMO_BUILD': JSON.stringify('1'),
    'import.meta.env.VITE_API_URL': JSON.stringify(''),
    'import.meta.env.VITE_DEMO': JSON.stringify('1'),
    global: 'globalThis',
  },
  resolve: {
    alias: [
      { find: /^node:crypto$/, replacement: shim('crypto.ts') },
      { find: /^node:fs\/promises$/, replacement: shim('fs.ts') },
      { find: /^node:fs$/, replacement: shim('fs.ts') },
      { find: /^node:path$/, replacement: shim('path.ts') },
      { find: /^node:url$/, replacement: shim('url.ts') },
      { find: /^node:buffer$/, replacement: 'buffer' },
      { find: /^node:stream$/, replacement: 'stream-browserify' },
      { find: /^stream$/, replacement: 'stream-browserify' },
      { find: /^node:events$/, replacement: 'events' },
      { find: /^events$/, replacement: 'events' },
      { find: /^node:util$/, replacement: 'util' },
      { find: /^util$/, replacement: 'util' },
      { find: /^node:assert$/, replacement: shim('assert.ts') },
      { find: /^assert$/, replacement: shim('assert.ts') },
      { find: /^node:/, replacement: shim('empty.ts') },
      { find: /^web-push$/, replacement: shim('web-push.ts') },
      { find: /^ws$/, replacement: shim('ws.ts') },
      { find: '@neondatabase/serverless', replacement: shim('neon.ts') },
      { find: 'drizzle-orm/neon-serverless', replacement: shim('neon-serverless.ts') },
      { find: /^process$/, replacement: 'process/browser' },
    ],
  },
  optimizeDeps: {
    exclude: ['@electric-sql/pglite'],
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'dist-demo',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    chunkSizeWarningLimit: 8000,
  },
  assetsInclude: ['**/*.wasm'],
})
