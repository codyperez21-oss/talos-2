import { describe, expect, it } from 'vitest'
import { createApp } from '../server/http/app'
import { lockSession, startMagicLink } from '../server/domain/auth'
import { mintApiKey } from '../server/lib'
import { apiKeys } from '../server/schema'
import { id } from '../server/lib'
import { makeWorld } from './helpers'

function cookieOf(response: Response): string {
  return (response.headers.get('set-cookie') ?? '').split(';')[0]
}

describe('http auth and ingest', () => {
  it('requires a session, records a pin, and rejects a wrong pin', async () => {
    const world = await makeWorld()
    const app = createApp(async () => world.db)
    const started = await startMagicLink(world.db, 'ada@example.com')
    expect(started).toBeTruthy()
    const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'devicedemo1' }
    const consume = await app.request('/api/auth/magic/consume', { method: 'POST', headers, body: JSON.stringify({ token: started!.token }) })
    expect(consume.status).toBe(200)
    const again = await app.request('/api/auth/magic/consume', { method: 'POST', headers, body: JSON.stringify({ token: started!.token }) })
    expect(again.status).toBe(400)
    const cookie = cookieOf(consume)
    expect((await app.request('/api/ui/today')).status).toBe(401)
    expect((await app.request('/api/auth/pin/setup', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ pin: '2468' }) })).status).toBe(403)
    expect((await app.request('/api/auth/pin/setup', { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify({ pin: '2468' }) })).status).toBe(200)
    await lockSession(world.db, cookie.split('=')[1])
    expect((await app.request('/api/ui/today', { headers: { cookie } })).status).toBe(423)
    expect((await app.request('/api/auth/pin/unlock', { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify({ pin: '0000' }) })).status).toBe(401)
    expect((await app.request('/api/auth/pin/unlock', { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify({ pin: '2468' }) })).status).toBe(200)
    const today = await app.request('/api/ui/today', { headers: { cookie } })
    expect(today.status).toBe(200)
    expect(((await today.json()) as { displayName: string }).displayName).toBe('Ada Voss')
    await world.close()
  })

  it('keeps an outreach key out of the practice workspace', async () => {
    const world = await makeWorld()
    const app = createApp(async () => world.db)
    const hermes = mintApiKey()
    const apollo = mintApiKey()
    await world.db.insert(apiKeys).values([
      { id: id(), tenantId: world.tenantId, botId: world.hermes.botId, label: 'h2', prefix: hermes.prefix, hash: hermes.hash, scopes: ['coordinator'], businessIds: null },
      { id: id(), tenantId: world.tenantId, botId: world.apollo.botId, label: 'a2', prefix: apollo.prefix, hash: apollo.hash, scopes: ['ingest'], businessIds: [world.outreachId] },
    ])
    const draft = {
      type: 'rvltn_text_draft_ready', draft_id: 'httpdraft1', thread_ref: 'thread-1',
      draft_text: 'See you tomorrow.', client_id: world.clientId, request_id: 'http-req-1',
    }
    const denied = await app.request('/api/v1/ingest', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ingest-key': apollo.token }, body: JSON.stringify(draft) })
    expect(denied.status).toBe(200)
    expect(((await denied.json()) as { rejected: { error: string }[] }).rejected[0].error).toBe('business_required')
    const allowed = await app.request('/api/v1/grok-ingest', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${hermes.token}` }, body: JSON.stringify({ ...draft, request_id: 'http-req-2' }) })
    const body = await allowed.json() as { accepted: number }
    expect(body.accepted).toBe(1)
    expect((await app.request('/api/v1/decisions')).status).toBe(401)
    const anon = await app.request('/api/health')
    expect(anon.status).toBe(200)
    await world.close()
  })

  it('slows repeated magic-link requests', async () => {
    const world = await makeWorld()
    const app = createApp(async () => world.db)
    const headers = { 'content-type': 'application/json', 'x-talos-request': '1' }
    let last: { retryAfter?: number } = {}
    const asJson = (value: unknown) => value as { retryAfter?: number }
    for (let i = 0; i < 9; i += 1) {
      const response = await app.request('/api/auth/magic', { method: 'POST', headers, body: JSON.stringify({ email: 'ada@example.com' }) })
      expect(response.status).toBe(200)
      last = asJson(await response.json())
    }
    expect(last.retryAfter).toBeGreaterThan(0)
    await world.close()
  })
})
