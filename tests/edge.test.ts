import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../server/http/app'
import { allowedOrigin, preflight, withCors } from '../server/http/cors'
import { apiPath } from '../server/http/edge-path'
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
  restoreEnv()
})

describe('edge function', () => {
  it('rewrites the Supabase function prefix onto /api', () => {
    expect(apiPath('/functions/v1/api/api/v1/ingest')).toBe('/api/v1/ingest')
    expect(apiPath('/functions/v1/api/api/v1/grok-ingest')).toBe('/api/v1/grok-ingest')
    expect(apiPath('/functions/v1/api/health')).toBe('/api/health')
    expect(apiPath('/api/health')).toBe('/api/health')
    expect(apiPath('/')).toBe('/api/health')
    expect(apiPath('/functions/v1/api')).toBe('/api/health')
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
})
