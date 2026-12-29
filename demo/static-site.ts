import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

export function siteBase(raw = '/talos-2/'): string {
  const trimmed = raw.trim() || '/talos-2/'
  const withLead = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return withLead.endsWith('/') ? withLead : `${withLead}/`
}

function serviceWorker(base: string): string {
  return `const BASE = ${JSON.stringify(base)}
const SHELL = 'talos-shell-v3'
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll([BASE, BASE + 'favicon.svg', BASE + 'favicon-32.png', BASE + 'apple-touch-icon.png', BASE + 'icon-192.png', BASE + 'icon-512.png', BASE + 'logo-mark.svg']).catch(() => undefined)))
  self.skipWaiting()
})
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api') || url.pathname.startsWith(BASE + 'api')) return
  event.respondWith(fetch(event.request).then((response) => {
    const copy = response.clone()
    caches.open(SHELL).then((cache) => cache.put(event.request, copy)).catch(() => undefined)
    return response
  }).catch(() => caches.match(event.request).then((cached) => cached || caches.match(BASE))))
})
self.addEventListener('push', (event) => {
  const payload = event.data ? event.data.json() : {}
  event.waitUntil(self.registration.showNotification(payload.title || 'Talos', {
    body: payload.body || 'Something is waiting.',
    tag: payload.tag,
    data: { url: payload.url || BASE + 'approvals' },
  }))
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url || BASE
  event.waitUntil(self.clients.openWindow(url))
})
`
}

export function staticSite(): Plugin {
  let base = '/talos-2/'
  let outDir = 'dist'
  return {
    name: 'talos-static-site',
    apply: 'build',
    configResolved(config) {
      base = config.base || '/'
      outDir = config.build.outDir
    },
    closeBundle() {
      const indexPath = resolve(outDir, 'index.html')
      const index = readFileSync(indexPath, 'utf8')
      writeFileSync(resolve(outDir, '404.html'), index)
      writeFileSync(resolve(outDir, 'sw.js'), serviceWorker(base))
      const manifest = {
        name: 'Talos',
        short_name: 'Talos',
        id: base,
        start_url: base,
        scope: base,
        display: 'standalone',
        background_color: '#0E1B38',
        theme_color: '#03060a',
        icons: [
          { src: `${base}favicon.svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: `${base}favicon-32.png`, sizes: '32x32', type: 'image/png', purpose: 'any' },
          { src: `${base}apple-touch-icon.png`, sizes: '180x180', type: 'image/png', purpose: 'any' },
          { src: `${base}icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: `${base}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: `${base}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      }
      writeFileSync(resolve(outDir, 'manifest.webmanifest'), `${JSON.stringify(manifest, null, 2)}\n`)
    },
  }
}

export function demoEntry(): Plugin {
  return {
    name: 'talos-demo-entry',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replace('/src/main.tsx', '/demo/main.tsx')
      },
    },
  }
}
