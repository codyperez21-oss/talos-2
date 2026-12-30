import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { decide } from '../server/domain/approvals'
import { ingest } from '../server/domain/ingest'
import { DisconnectedGateway, GATEWAY_NOT_CONNECTED, MemoryGateway } from '../server/domain/gateway'
import { releaseDue } from '../server/domain/sms'
import { createApp } from '../server/http/app'
import { gatewayFor } from '../server/http/context'
import { sha256Hex } from '../server/lib'
import { smsLedger, textDrafts } from '../server/schema'
import { makeWorld, type World } from './helpers'

const TEXT = 'Your session tomorrow still stands. Reply if the time no longer works.'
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

describe('sms gateway readiness', () => {
  let world: World
  afterEach(async () => { await world?.close() })

  it('keeps the in-memory stand-in for tests and the demo build', async () => {
    world = await makeWorld()
    expect(await gatewayFor(world.db, world.tenantId)).toBeInstanceOf(MemoryGateway)
    process.env.NODE_ENV = 'production'
    process.env.DEMO_BUILD = '1'
    expect(await gatewayFor(world.db, world.tenantId)).toBeInstanceOf(MemoryGateway)
  })

  it('fails a production send when the gateway credentials are missing', async () => {
    world = await makeWorld()
    process.env.NODE_ENV = 'production'
    delete process.env.DEMO_BUILD
    const gateway = await gatewayFor(world.db, world.tenantId)
    expect(gateway).toBeInstanceOf(DisconnectedGateway)
    expect(await gateway.health()).toMatchObject({ server: 'fail', detail: GATEWAY_NOT_CONNECTED })

    const filed = await ingest(world.db, world.hermes, {
      request_id: 'gw-missing-1',
      events: [{
        type: 'rvltn_text_draft_ready', draft_id: 'gw-missing-1',
        client_id: world.clientId, thread_ref: 'thread-1', draft_text: TEXT, draft_hash: sha256Hex(TEXT),
      }],
    })
    expect('accepted' in filed && filed.accepted).toBe(1)
    const draft = (await world.db.select().from(textDrafts).where(eq(textDrafts.tenantId, world.tenantId)))[0]
    const now = new Date('2026-01-15T15:00:00Z')
    const recorded = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'approve', seen: sha256Hex(TEXT) }, now)
    expect(recorded.ok).toBe(true)
    await releaseDue(world.db, gateway, now)

    const stored = (await world.db.select().from(textDrafts).where(eq(textDrafts.id, draft.id)))[0]
    expect(stored.sendState).toBe('failed')
    expect(stored.sendError).toBe(GATEWAY_NOT_CONNECTED)
    const ledger = await world.db.select().from(smsLedger)
    expect(ledger).toHaveLength(1)
    expect(ledger[0].status).toBe('failed')
    expect(ledger[0].error).toBe(GATEWAY_NOT_CONNECTED)
  })

  it('shows the same disconnected message on Check health', async () => {
    world = await makeWorld()
    process.env.NODE_ENV = 'production'
    delete process.env.DEMO_BUILD
    const app = createApp(async () => world.db)
    const { startMagicLink } = await import('../server/domain/auth')
    const started = await startMagicLink(world.db, 'ada@example.com')
    const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'gatewaydev1' }
    const consume = await app.request('/api/auth/magic/consume', { method: 'POST', headers, body: JSON.stringify({ token: started!.token }) })
    expect(consume.status).toBe(200)
    const cookie = (consume.headers.get('set-cookie') ?? '').split(';')[0]
    const health = await app.request('/api/ui/gateway', { headers: { cookie } })
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({ detail: GATEWAY_NOT_CONNECTED, server: 'fail' })
  })
})
