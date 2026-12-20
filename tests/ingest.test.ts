import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { decide } from '../server/domain/approvals'
import { ingest } from '../server/domain/ingest'
import { loadQueue } from '../server/domain/queue'
import { sha256Hex } from '../server/lib'
import { leads, outreachDrafts, textDrafts } from '../server/schema'
import { makeWorld, type World } from './helpers'

describe('ingest', () => {
  let world: World
  afterEach(async () => { await world?.close() })

  it('rejects a phone number in a client draft and keeps the row out', async () => {
    world = await makeWorld()
    const text = 'Call 555-555-0100 when you arrive.'
    const response = await ingest(world.db, world.hermes, {
      request_id: 'pii-1',
      events: [{ type: 'rvltn_text_draft_ready', draft_id: 'pii-1', client_id: world.clientId, thread_ref: 't', draft_text: text, draft_hash: sha256Hex(text) }],
    })
    expect('rejected' in response && response.rejected[0].error).toBe('pii')
    expect(await world.db.select().from(textDrafts)).toHaveLength(0)
  })

  it('computes a missing hash and reports it as an alert', async () => {
    world = await makeWorld()
    const text = 'See you tomorrow.'
    const response = await ingest(world.db, world.hermes, {
      request_id: 'hash-1',
      events: [{ type: 'rvltn_text_draft_ready', draft_id: 'hash-1', client_id: world.clientId, thread_ref: 't', draft_text: text }],
    })
    expect('alerts' in response && response.alerts.some((alert) => alert.message === 'hash_computed')).toBe(true)
    expect((await world.db.select().from(textDrafts))[0].draftHash).toBe(sha256Hex(text))
  })

  it('rolls a dry run back', async () => {
    world = await makeWorld()
    const text = 'See you tomorrow.'
    const response = await ingest(world.db, world.hermes, {
      request_id: 'dry-1', dry_run: true,
      events: [{ type: 'rvltn_text_draft_ready', draft_id: 'dry-1', client_id: world.clientId, thread_ref: 't', draft_text: text }],
    })
    expect('accepted' in response && response.accepted).toBe(1)
    expect(await world.db.select().from(textDrafts)).toHaveLength(0)
  })

  it('treats the same request id as one write', async () => {
    world = await makeWorld()
    const text = 'See you tomorrow.'
    const body = { request_id: 'same-1', events: [{ type: 'rvltn_text_draft_ready', draft_id: 'same-1', client_id: world.clientId, thread_ref: 't', draft_text: text }] }
    await ingest(world.db, world.hermes, body)
    await ingest(world.db, world.hermes, body)
    expect(await world.db.select().from(textDrafts)).toHaveLength(1)
  })

  it('refuses a practice event from an outreach key', async () => {
    world = await makeWorld()
    const text = 'See you tomorrow.'
    const response = await ingest(world.db, world.apollo, {
      request_id: 'scope-1',
      events: [{ type: 'rvltn_text_draft_ready', draft_id: 'scope-1', client_id: world.clientId, thread_ref: 't', draft_text: text }],
    })
    expect('rejected' in response && response.rejected[0].error).toBe('business_required')
    expect(await world.db.select().from(textDrafts)).toHaveLength(0)
  })

  it('flags an email whose body does not match the approved hash', async () => {
    world = await makeWorld()
    await ingest(world.db, world.apollo, {
      request_id: 'lead-1',
      events: [{ type: 'lead_created', external_id: 'clinic-1', practice_name: 'Harbor Clinic', public_email: 'front@harbor.example', city: 'Tampa' }],
    })
    const draft = 'Hello from the supply desk.'
    await ingest(world.db, world.apollo, {
      request_id: 'draft-1',
      events: [{ type: 'draft_ready', draft_id: 'mail-1', batch_id: 'batch-1', lead_external_id: 'clinic-1', draft_text: draft, draft_hash: sha256Hex(draft) }],
    })
    const stored = (await world.db.select().from(outreachDrafts))[0]
    const batchId = stored.batchId
    const approved = await decide(world.db, {
      tenantId: world.tenantId, userId: world.userId, family: 'outreach_batch', id: batchId, action: 'approve',
      seenMap: { [stored.draftKey]: sha256Hex(draft) },
    })
    expect(approved.ok).toBe(true)
    const sent = await ingest(world.db, world.apollo, {
      request_id: 'sent-1',
      events: [{ type: 'email_sent', lead_external_id: 'clinic-1', draft_id: 'mail-1', body: 'A different email.' }],
    })
    expect('alerts' in sent && sent.alerts.some((alert) => alert.message === 'hash_mismatch')).toBe(true)
    expect((await world.db.select().from(outreachDrafts))[0].status).toBe('failed')
    const queue = await loadQueue(world.db, world.tenantId)
    expect(queue.cards.some((card) => card.family === 'outreach_failure')).toBe(true)
  })

  it('counts texts, appointments, and delivery failures together', async () => {
    world = await makeWorld()
    const now = new Date('2026-12-01T15:00:00Z')
    const text = 'See you tomorrow.'
    await ingest(world.db, world.hermes, {
      request_id: 'q-1',
      events: [
        { type: 'rvltn_text_draft_ready', draft_id: 'q-text', client_id: world.clientId, thread_ref: 't', draft_text: text },
        { type: 'rvltn_appointment_proposed', proposal_id: 'q-appt', client_id: world.clientId, start: '2026-12-20T15:00:00-05:00', session_type: 'recovery' },
      ],
    }, now)
    const draft = (await world.db.select().from(textDrafts).where(eq(textDrafts.draftKey, 'q-text')))[0]
    await world.db.update(textDrafts).set({ status: 'approved', sendState: 'failed', sendError: 'not_sent:gateway_rejected', finalText: text, finalHash: sha256Hex(text) }).where(eq(textDrafts.id, draft.id))
    await ingest(world.db, world.hermes, {
      request_id: 'q-2',
      events: [{ type: 'rvltn_text_draft_ready', draft_id: 'q-text-2', client_id: world.clientId, thread_ref: 't', draft_text: text }],
    }, now)
    const queue = await loadQueue(world.db, world.tenantId, now)
    const families = queue.cards.map((card) => card.family).sort()
    expect(families).toEqual(['appointment', 'delivery', 'text'])
    expect(queue.badge).toBe(3)
  })

  it('acks a decision once', async () => {
    world = await makeWorld()
    const text = 'See you tomorrow.'
    await ingest(world.db, world.hermes, {
      request_id: 'ack-1',
      events: [{
        type: 'rvltn_text_draft_ready', draft_id: 'ack-group', recipient_mode: 'group',
        client_ids: [world.clientId, world.clientTwoId], thread_ref: 'room', draft_text: text,
      }],
    })
    const draft = (await world.db.select().from(textDrafts))[0]
    const recorded = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'hold', note: 'Not this week' })
    expect(recorded.ok && recorded.decision_id).toBeTruthy()
    if (!recorded.ok || !recorded.decision_id) return
    const first = await ingest(world.db, world.hermes, { request_id: 'ack-2', events: [{ type: 'decision_ack', decision_id: recorded.decision_id, status: 'applied', note: 'done' }] })
    expect('accepted' in first && first.accepted).toBe(1)
    expect('alerts' in first && first.alerts.some((alert) => alert.message === 'legacy_status_mapped')).toBe(true)
    const second = await ingest(world.db, world.hermes, { request_id: 'ack-3', events: [{ type: 'decision_ack', decision_id: recorded.decision_id, status: 'done' }] })
    expect('duplicates' in second && second.duplicates).toBe(1)
  })

  it('creates a lead without leaking it into the practice list', async () => {
    world = await makeWorld()
    await ingest(world.db, world.apollo, {
      request_id: 'lead-only',
      events: [{ type: 'lead_created', external_id: 'only-1', practice_name: 'Lake Clinic', public_email: 'desk@lake.example', status: 'hot_opportunity' }],
    })
    const leadRows = await world.db.select().from(leads)
    expect(leadRows).toHaveLength(1)
    expect(leadRows[0].businessId).toBe(world.outreachId)
    expect(leadRows[0].businessId).not.toBe(world.practiceId)
  })
})
