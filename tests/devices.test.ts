import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createApp } from '../server/http/app'
import { consumeMagicLink, SESSION_TTL_MS, sessionFromToken, startMagicLink } from '../server/domain/auth'
import { sha256Hex } from '../server/lib'
import { authSessions } from '../server/schema'
import { makeWorld } from './helpers'

function cookieOf(response: Response): string {
  return (response.headers.get('set-cookie') ?? '').split(';')[0]
}

describe('remembered devices', () => {
  it('keeps a magic-link session signed in after the old 30-minute unlock window', async () => {
    const world = await makeWorld()
    const started = await startMagicLink(world.db, 'ada@example.com')
    const consumed = await consumeMagicLink(world.db, started!.token, 'devicedemo1')
    expect(consumed).toBeTruthy()
    const later = new Date(Date.now() + 31 * 60 * 1000)
    const found = await sessionFromToken(world.db, consumed!.session, later)
    expect(found?.locked).toBe(false)
    expect(found?.user.email).toBe('ada@example.com')
    await world.close()
  })

  it('stores only a hash of the device token and accepts it as a bearer', async () => {
    const world = await makeWorld()
    const app = createApp(async () => world.db)
    const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'devicedemo1', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' }
    const started = await startMagicLink(world.db, 'ada@example.com')
    const consume = await app.request('/api/auth/magic/consume', { method: 'POST', headers, body: JSON.stringify({ token: started!.token }) })
    expect(consume.status).toBe(200)
    const body = await consume.json() as { token?: string }
    expect(body.token).toBeTruthy()
    const rows = await world.db.select().from(authSessions)
    expect(rows).toHaveLength(1)
    expect(rows[0].tokenHash).toBe(sha256Hex(body.token!))
    expect(rows[0].tokenHash).not.toBe(body.token)
    expect(rows[0].label).toBe('iPhone · Safari')
    expect(consume.headers.get('set-cookie')).toContain(`Max-Age=${180 * 24 * 60 * 60}`)
    const session = await app.request('/api/session', { headers: { authorization: `Bearer ${body.token}` } })
    expect(await session.json()).toMatchObject({ authenticated: true, locked: false, user: { email: 'ada@example.com' } })
    const cookieOnly = await app.request('/api/ui/today', { headers: { cookie: cookieOf(consume) } })
    expect(cookieOnly.status).toBe(200)
    await world.close()
  })

  it('slides the remembered session forward on use and expires after 180 idle days', async () => {
    const world = await makeWorld()
    const started = await startMagicLink(world.db, 'ada@example.com')
    const consumed = await consumeMagicLink(world.db, started!.token, 'devicedemo1')
    const first = (await world.db.select().from(authSessions).where(eq(authSessions.tokenHash, sha256Hex(consumed!.session))))[0]
    const used = new Date(first.createdAt.getTime() + 2 * 60 * 60 * 1000)
    const slid = await sessionFromToken(world.db, consumed!.session, used)
    expect(slid).toBeTruthy()
    const after = (await world.db.select().from(authSessions).where(eq(authSessions.id, first.id)))[0]
    expect(after.expiresAt.getTime()).toBe(used.getTime() + SESSION_TTL_MS)
    const expired = new Date(after.expiresAt.getTime() + 1000)
    expect(await sessionFromToken(world.db, consumed!.session, expired)).toBeNull()
    await world.close()
  })

  it('lists remembered devices, revokes one, and can sign out everywhere', async () => {
    const world = await makeWorld()
    const app = createApp(async () => world.db)
    const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'devicedemo1' }
    const firstLink = await startMagicLink(world.db, 'ada@example.com')
    const first = await app.request('/api/auth/magic/consume', { method: 'POST', headers, body: JSON.stringify({ token: firstLink!.token }) })
    const firstToken = ((await first.json()) as { token: string }).token
    const secondLink = await startMagicLink(world.db, 'ada@example.com')
    const second = await app.request('/api/auth/magic/consume', {
      method: 'POST',
      headers: { ...headers, 'x-talos-device': 'devicedemo2', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
      body: JSON.stringify({ token: secondLink!.token }),
    })
    const secondToken = ((await second.json()) as { token: string }).token
    const listed = await app.request('/api/ui/devices', { headers: { authorization: `Bearer ${firstToken}` } })
    expect(listed.status).toBe(200)
    const devices = ((await listed.json()) as { devices: { id: string; current: boolean; label: string }[] }).devices
    expect(devices).toHaveLength(2)
    expect(devices.some((row) => row.current)).toBe(true)
    const other = devices.find((row) => !row.current)!
    const revoked = await app.request(`/api/ui/devices/${other.id}/revoke`, { method: 'POST', headers: { ...headers, authorization: `Bearer ${firstToken}` } })
    expect(revoked.status).toBe(200)
    expect(await revoked.json()).toMatchObject({ ok: true, current: false })
    expect((await app.request('/api/session', { headers: { authorization: `Bearer ${secondToken}` } })).status).toBe(200)
    expect(await (await app.request('/api/session', { headers: { authorization: `Bearer ${secondToken}` } })).json()).toMatchObject({ authenticated: false })
    expect(await (await app.request('/api/session', { headers: { authorization: `Bearer ${firstToken}` } })).json()).toMatchObject({ authenticated: true })
    const everywhere = await app.request('/api/auth/logout-all', { method: 'POST', headers: { ...headers, authorization: `Bearer ${firstToken}` } })
    expect(everywhere.status).toBe(200)
    expect(await (await app.request('/api/session', { headers: { authorization: `Bearer ${firstToken}` } })).json()).toMatchObject({ authenticated: false })
    await world.close()
  })

  it('replaces the previous remembered session when the same device signs in again', async () => {
    const world = await makeWorld()
    const app = createApp(async () => world.db)
    const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'devicedemo1' }
    const firstLink = await startMagicLink(world.db, 'ada@example.com')
    const first = await app.request('/api/auth/magic/consume', { method: 'POST', headers, body: JSON.stringify({ token: firstLink!.token }) })
    const firstToken = ((await first.json()) as { token: string }).token
    const secondLink = await startMagicLink(world.db, 'ada@example.com')
    const second = await app.request('/api/auth/magic/consume', { method: 'POST', headers, body: JSON.stringify({ token: secondLink!.token }) })
    const secondToken = ((await second.json()) as { token: string }).token
    expect(await (await app.request('/api/session', { headers: { authorization: `Bearer ${firstToken}` } })).json()).toMatchObject({ authenticated: false })
    const listed = await app.request('/api/ui/devices', { headers: { authorization: `Bearer ${secondToken}` } })
    expect(((await listed.json()) as { devices: unknown[] }).devices).toHaveLength(1)
    await world.close()
  })

  it('does not treat a bot key as a remembered session', async () => {
    const world = await makeWorld()
    const app = createApp(async () => world.db)
    const session = await app.request('/api/session', { headers: { authorization: 'Bearer talos_not_a_session' } })
    expect(await session.json()).toMatchObject({ authenticated: false })
    await world.close()
  })
})
