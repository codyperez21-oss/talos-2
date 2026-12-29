import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createApp } from '../server/http/app'
import { ingest } from '../server/domain/ingest'
import { decide } from '../server/domain/approvals'
import { mintApiKey, sha256Hex, id } from '../server/lib'
import { apiKeys, blockedAddresses, botMessages, decisions, leadEvents, leads, outreachDrafts, weeklyReports } from '../server/schema'
import { makeWorld, type World } from './helpers'

describe('talos 1 bot compatibility', () => {
  let world: World
  afterEach(async () => { await world?.close() })

  it('ships the idempotent Talos 1 migration fields', () => {
    const remote = readFileSync('supabase/migrations/20261228200009_talos1_migration_fields.sql', 'utf8')
    const app = readFileSync('server/migrations/0007_talos1_migration_fields.sql', 'utf8')
    expect(app).toBe(remote)
    expect(remote).toContain('ADD COLUMN IF NOT EXISTS snoozed_until timestamptz')
    expect(remote).toContain('ADD COLUMN IF NOT EXISTS next_scheduled_touchpoint timestamptz')
    expect(remote).toContain('ADD COLUMN IF NOT EXISTS phase text')
  })

  it('accepts the old items envelope and keeps request_id idempotent', async () => {
    world = await makeWorld()
    const body = {
      request_id: 'legacy-env-1',
      source: 'apollo',
      items: [{ type: 'lead_upsert', external_id: 'clinic-env', practice_name: 'Envelope Clinic', public_email: 'desk@envelope.example', city: 'Tampa' }],
    }
    const first = await ingest(world.db, world.apollo, body)
    const second = await ingest(world.db, world.apollo, body)
    expect(first).toMatchObject({ accepted: 1, request_id: 'legacy-env-1' })
    expect(second).toEqual(first)
    expect(await world.db.select().from(leads)).toHaveLength(1)
  })

  it('maps lead_event draft_ready, reply_received, and blocks a blocked address', async () => {
    world = await makeWorld()
    await ingest(world.db, world.apollo, {
      request_id: 'lead-compat-1',
      items: [{ type: 'lead_upsert', external_id: 'clinic-compat', practice_name: 'Compat Clinic', public_email: 'front@compat.example' }],
    })
    const draft = 'A short note about Thursday.'
    const ready = await ingest(world.db, world.apollo, {
      request_id: 'draft-compat-1',
      source: 'apollo',
      items: [{
        type: 'lead_event', event_type: 'draft_ready', draft_id: 'mail-compat', batch_id: 'batch-compat',
        external_id: 'clinic-compat', to_email: 'front@compat.example', draft_text: draft, draft_hash: sha256Hex(draft),
      }],
    })
    expect(ready).toMatchObject({ accepted: 1, rejected: [] })
    expect((await world.db.select().from(outreachDrafts))[0]?.draftKey).toBe('mail-compat')

    const reply = await ingest(world.db, world.apollo, {
      request_id: 'reply-compat-1',
      items: [{ type: 'lead_event', event_type: 'reply_received', external_id: 'clinic-compat', reply_text: 'Thursday works.' }],
    })
    expect(reply).toMatchObject({ accepted: 1 })
    expect((await world.db.select().from(leadEvents)).some((row) => row.eventType === 'reply_received')).toBe(true)

    await world.db.insert(blockedAddresses).values({
      id: id(), tenantId: world.tenantId, businessId: world.outreachId, email: 'stop@compat.example', reason: 'asked',
    })
    const blockedUpsert = await ingest(world.db, world.apollo, {
      request_id: 'blocked-upsert-1',
      items: [{ type: 'lead_upsert', external_id: 'clinic-blocked', practice_name: 'Blocked Clinic', public_email: 'stop@compat.example' }],
    })
    expect('rejected' in blockedUpsert && blockedUpsert.rejected[0]?.error).toBe('blocked_address')

    await world.db.update(leads).set({ publicEmail: 'stop@compat.example' }).where(eq(leads.externalId, 'clinic-compat'))
    const blockedDraft = await ingest(world.db, world.apollo, {
      request_id: 'blocked-draft-1',
      items: [{
        type: 'draft_ready', draft_id: 'mail-blocked', lead_external_id: 'clinic-compat',
        to_email: 'stop@compat.example', draft_text: draft,
      }],
    })
    expect('rejected' in blockedDraft && blockedDraft.rejected[0]?.error).toBe('blocked_address')
  })

  it('reopens a lead, blocks the old address, and rejects a non-http source', async () => {
    world = await makeWorld()
    await ingest(world.db, world.apollo, {
      request_id: 'reopen-lead-1',
      items: [{ type: 'lead_upsert', external_id: 'clinic-reopen', practice_name: 'Reopen Clinic', public_email: 'old@reopen.example' }],
    })
    const bad = await ingest(world.db, world.apollo, {
      request_id: 'reopen-bad-1',
      items: [{
        type: 'lead_reopen', external_id: 'clinic-reopen', new_email: 'new@reopen.example',
        old_email: 'old@reopen.example', reason: 'Listed on the contact page', source_url: 'ftp://reopen.example/contact',
      }],
    })
    expect('rejected' in bad && bad.rejected[0]?.error).toBe('bad_source_url')
    const ok = await ingest(world.db, world.apollo, {
      request_id: 'reopen-ok-1',
      items: [{
        type: 'lead_reopen', external_id: 'clinic-reopen', new_email: 'new@reopen.example',
        old_email: 'old@reopen.example', reason: 'Listed on the contact page', source_url: 'https://reopen.example/contact',
      }],
    })
    expect(ok).toMatchObject({ accepted: 1 })
    const lead = (await world.db.select().from(leads).where(eq(leads.externalId, 'clinic-reopen')))[0]
    expect(lead?.publicEmail).toBe('new@reopen.example')
    expect(lead?.status).toBe('reopened')
    const blocked = await world.db.select().from(blockedAddresses).where(and(
      eq(blockedAddresses.tenantId, world.tenantId), eq(blockedAddresses.email, 'old@reopen.example'),
    ))
    expect(blocked).toHaveLength(1)
  })

  it('rejects more than 15 weekly action items and returns soft fixes', async () => {
    world = await makeWorld()
    const tooMany = Array.from({ length: 16 }, (_, index) => ({ id: `item-${index + 1}`, kind: 'fyi', text: `Note ${index + 1}` }))
    const rejected = await ingest(world.db, world.hermes, {
      request_id: 'week-many-1',
      items: [{ type: 'weekly_report', source: 'pheme', week_of: '2026-12-21', title: 'Week', summary: 'Steady', action_items: tooMany }],
    })
    expect('rejected' in rejected && rejected.rejected[0]?.error).toBe('bad_items')
    expect(await world.db.select().from(weeklyReports)).toHaveLength(0)

    const soft = await ingest(world.db, world.hermes, {
      request_id: 'week-soft-1',
      items: [{
        type: 'weekly_report', source: 'pheme', week_of: '2026-12-21',
        action_items: [{ kind: 'fyi', preview_text: 'Post the clip.' }],
      }],
    })
    expect('accepted' in soft && soft.accepted).toBe(1)
    expect('alerts' in soft && soft.alerts.some((alert) => alert.message === 'title_defaulted')).toBe(true)
    expect('alerts' in soft && soft.alerts.some((alert) => alert.message === 'summary_defaulted')).toBe(true)
    expect('alerts' in soft && soft.alerts.some((alert) => alert.message === 'text_from_preview')).toBe(true)
    expect('alerts' in soft && soft.alerts.some((alert) => alert.message === 'item_id_defaulted')).toBe(true)
  })

  it('acks through grok-ack and hides legacy_pending decisions', async () => {
    world = await makeWorld()
    const text = 'See you tomorrow.'
    await ingest(world.db, world.hermes, {
      request_id: 'ack-group-1',
      events: [{
        type: 'rvltn_text_draft_ready', draft_id: 'ack-compat', recipient_mode: 'group',
        client_ids: [world.clientId, world.clientTwoId], thread_ref: 'room', draft_text: text,
      }],
    })
    const { textDrafts } = await import('../server/schema')
    const draft = (await world.db.select().from(textDrafts))[0]
    const recorded = await decide(world.db, { tenantId: world.tenantId, userId: world.userId, family: 'text', id: draft.id, action: 'hold', note: 'Not this week' })
    expect(recorded.ok && recorded.decision_id).toBeTruthy()
    if (!recorded.ok || !recorded.decision_id) return

    await world.db.insert(decisions).values({
      id: 248, tenantId: world.tenantId, businessId: world.outreachId, botSlug: 'apollo', kind: 'send_followup',
      entityType: 'lead', entityId: 'missing', payload: { batch_id: 'legacy-batch', decision_id: 248 },
      status: 'legacy_pending',
    })
    await world.db.insert(decisions).values({
      id: 7_000_000_099, tenantId: world.tenantId, businessId: world.outreachId, botSlug: 'apollo', kind: 'send_followup',
      entityType: 'lead', entityId: 'missing', payload: { batch_id: 'open-batch' },
      status: 'open',
    })

    const apollo = mintApiKey()
    const hermes = mintApiKey()
    await world.db.insert(apiKeys).values([
      { id: id(), tenantId: world.tenantId, botId: world.apollo.botId, label: 'apollo-http', prefix: apollo.prefix, hash: apollo.hash, scopes: ['ingest'], businessIds: [world.outreachId] },
      { id: id(), tenantId: world.tenantId, botId: world.hermes.botId, label: 'hermes-http', prefix: hermes.prefix, hash: hermes.hash, scopes: ['coordinator'], businessIds: null },
    ])
    const app = createApp(async () => world.db)
    const feed = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': hermes.token } })
    expect(feed.status).toBe(200)
    const body = await feed.json() as { decisions: { decision_id: number; status: string }[]; outreach_decisions: { decision_id: number }[]; weekly_action_decisions: unknown[] }
    expect(body.decisions.some((row) => row.decision_id === 248)).toBe(false)
    expect(body.decisions.some((row) => row.decision_id === 7_000_000_099 && row.status === 'open')).toBe(true)
    expect(body.outreach_decisions.some((row) => row.decision_id === 7_000_000_099)).toBe(true)
    expect(body.weekly_action_decisions).toBeTruthy()

    const ack = await app.request('/api/v1/grok-ack', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ingest-key': hermes.token },
      body: JSON.stringify({ request_id: 'grok-ack-1', items: [{ decision_id: recorded.decision_id, result: 'applied', note: 'held' }] }),
    })
    expect(ack.status).toBe(200)
    const acked = await ack.json() as { accepted: number; alerts: { message: string }[] }
    expect(acked.accepted).toBe(1)
    expect(acked.alerts.some((alert) => alert.message === 'legacy_status_mapped')).toBe(true)
    const again = await app.request('/api/v1/grok-ack', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ingest-key': hermes.token },
      body: JSON.stringify({ request_id: 'grok-ack-1', items: [{ decision_id: recorded.decision_id, result: 'applied', note: 'held' }] }),
    })
    expect(await again.json()).toEqual(acked)

    const ignored = await ingest(world.db, world.apollo, {
      request_id: 'ack-open-1',
      events: [{ type: 'decision_ack', decision_id: 7_000_000_099, result: 'ignored' }],
    })
    expect(ignored).toMatchObject({ accepted: 1 })
    expect((await world.db.select().from(decisions).where(eq(decisions.id, 7_000_000_099)))[0]?.ackStatus).toBe('skipped')

    await world.db.insert(decisions).values({
      id: 7_000_000_100, tenantId: world.tenantId, businessId: world.outreachId, botSlug: 'apollo', kind: 'send_followup',
      entityType: 'lead', entityId: 'missing', payload: { batch_id: 'fail-batch' }, status: 'open',
    })
    const failed = await app.request('/api/v1/grok-ack', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apollo.token}` },
      body: JSON.stringify({ items: [{ decision_id: 7_000_000_100, result: 'failed', note: 'mailbox full' }] }),
    })
    expect(failed.status).toBe(200)
    expect((await world.db.select().from(decisions).where(eq(decisions.id, 7_000_000_100)))[0]?.ackStatus).toBe('failed')
  })

  it('polls and acks the bot queue with the old field names', async () => {
    world = await makeWorld()
    const messageId = id()
    await world.db.insert(botMessages).values({
      id: messageId, tenantId: world.tenantId, toBot: 'apollo', text: 'Please send the Tuesday batch.', status: 'queued', clientMsgId: 'msg-1',
    })
    const apollo = mintApiKey()
    await world.db.insert(apiKeys).values({
      id: id(), tenantId: world.tenantId, botId: world.apollo.botId, label: 'apollo-queue', prefix: apollo.prefix, hash: apollo.hash, scopes: ['ingest'], businessIds: [world.outreachId],
    })
    const app = createApp(async () => world.db)
    const polled = await app.request('/api/v1/grok-bot-messages', { headers: { 'x-ingest-key': apollo.token } })
    expect(polled.status).toBe(200)
    const queue = await polled.json() as { messages: { id: string; public_id: string; body: string; to_bot: string; status: string }[] }
    expect(queue.messages).toHaveLength(1)
    expect(queue.messages[0]).toMatchObject({ id: messageId, public_id: messageId, body: 'Please send the Tuesday batch.', to_bot: 'apollo', status: 'queued' })

    const acked = await ingest(world.db, world.apollo, {
      request_id: 'bot-ack-1',
      items: [{ type: 'bot_message_ack', public_id: messageId, status: 'done', reply: 'Queued for Cody.' }],
    })
    expect(acked).toMatchObject({ accepted: 1 })
    expect((await world.db.select().from(botMessages).where(eq(botMessages.id, messageId)))[0]?.status).toBe('done')
    const again = await app.request('/api/v1/grok-bot-messages', { headers: { 'x-ingest-key': apollo.token } })
    expect(((await again.json()) as { messages: unknown[] }).messages).toHaveLength(0)
  })

  it('does not mount the retired review queue', async () => {
    world = await makeWorld()
    const hermes = mintApiKey()
    await world.db.insert(apiKeys).values({
      id: id(), tenantId: world.tenantId, botId: world.hermes.botId, label: 'hermes-review', prefix: hermes.prefix, hash: hermes.hash, scopes: ['coordinator'], businessIds: null,
    })
    const app = createApp(async () => world.db)
    expect((await app.request('/api/v1/grok-review-requests', { headers: { 'x-ingest-key': hermes.token } })).status).toBe(404)
    expect((await app.request('/api/v1/grok-review-result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ingest-key': hermes.token }, body: '{}' })).status).toBe(404)
  })

  it('keeps an outreach key out of practice decisions', async () => {
    world = await makeWorld()
    await world.db.insert(decisions).values({
      id: 6_000_000_099, tenantId: world.tenantId, businessId: world.practiceId, botSlug: 'hermes', kind: 'rvltn_text_result',
      entityType: 'text_draft', entityId: 'draft', payload: { draft_id: 'text-1' }, status: 'open',
    })
    const apollo = mintApiKey()
    await world.db.insert(apiKeys).values({
      id: id(), tenantId: world.tenantId, botId: world.apollo.botId, label: 'apollo-scope', prefix: apollo.prefix, hash: apollo.hash, scopes: ['ingest'], businessIds: [world.outreachId],
    })
    const app = createApp(async () => world.db)
    const feed = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': apollo.token } })
    const body = await feed.json() as { decisions: { decision_id: number }[]; rvltn_decisions: unknown[] }
    expect(body.decisions.some((row) => row.decision_id === 6_000_000_099)).toBe(false)
    expect(body.rvltn_decisions).toHaveLength(0)
  })
})
