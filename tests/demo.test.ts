import { afterEach, describe, expect, it } from 'vitest'
import { MemoryGateway } from '../server/domain/gateway'
import { dispatchPushes } from '../server/domain/push'
import { migrate, openMemory } from '../server/db'
import { isDemoBuild } from '../server/lib'
import { createApp } from '../server/http/app'
import { gatewayFor } from '../server/http/context'
import { seed } from '../scripts/seed'
import { quotes } from '../server/schema'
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

describe('demo build gates', () => {
  it('refuses to seed production unless this is the browser demo or the confirm flag is set', async () => {
    expect(isDemoBuild()).toBe(false)
    const database = await openMemory()
    await migrate(database)
    process.env.NODE_ENV = 'production'
    delete process.env.DEMO_BUILD
    delete process.env.SEED_CONFIRM
    await expect(seed(database.db)).rejects.toThrow(/SEED_CONFIRM/)
    process.env.DEMO_BUILD = '1'
    const seeded = await seed(database.db)
    expect(seeded.created).toBe(true)
    const first = await database.db.select().from(quotes)
    const again = await seed(database.db)
    expect(again.created).toBe(false)
    const second = await database.db.select().from(quotes)
    expect(second.map((row) => row.id).sort()).toEqual(first.map((row) => row.id).sort())
    expect(second.every((row) => row.attribution !== 'House')).toBe(true)
    await database.close()
  })

  it('keeps the phone, the keys, and push inside the demo', async () => {
    const world = await makeWorld()
    process.env.DEMO_BUILD = '1'
    expect(await gatewayFor(world.db, world.tenantId)).toBeInstanceOf(MemoryGateway)
    process.env.VAPID_PUBLIC_KEY = 'not-a-real-key'
    process.env.VAPID_PRIVATE_KEY = 'not-a-real-key'
    await expect(dispatchPushes(world.db, [{ tenantId: world.tenantId, title: 'n', body: 'n', tag: 'n', url: '/' }])).resolves.toBeUndefined()
    const app = createApp(async () => world.db)
    const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'devicedemo1' }
    const login = await app.request('/api/auth/dev', { method: 'POST', headers, body: JSON.stringify({ email: 'ada@example.com' }) })
    expect(login.status).toBe(200)
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
    expect(login.headers.get('x-talos-session')).toBeTruthy()
    expect(cookie).toContain(login.headers.get('x-talos-session') ?? '')
    const authed = { ...headers, cookie }
    expect((await app.request('/api/ui/keys', { method: 'POST', headers: authed, body: JSON.stringify({ label: 'nope' }) })).status).toBe(403)
    expect((await app.request('/api/ui/push', { method: 'POST', headers: authed, body: JSON.stringify({ endpoint: 'https://example.com', keys: { p256dh: 'a', auth: 'b' } }) })).status).toBe(403)
    const blocked = await app.request('/api/ui/settings', { method: 'PUT', headers: authed, body: JSON.stringify({ secrets: { sms_password: 'secret' } }) })
    expect(blocked.status).toBe(403)
    expect((await blocked.json()) as { error: string }).toMatchObject({ error: 'demo_readonly' })
    const saved = await app.request('/api/ui/settings', { method: 'PUT', headers: authed, body: JSON.stringify({ tenant: { productName: 'Talos' } }) })
    expect(saved.status).toBe(200)
    const brand = await app.request('/api/public/brand')
    expect(await brand.json()).toMatchObject({ devLogin: true, demo: true })
    await world.close()
  })
})
