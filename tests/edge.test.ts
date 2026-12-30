import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../server/http/app'
import { allowedOrigin, preflight, withCors } from '../server/http/cors'
import { apiPath } from '../server/http/edge-path'
import { devLoginAllowed, isProd, secretsMatch } from '../server/lib'
import { clearRuntimeOverrides, readRuntimeEnv, REQUIRED_RUNTIME_SECRETS } from '../server/runtime-env'
import { makeWorld } from './helpers'

const env = { ...process.env }

function restoreEnv(): void {
  for (const key of Object.keys(process.env)) {
    if (!(key in env)) delete process.env[key]
  }
  for (const [key, value] of Object.entries(env)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

afterEach(() => {
  clearRuntimeOverrides()
  restoreEnv()
})

describe('edge function', () => {
  it('rewrites the Supabase function prefix onto /api', () => {
    expect(apiPath('/functions/v1/api/api/v1/ingest')).toBe('/api/v1/ingest')
    expect(apiPath('/functions/v1/api/api/v1/grok-ingest')).toBe('/api/v1/grok-ingest')
    expect(apiPath('/functions/v1/api/api/v1/grok-ack')).toBe('/api/v1/grok-ack')
    expect(apiPath('/functions/v1/api/api/v1/grok-decisions')).toBe('/api/v1/grok-decisions')
    expect(apiPath('/functions/v1/api/health')).toBe('/api/health')
    expect(apiPath('/functions/v1/api/api/health')).toBe('/api/health')
    expect(apiPath('/functions/v1/api/public/brand')).toBe('/api/public/brand')
    expect(apiPath('/functions/v1/api/api/public/brand')).toBe('/api/public/brand')
    expect(apiPath('/functions/v1/api/api/internal/tick')).toBe('/api/internal/tick')
    expect(apiPath('/functions/v1/api/api/v1/sms/webhook')).toBe('/api/v1/sms/webhook')
    expect(apiPath('/api/health')).toBe('/api/health')
    expect(apiPath('/api/api/health')).toBe('/api/health')
    expect(apiPath('/api/public/brand')).toBe('/api/public/brand')
    expect(apiPath('/api/api/public/brand')).toBe('/api/public/brand')
    expect(apiPath('/api/internal/tick')).toBe('/api/internal/tick')
    expect(apiPath('/api/api/internal/tick')).toBe('/api/internal/tick')
    expect(apiPath('/api/v1/sms/webhook')).toBe('/api/v1/sms/webhook')
    expect(apiPath('/api/api/v1/sms/webhook')).toBe('/api/v1/sms/webhook')
    expect(apiPath('/')).toBe('/api/health')
    expect(apiPath('/functions/v1/api')).toBe('/api/health')
  })

  it('serves health and brand for both incoming function prefixes', async () => {
    delete process.env.DATABASE_URL
    const { handleRequest } = await import('../supabase/functions/api/index.ts')
    const host = 'https://ovgjektalommyjtvazty.supabase.co'
    for (const path of ['/api/health', '/api/api/health', '/functions/v1/api/health', '/functions/v1/api/api/health']) {
      const response = await handleRequest(new Request(`${host}${path}`))
      expect(response.status, path).toBe(200)
      expect(await response.json()).toMatchObject({ ok: true, service: 'talos' })
    }
    for (const path of ['/api/public/brand', '/api/api/public/brand', '/functions/v1/api/public/brand', '/functions/v1/api/api/public/brand']) {
      const response = await handleRequest(new Request(`${host}${path}`))
      expect(response.status, path).not.toBe(404)
    }
  })

  it('allows the Pages origin and localhost, and answers a preflight', () => {
    expect(allowedOrigin('https://codyperez21-oss.github.io')).toBe('https://codyperez21-oss.github.io')
    expect(allowedOrigin('http://localhost:5173')).toBe('http://localhost:5173')
    expect(allowedOrigin('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787')
    expect(allowedOrigin('https://evil.example')).toBeNull()
    const origin = 'https://codyperez21-oss.github.io'
    const response = preflight(new Request('https://example.test/api/health', { method: 'OPTIONS', headers: { origin } }))
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe(origin)
    expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    expect(response.headers.get('access-control-allow-headers')).toContain('x-talos-request')
    expect(response.headers.get('vary')).toBe('Origin')
    const denied = preflight(new Request('https://example.test/api/health', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }))
    expect(denied.headers.get('access-control-allow-origin')).toBeNull()
    const wrapped = withCors(
      new Request('https://example.test/api/health', { headers: { origin } }),
      new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } }),
    )
    expect(wrapped.headers.get('access-control-allow-origin')).toBe(origin)
  })

  it('runs the tick only with the shared secret', async () => {
    const world = await makeWorld()
    const app = createApp(async () => world.db)
    expect((await app.request('/api/internal/tick', { method: 'POST', headers: { 'x-talos-tick': 'nope' } })).status).toBe(401)
    process.env.TICK_SECRET = 'tick-secret'
    expect((await app.request('/api/internal/tick', { method: 'POST' })).status).toBe(401)
    expect((await app.request('/api/internal/tick', { method: 'POST', headers: { 'x-talos-tick': 'other' } })).status).toBe(401)
    const ok = await app.request('/api/internal/tick', { method: 'POST', headers: { 'x-talos-tick': 'tick-secret' } })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ ok: true, tenants: 1 })
    await world.close()
  })

  it('compares the tick secret without the Node Buffer global', () => {
    const saved = globalThis.Buffer
    // Hosted Edge runtime does not expose Buffer. The tick check must not need it.
    // @ts-expect-error intentional removal for the Deno-shaped runtime
    delete globalThis.Buffer
    try {
      expect(typeof Buffer).toBe('undefined')
      expect(secretsMatch('tick-secret', 'tick-secret')).toBe(true)
      expect(secretsMatch('other', 'tick-secret')).toBe(false)
    } finally {
      globalThis.Buffer = saved
    }
  })

  it('returns a bearer session when the page and the API are on different sites', async () => {
    const world = await makeWorld()
    process.env.CROSS_SITE_COOKIES = '1'
    process.env.DEV_LOGIN = '1'
    const app = createApp(async () => world.db)
    const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'devicedemo1' }
    const login = await app.request('/api/auth/dev', { method: 'POST', headers, body: JSON.stringify({ email: 'ada@example.com' }) })
    expect(login.status).toBe(200)
    const body = await login.json() as { token?: string }
    expect(body.token).toBeTruthy()
    expect(login.headers.get('set-cookie')).toContain('SameSite=None')
    const session = await app.request('/api/session', { headers: { authorization: `Bearer ${body.token}` } })
    expect(await session.json()).toMatchObject({ authenticated: true, user: { email: 'ada@example.com' } })
    const anon = await app.request('/api/session')
    expect(await anon.json()).toMatchObject({ authenticated: false })
    await world.close()
  })

  it('answers health with 200 and lists missing runtime config', async () => {
    clearRuntimeOverrides()
    for (const key of REQUIRED_RUNTIME_SECRETS) delete process.env[key]
    const app = createApp(async () => {
      throw new Error('no database')
    })
    const response = await app.request('/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ok: true,
      service: 'talos',
      ready: false,
      missing: [...REQUIRED_RUNTIME_SECRETS],
    })
  })

  it('boots when process.env rejects writes', async () => {
    for (const key of REQUIRED_RUNTIME_SECRETS) delete process.env[key]
    delete process.env.API_PUBLIC_URL
    process.env.NODE_ENV = 'test'
    process.env.DEV_LOGIN = '1'
    process.env.SUPABASE_URL = 'https://ovgjektalommyjtvazty.supabase.co'
    const { configureEdgeRuntime, handleRequest } = await import('../supabase/functions/api/index.ts')
    const real = process.env
    const writes: string[] = []
    const proxy = new Proxy(real, {
      get(target, key) {
        return target[key as string]
      },
      set(_target, key) {
        writes.push(String(key))
        const error = new Error('The operation is not supported')
        error.name = 'NotSupported'
        throw error
      },
    })
    Object.defineProperty(process, 'env', { configurable: true, value: proxy })
    try {
      configureEdgeRuntime()
      expect(isProd()).toBe(true)
      expect(devLoginAllowed()).toBe(false)
      expect(readRuntimeEnv('API_PUBLIC_URL')).toBe('https://ovgjektalommyjtvazty.supabase.co/functions/v1/api')
      const response = await handleRequest(new Request('https://ovgjektalommyjtvazty.supabase.co/functions/v1/api/api/health'))
      expect(response.status).toBe(200)
      const body = await response.json() as { ok: boolean; service: string; ready: boolean; missing: string[] }
      expect(body.ok).toBe(true)
      expect(body.service).toBe('talos')
      expect(body.ready).toBe(false)
      expect(body.missing).toEqual([...REQUIRED_RUNTIME_SECRETS])
      expect(writes).toEqual([])
    } finally {
      Object.defineProperty(process, 'env', { configurable: true, value: real })
      clearRuntimeOverrides()
    }
  })
})
