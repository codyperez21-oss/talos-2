import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { decide, undoApproval } from '../server/domain/approvals'
import { ingest } from '../server/domain/ingest'
import { MemoryGateway } from '../server/domain/gateway'
import { applySmsWebhook, releaseDue } from '../server/domain/sms'
import { hmacHex, sha256Hex } from '../server/lib'
import { decisions, smsLedger, tenants, textDrafts } from '../server/schema'
import { makeWorld, type World } from './helpers'

const TEXT = 'Your session tomorrow still stands. Reply if the time no longer works.'

async function fileDraft(world: World, text = TEXT, extra: Record<string, unknown> = {}) {
  const response = await ingest(world.db, world.hermes, {
    request_id: `req-${Math.random().toString(16).slice(2)}`,
    events: [{
      type: 'rvltn_text_draft_ready', draft_id: extra.draft_id ?? `draft-${Math.random().toString(16).slice(2)}`,
      client_id: world.clientId, thread_ref: 'thread-1', draft_text: text, draft_hash: sha256Hex(text), ...extra,
    }],
  })
  if ('error' in response) throw new Error(response.error)
  const draft = (await world.db.select().from(textDrafts).where(eq(textDrafts.tenantId, world.tenantId)))[0]
  return { response, draft }
}

describe('approval then send', () => {
  let world: World
  afterEach(async () => { await world?.close() })

  it('writes a ledger row and sends only the approved text', async () => {
    world = await makeWorld()
    const { draft } = await fileDraft(world)
    const now = new Date('2026-01-15T15:00:00Z')
    const recorded = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'approve', seen: sha256Hex(TEXT) }, now)
    expect(recorded.ok).toBe(true)
    if (!recorded.ok) return
    expect(recorded.recorded).toBe(true)
    const gateway = new MemoryGateway()
    await releaseDue(world.db, gateway, now)
    expect(gateway.calls).toHaveLength(1)
    expect(gateway.calls[0].text).toBe(TEXT)
    const ledger = await world.db.select().from(smsLedger)
    expect(ledger).toHaveLength(1)
    expect(ledger[0].status).toBe('sent')
    expect(ledger[0].bodyHash).toBe(sha256Hex(TEXT))
    expect(ledger[0].bodyText).toBe(TEXT)
    await releaseDue(world.db, gateway, now)
    expect(gateway.calls).toHaveLength(1)
  })

  it('sends the edited wording, not the original', async () => {
    world = await makeWorld()
    const { draft } = await fileDraft(world)
    const edited = 'Tomorrow still works. I will see you then.'
    const now = new Date('2026-01-15T15:00:00Z')
    const recorded = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'edit', text: edited, seen: sha256Hex(TEXT) }, now)
    expect(recorded.ok).toBe(true)
    const gateway = new MemoryGateway()
    await releaseDue(world.db, gateway, now)
    expect(gateway.calls[0].text).toBe(edited)
    expect(gateway.calls[0].text).not.toBe(TEXT)
  })

  it('does not call the gateway when the stored text no longer matches the hash', async () => {
    world = await makeWorld()
    const { draft } = await fileDraft(world)
    const now = new Date('2026-01-15T15:00:00Z')
    await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'approve', seen: sha256Hex(TEXT) }, now)
    await world.db.update(textDrafts).set({ finalText: 'tampered' }).where(eq(textDrafts.id, draft.id))
    const gateway = new MemoryGateway()
    await releaseDue(world.db, gateway, now)
    expect(gateway.calls).toHaveLength(0)
    const ledger = await world.db.select().from(smsLedger)
    expect(ledger[0].status).toBe('failed')
    expect(ledger[0].error).toBe('not_sent:hash_mismatch')
  })

  it('holds a text for quiet hours without a gateway call', async () => {
    world = await makeWorld()
    const { draft } = await fileDraft(world)
    const now = new Date('2026-01-15T12:30:00Z')
    await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'approve', seen: sha256Hex(TEXT) }, now)
    const gateway = new MemoryGateway()
    await releaseDue(world.db, gateway, now)
    expect(gateway.calls).toHaveLength(0)
    const stored = (await world.db.select().from(textDrafts).where(eq(textDrafts.id, draft.id)))[0]
    expect(stored.sendState).toBe('queued')
    expect(stored.sendAfter?.toISOString()).toBe('2026-01-15T13:00:00.000Z')
    const ledger = await world.db.select().from(smsLedger)
    expect(ledger).toHaveLength(0)
  })

  it('undoes a recorded approval before the release window', async () => {
    world = await makeWorld()
    await world.db.update(tenants).set({ undoMs: 60_000 }).where(eq(tenants.id, world.tenantId))
    const { draft } = await fileDraft(world)
    const now = new Date('2026-01-15T15:00:00Z')
    const recorded = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'approve', seen: sha256Hex(TEXT) }, now)
    expect(recorded.ok && recorded.recorded).toBe(true)
    const undone = await undoApproval(world.db, world.tenantId, world.userId, 'text', draft.id, new Date(now.getTime() + 1000))
    expect(undone.ok).toBe(true)
    const gateway = new MemoryGateway()
    await releaseDue(world.db, gateway, new Date(now.getTime() + 2000))
    expect(gateway.calls).toHaveLength(0)
  })

  it('does not send a group text from this server', async () => {
    world = await makeWorld()
    const response = await ingest(world.db, world.hermes, {
      request_id: 'group-1',
      events: [{
        type: 'rvltn_text_draft_ready', draft_id: 'group-1', recipient_mode: 'group',
        client_ids: [world.clientId, world.clientTwoId], thread_ref: 'room', draft_text: TEXT, draft_hash: sha256Hex(TEXT),
      }],
    })
    expect('accepted' in response && response.accepted).toBe(1)
    const draft = (await world.db.select().from(textDrafts))[0]
    const recorded = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'approve', seen: sha256Hex(TEXT) })
    expect(recorded.ok).toBe(true)
    const gateway = new MemoryGateway()
    await releaseDue(world.db, gateway, new Date('2026-01-15T15:00:00Z'))
    expect(gateway.calls).toHaveLength(0)
    const feed = await world.db.select().from(decisions)
    expect(feed.some((row) => row.kind === 'approve_rvltn_text')).toBe(true)
    expect(JSON.stringify(feed[0].payload)).not.toMatch(/phone/i)
  })

  it('requires a second confirm after an unknown gateway result', async () => {
    world = await makeWorld()
    const { draft } = await fileDraft(world)
    const now = new Date('2026-01-15T15:00:00Z')
    await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'approve', seen: sha256Hex(TEXT) }, now)
    const gateway = new MemoryGateway()
    gateway.mode = 'timeout'
    await releaseDue(world.db, gateway, now)
    expect((await world.db.select().from(smsLedger))[0].error).toBe('unknown_outcome')
    const denied = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'delivery', id: draft.id, action: 'retry' })
    expect(denied.ok).toBe(false)
    gateway.mode = 'ok'
    const allowed = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'delivery', id: draft.id, action: 'retry', confirm: true }, now)
    expect(allowed.ok).toBe(true)
    await releaseDue(world.db, gateway, new Date(now.getTime() + 5 * 60 * 1000))
    expect(gateway.calls).toHaveLength(2)
    expect((await world.db.select().from(smsLedger)).some((row) => row.status === 'sent')).toBe(true)
  })

  it('moves a handed-off text to delivered from a signed webhook', async () => {
    world = await makeWorld()
    const { draft } = await fileDraft(world)
    const now = new Date('2026-01-15T15:00:00Z')
    await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'approve', seen: sha256Hex(TEXT) }, now)
    const gateway = new MemoryGateway()
    await releaseDue(world.db, gateway, now)
    const ledger = (await world.db.select().from(smsLedger))[0]
    const body = JSON.stringify({ event: 'sms:delivered', payload: { messageId: ledger.gatewayMessageId } })
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = hmacHex('signing-key', body + timestamp)
    const applied = await applySmsWebhook(world.db, world.tenantId, body, signature, timestamp, 'signing-key', new Date())
    expect(applied.ok).toBe(true)
    expect((await world.db.select().from(textDrafts).where(eq(textDrafts.id, draft.id)))[0].sendState).toBe('delivered')
    const forged = await applySmsWebhook(world.db, world.tenantId, body, 'aa', timestamp, 'signing-key', new Date())
    expect(forged.ok).toBe(false)
  })
})
