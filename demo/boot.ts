import './polyfill'
import type { Database } from '../server/db'
import { migrate, openIndexed } from '../server/db'
import { SESSION_COOKIE } from '../server/http/context'
import { seed } from '../scripts/seed'

const JAR = 'talos-demo-cookies'
const DATA_DIR = 'idb://talos-demo'

type Indexed = Database & { sync: () => Promise<void> }

let database: Indexed | null = null
let installed = false
let markReady: () => void = () => undefined
let failReady: (error: unknown) => void = () => undefined
let ready = new Promise<void>((resolve, reject) => {
  markReady = resolve
  failReady = reject
})

function readJar(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(JAR) || '{}') as Record<string, string>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function applySetCookie(header: string): void {
  const jar = readJar()
  const parts = header.split(';').map((part) => part.trim())
  const pair = parts[0] ?? ''
  const eq = pair.indexOf('=')
  if (eq <= 0) return
  const name = pair.slice(0, eq).trim()
  const value = pair.slice(eq + 1).trim()
  const expired = parts.slice(1).some((part) => /^max-age=0$/i.test(part))
  if (!value || expired) delete jar[name]
  else jar[name] = value
  localStorage.setItem(JAR, JSON.stringify(jar))
}

function apiPath(url: URL): string | null {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '')
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return `${url.pathname}${url.search}`
  if (base && (url.pathname === `${base}/api` || url.pathname.startsWith(`${base}/api/`))) {
    return `${url.pathname.slice(base.length)}${url.search}`
  }
  return null
}

export function installFetch(): void {
  if (installed) return
  installed = true
  const native = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = input instanceof Request ? input.url : String(input)
    const url = new URL(raw, location.href)
    const localPath = url.origin === location.origin ? apiPath(url) : null
    if (localPath) {
      try {
        await ready
      } catch {
        return new Response(JSON.stringify({ ok: false, error: 'boot_failed' }), { status: 503, headers: { 'content-type': 'application/json' } })
      }
      const { createApp } = await import('../server/http/app')
      if (!database) return new Response(JSON.stringify({ ok: false, error: 'booting' }), { status: 503, headers: { 'content-type': 'application/json' } })
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      const headers = new Headers(input instanceof Request ? input.headers : undefined)
      if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value))
      const session = readJar()[SESSION_COOKIE]
      // Page script cannot set Cookie. The session token is not a bot key, so the
      // server accepts it as a bearer the same way a cross-site tab does.
      if (session && !headers.has('authorization')) headers.set('authorization', `Bearer ${session}`)
      let body: ArrayBuffer | undefined
      if (method !== 'GET' && method !== 'HEAD') {
        if (init?.body != null) body = await new Response(init.body).arrayBuffer()
        else if (input instanceof Request) body = await input.arrayBuffer()
      }
      const app = createApp(async () => database!.db)
      const response = await app.fetch(new Request(`http://talos.local${localPath}`, { method, headers, body }))
      const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
      if (setCookies.length) setCookies.forEach(applySetCookie)
      else {
        const single = response.headers.get('set-cookie')
        if (single) applySetCookie(single)
      }
      const mirrored = response.headers.get('x-talos-session')
      if (mirrored !== null) applySetCookie(mirrored ? `${SESSION_COOKIE}=${mirrored}; Path=/` : `${SESSION_COOKIE}=; Max-Age=0`)
      return response
    }
    if (url.protocol === 'blob:' || url.protocol === 'data:' || url.origin === location.origin) return native(input, init)
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return new Response(JSON.stringify({ ok: false, error: 'demo_offline' }), { status: 403, headers: { 'content-type': 'application/json' } })
    }
    return native(input, init)
  }
}

function deleteIdb(name: string): Promise<void> {
  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
}

async function openHouse(): Promise<void> {
  database = await openIndexed(DATA_DIR)
  await migrate(database)
  await seed(database.db)
}

export async function boot(): Promise<void> {
  installFetch()
  try {
    try {
      await openHouse()
    } catch {
      if (database) {
        await database.exec('drop schema if exists public cascade').catch(() => undefined)
        await database.exec('create schema public').catch(() => undefined)
        await database.sync().catch(() => undefined)
        await database.close().catch(() => undefined)
        database = null
      }
      await openHouse()
    }
    markReady()
  } catch (error) {
    failReady(error)
    window.dispatchEvent(new CustomEvent('talos-boot-error'))
    throw error
  }
  window.__talosReset = reset
}

async function reset(): Promise<void> {
  localStorage.removeItem(JAR)
  localStorage.removeItem('talos-session')
  if (database) {
    await database.exec('drop schema if exists public cascade')
    await database.exec('create schema public')
    await database.sync()
    await database.close()
    database = null
  }
  await deleteIdb('/pglite/talos-demo')
  await deleteIdb('talos-demo')
  location.assign(import.meta.env.BASE_URL || '/')
}
