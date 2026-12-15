import { deflateSync, crc32 } from 'node:zlib'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

export function siteBase(raw = '/talos-2/'): string {
  const trimmed = raw.trim() || '/talos-2/'
  const withLead = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return withLead.endsWith('/') ? withLead : `${withLead}/`
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type), data])
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(body) >>> 0, 0)
  return Buffer.concat([length, body, sum])
}

function png(size: number): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  const bg = [7, 6, 13]
  const gold = [240, 215, 168]
  const center = (size - 1) / 2
  const outer = size * 0.32
  const inner = size * 0.2
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1)
    raw[row] = 0
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x - center, y - center)
      const color = distance <= outer && distance >= inner ? gold : bg
      const index = row + 1 + x * 4
      raw[index] = color[0]
      raw[index + 1] = color[1]
      raw[index + 2] = color[2]
      raw[index + 3] = 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

function serviceWorker(base: string): string {
  return `const BASE = ${JSON.stringify(base)}
const SHELL = 'talos-shell-v2'
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll([BASE, BASE + 'favicon.svg']).catch(() => undefined)))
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
      writeFileSync(resolve(outDir, 'icon-192.png'), png(192))
      writeFileSync(resolve(outDir, 'icon-512.png'), png(512))
      const manifest = {
        name: 'Talos',
        short_name: 'Talos',
        id: base,
        start_url: base,
        scope: base,
        display: 'standalone',
        background_color: '#07060d',
        theme_color: '#07060d',
        icons: [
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
