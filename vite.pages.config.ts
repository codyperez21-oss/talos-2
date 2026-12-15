import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { siteBase, staticSite } from './demo/static-site'

export default defineConfig({
  base: siteBase(process.env.PAGES_BASE),
  plugins: [react(), staticSite()],
  define: {
    'import.meta.env.VITE_API_URL': JSON.stringify(process.env.VITE_API_URL ?? ''),
  },
  build: {
    outDir: 'dist-pages',
    emptyOutDir: true,
    sourcemap: false,
  },
})
