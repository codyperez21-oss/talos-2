import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createApp } from '../server/http/app'
import { decide } from '../server/domain/approvals'
import { ingest } from '../server/domain/ingest'
import { loadQueue } from '../server/domain/queue'
import { mintApiKey, sha256Hex, id } from '../server/lib'
import { apiKeys, blockedAddresses, decisions, leads, outreachBatches, outreachDrafts } from '../server/schema'
import { makeWorld, type World } from './helpers'

type FeedItem = {
  decision_id: number
  decision: string
  lead_id?: string | null
  batch_id?: string | null
  draft_hash?: string | null
  draft_id?: string | null
  drafts?: unknown
}

async function apolloHttp(world: World) {
  const key = mintApiKey()
  await world.db.insert(apiKeys).values({
    id: id(), tenantId: world.tenantId, botId: world.apollo.botId, label: 'apollo-e2e',
    prefix: key.prefix, hash: key.hash, scopes: ['ingest'], businessIds: [world.outreachId],
  })
  return { app: createApp(async () => world.db), token: key.token }
}

describe('Apollo Talos 2 contract', () => {
  let world: World
  afterEach(async () => { await world?.close() })

  it('preserves status and omitted lead fields on Apollo lead_upsert', async () => {
    world = await makeWorld()
    await ingest(world.db, world.apollo, {
      request_id: 'apollo-lead-seed',
      source: 'apollo',
      items: [{
        type: 'lead_upsert', external_id: 'clinic-keep', practice_name: 'Keep Clinic',
        public_email: 'desk@keep.example', city: 'Tampa', notes: 'Keep these notes', phone: '8135550100',
      }],
    })
    await world.db.update(leads).set({ status: 'unsubscribed' }).where(eq(leads.externalId, 'clinic-keep'))

    const upsert = await ingest(world.db, world.apollo, {
      request_id: 'apollo-lead-upsert',
      source: 'apollo',
      items: [{ type: 'lead_upsert', external_id: 'clinic-keep', practice_name: 'Keep Clinic' }],
    })
    expect(upsert).toMatchObject({ accepted: 1, rejected: [] })
    const lead = (await world.db.select().from(leads).where(eq(leads.externalId, 'clinic-keep')))[0]
    expect(lead?.status).toBe('unsubscribed')
    expect(lead?.city).toBe('Tampa')
    expect(lead?.notes).toBe('Keep these notes')
    expect(lead?.phone).toBe('8135550100')
    expect(lead?.publicEmail).toBe('desk@keep.example')

    await world.db.update(leads).set({ status: 'bounced' }).where(eq(leads.externalId, 'clinic-keep'))
    await ingest(world.db, world.apollo, {
      request_id: 'apollo-lead-bounce',
      items: [{ type: 'lead_upsert', external_id: 'clinic-keep', practice_name: 'Keep Clinic', city: 'Tampa' }],
    })
    expect((await world.db.select().from(leads).where(eq(leads.externalId, 'clinic-keep')))[0]?.status).toBe('bounced')

    await world.db.update(leads).set({ status: 'do_not_contact' }).where(eq(leads.externalId, 'clinic-keep'))
    await ingest(world.db, world.apollo, {
      request_id: 'apollo-lead-dnc',
      items: [{ type: 'lead_upsert', external_id: 'clinic-keep', practice_name: 'Keep Clinic' }],
    })
    expect((await world.db.select().from(leads).where(eq(leads.externalId, 'clinic-keep')))[0]?.status).toBe('do_not_contact')
  })

  it('accepts Apollo draft_ready without draft_id and keeps retries idempotent', async () => {
    world = await makeWorld()
    const { app, token } = await apolloHttp(world)
    await app.request('/api/v1/grok-ingest', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ingest-key': token },
      body: JSON.stringify({
        request_id: 'apollo-lead-draft',
        source: 'apollo',
        items: [{ type: 'lead_upsert', external_id: 'clinic-draft', practice_name: 'Draft Clinic', public_email: 'front@draft.example' }],
      }),
    })
    const draftText = 'A short note about Thursday.'
    const payload = {
      request_id: 'apollo-draft-dry',
      dry_run: true,
      source: 'apollo',
      items: [{
        type: 'lead_event', event_type: 'draft_ready', external_id: 'clinic-draft',
        occurred_at: '2026-12-31T12:00:00-05:00', summary: 'Intro draft',
        draft_text: draftText, to_email: 'front@draft.example',
        batch_id: 'batch-apollo-1', batch_label: 'Thursday Tampa',
      }],
    }
    const dry = await app.request('/api/v1/grok-ingest', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-ingest-key': token }, body: JSON.stringify(payload),
    })
    expect(dry.status).toBe(200)
    expect(await dry.json()).toMatchObject({ accepted: 1, rejected: [] })
    expect(await world.db.select().from(outreachDrafts)).toHaveLength(0)

    const live = await ingest(world.db, world.apollo, { ...payload, request_id: 'apollo-draft-live', dry_run: false })
    expect(live).toMatchObject({ accepted: 1, rejected: [] })
    const stored = (await world.db.select().from(outreachDrafts))[0]
    expect(stored?.draftKey).toBe('clinic-draft')
    expect(stored?.draftHash).toBe(sha256Hex(draftText))
    const batch = (await world.db.select().from(outreachBatches))[0]
    expect(batch?.label).toBe('Thursday Tampa')
    const queue = await loadQueue(world.db, world.tenantId)
    expect(queue.cards.some((card) => card.family === 'outreach_batch' && card.title === 'Thursday Tampa')).toBe(true)
    expect(queue.cards.some((card) => card.family === 'lead')).toBe(false)
    expect((await world.db.select().from(leads).where(eq(leads.externalId, 'clinic-draft')))[0]?.needsDecision).toBe(false)

    const retry = await ingest(world.db, world.apollo, { ...payload, request_id: 'apollo-draft-retry', dry_run: false })
    expect(retry).toMatchObject({ duplicates: 1, accepted: 0 })
    expect(await world.db.select().from(outreachDrafts)).toHaveLength(1)

    const seenMap = { [stored!.id]: stored!.draftHash, [stored!.draftKey]: stored!.draftHash }
    const approved = await decide(world.db, {
      tenantId: world.tenantId, userId: world.userId, family: 'outreach_batch', id: batch!.id, action: 'approve', seenMap,
    })
    expect(approved.ok).toBe(true)

    const changed = 'A different Thursday note.'
    const redraft = await ingest(world.db, world.apollo, {
      request_id: 'apollo-draft-changed',
      source: 'apollo',
      items: [{
        type: 'lead_event', event_type: 'draft_ready', external_id: 'clinic-draft',
        occurred_at: '2026-12-31T13:00:00-05:00', summary: 'Intro draft',
        draft_text: changed, to_email: 'front@draft.example',
        batch_id: 'batch-apollo-1', batch_label: 'Thursday Tampa',
      }],
    })
    expect(redraft).toMatchObject({ accepted: 1 })
    const updated = (await world.db.select().from(outreachDrafts))[0]
    expect(updated?.draftHash).toBe(sha256Hex(changed))
    expect(updated?.status).toBe('needs_reapproval')
    expect(updated?.approvedHash).toBeNull()
    const feed = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': token } })
    const body = await feed.json() as { outreach_decisions: FeedItem[] }
    expect(body.outreach_decisions.filter((row) => row.decision === 'approve_outreach' || row.decision === 'send_followup')).toHaveLength(0)
  })

  it('returns per-clinic send decisions and acks one email without closing the batch', async () => {
    world = await makeWorld()
    const { app, token } = await apolloHttp(world)
    for (const clinic of [
      { external_id: 'clinic-a', practice_name: 'Clinic A', public_email: 'a@batch.example' },
      { external_id: 'clinic-b', practice_name: 'Clinic B', public_email: 'b@batch.example' },
    ]) {
      await ingest(world.db, world.apollo, {
        request_id: `lead-${clinic.external_id}`,
        items: [{ type: 'lead_upsert', ...clinic }],
      })
    }
    const textA = 'Hello clinic A.'
    const textB = 'Hello clinic B.'
    await ingest(world.db, world.apollo, {
      request_id: 'apollo-batch-drafts',
      source: 'apollo',
      items: [
        {
          type: 'lead_event', event_type: 'draft_ready', external_id: 'clinic-a',
          occurred_at: '2026-12-31T12:00:00-05:00', summary: 'Intro A',
          draft_text: textA, to_email: 'a@batch.example', batch_id: 'batch-ab', batch_label: 'AB batch',
        },
        {
          type: 'lead_event', event_type: 'draft_ready', external_id: 'clinic-b',
          occurred_at: '2026-12-31T12:00:00-05:00', summary: 'Intro B',
          draft_text: textB, to_email: 'b@batch.example', batch_id: 'batch-ab', batch_label: 'AB batch',
        },
      ],
    })
    const drafts = await world.db.select().from(outreachDrafts)
    const batch = (await world.db.select().from(outreachBatches).where(eq(outreachBatches.batchKey, 'batch-ab')))[0]
    const before = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': token } })
    expect(((await before.json()) as { outreach_decisions: FeedItem[] }).outreach_decisions).toHaveLength(0)

    const approved = await decide(world.db, {
      tenantId: world.tenantId, userId: world.userId, family: 'outreach_batch', id: batch!.id, action: 'approve',
      seenMap: Object.fromEntries(drafts.flatMap((draft) => [[draft.id, draft.draftHash], [draft.draftKey, draft.draftHash]])),
    })
    expect(approved.ok).toBe(true)

    const feed = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': token } })
    const body = await feed.json() as { outreach_decisions: FeedItem[]; decisions: FeedItem[] }
    const sendable = body.outreach_decisions.filter((row) => row.decision === 'approve_outreach' || row.decision === 'send_followup')
    expect(sendable).toHaveLength(2)
    for (const row of sendable) {
      expect(row.decision_id).toBeGreaterThanOrEqual(7_000_000_001)
      expect(row.lead_id).toBeTruthy()
      expect(row.batch_id).toBe('batch-ab')
      expect(row.draft_hash).toMatch(/^[a-f0-9]{64}$/)
      expect(row.drafts).toBeUndefined()
    }
    expect(new Set(sendable.map((row) => row.lead_id))).toEqual(new Set(['clinic-a', 'clinic-b']))
    expect(sendable.find((row) => row.lead_id === 'clinic-a')?.draft_hash).toBe(sha256Hex(textA))
    expect(sendable.find((row) => row.lead_id === 'clinic-b')?.draft_hash).toBe(sha256Hex(textB))

    const first = sendable.find((row) => row.lead_id === 'clinic-a')!
    const sent = await ingest(world.db, world.apollo, {
      request_id: 'apollo-sent-a',
      source: 'apollo',
      items: [{
        type: 'lead_event', event_type: 'email_sent', external_id: 'clinic-a',
        occurred_at: '2026-12-31T14:00:00-05:00', summary: 'Sent intro',
      }],
    })
    expect(sent).toMatchObject({ accepted: 1 })
    expect((await world.db.select().from(outreachDrafts).where(eq(outreachDrafts.draftKey, 'clinic-a')))[0]?.status).toBe('sent')
    expect((await world.db.select().from(outreachDrafts).where(eq(outreachDrafts.draftKey, 'clinic-b')))[0]?.status).toBe('approved')

    const ack = await app.request('/api/v1/grok-ack', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ingest-key': token },
      body: JSON.stringify({ items: [{ decision_id: first.decision_id, result: 'applied', note: 'sent clinic A' }] }),
    })
    expect(ack.status).toBe(200)
    expect(await ack.json()).toMatchObject({ accepted: 1 })

    const after = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': token } })
    const remaining = ((await after.json()) as { outreach_decisions: FeedItem[] }).outreach_decisions
      .filter((row) => row.decision === 'approve_outreach' || row.decision === 'send_followup')
    expect(remaining).toHaveLength(1)
    expect(remaining[0]?.lead_id).toBe('clinic-b')
    expect(remaining[0]?.decision_id).not.toBe(first.decision_id)

    const sentB = await ingest(world.db, world.apollo, {
      request_id: 'apollo-sent-b',
      items: [{ type: 'lead_event', event_type: 'email_sent', external_id: 'clinic-b', body: textB }],
    })
    expect(sentB).toMatchObject({ accepted: 1 })
    const ackB = await app.request('/api/v1/grok-ack', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ingest-key': token },
      body: JSON.stringify({ items: [{ decision_id: remaining[0]!.decision_id, result: 'applied', note: 'sent clinic B' }] }),
    })
    expect(await ackB.json()).toMatchObject({ accepted: 1 })
    const done = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': token } })
    expect(((await done.json()) as { outreach_decisions: FeedItem[] }).outreach_decisions
      .filter((row) => row.decision === 'approve_outreach' || row.decision === 'send_followup')).toHaveLength(0)
  })

  it('never makes unapproved, rejected, or redraft outreach sendable', async () => {
    world = await makeWorld()
    const { app, token } = await apolloHttp(world)
    await ingest(world.db, world.apollo, {
      request_id: 'lead-safe',
      items: [{ type: 'lead_upsert', external_id: 'clinic-safe', practice_name: 'Safe Clinic', public_email: 'safe@clinic.example' }],
    })
    const text = 'Please review this note.'
    await ingest(world.db, world.apollo, {
      request_id: 'draft-safe',
      items: [{
        type: 'lead_event', event_type: 'draft_ready', external_id: 'clinic-safe',
        draft_text: text, to_email: 'safe@clinic.example', batch_id: 'batch-safe', batch_label: 'Safety',
      }],
    })
    const pendingFeed = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': token } })
    expect(((await pendingFeed.json()) as { outreach_decisions: FeedItem[] }).outreach_decisions
      .some((row) => row.decision === 'approve_outreach' || row.decision === 'send_followup')).toBe(false)

    const batch = (await world.db.select().from(outreachBatches).where(eq(outreachBatches.batchKey, 'batch-safe')))[0]
    const rejected = await decide(world.db, {
      tenantId: world.tenantId, userId: world.userId, family: 'outreach_batch', id: batch!.id, action: 'reject',
    })
    expect(rejected.ok).toBe(true)
    const rejectFeed = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': token } })
    const rejectBody = await rejectFeed.json() as { outreach_decisions: FeedItem[] }
    expect(rejectBody.outreach_decisions.some((row) => row.decision === 'approve_outreach' || row.decision === 'send_followup')).toBe(false)

    await ingest(world.db, world.apollo, {
      request_id: 'lead-redraft',
      items: [{ type: 'lead_upsert', external_id: 'clinic-redraft', practice_name: 'Redraft Clinic', public_email: 're@clinic.example' }],
    })
    await ingest(world.db, world.apollo, {
      request_id: 'draft-redraft',
      items: [{
        type: 'lead_event', event_type: 'draft_ready', external_id: 'clinic-redraft',
        draft_text: text, to_email: 're@clinic.example', batch_id: 'batch-redraft', batch_label: 'Redraft',
      }],
    })
    const redraftRow = (await world.db.select().from(outreachDrafts).where(eq(outreachDrafts.draftKey, 'clinic-redraft')))[0]
    const { redraftDraft } = await import('../server/domain/outreach-desk')
    const sentBack = await redraftDraft(world.db, world.tenantId, world.userId, redraftRow!.id, 'Shorter opening')
    expect(sentBack.ok).toBe(true)
    const redraftFeed = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': token } })
    expect(((await redraftFeed.json()) as { outreach_decisions: FeedItem[] }).outreach_decisions
      .some((row) => row.decision === 'approve_outreach' || row.decision === 'send_followup')).toBe(false)
  })

  it('keeps blocked addresses, workspace separation, hash checks, and hidden legacy_pending rows', async () => {
    world = await makeWorld()
    const { app, token } = await apolloHttp(world)
    await world.db.insert(blockedAddresses).values({
      id: id(), tenantId: world.tenantId, businessId: world.outreachId, email: 'stop@clinic.example', reason: 'asked',
    })
    const blocked = await ingest(world.db, world.apollo, {
      request_id: 'blocked-apollo',
      items: [{ type: 'lead_upsert', external_id: 'clinic-stop', practice_name: 'Stop Clinic', public_email: 'stop@clinic.example' }],
    })
    expect('rejected' in blocked && blocked.rejected[0]?.error).toBe('blocked_address')

    const practice = await ingest(world.db, world.apollo, {
      request_id: 'apollo-practice',
      events: [{ type: 'rvltn_text_draft_ready', draft_id: 'nope', client_id: world.clientId, thread_ref: 't', draft_text: 'See you tomorrow.' }],
    })
    expect('rejected' in practice && practice.rejected[0]?.error).toBe('business_required')

    await ingest(world.db, world.apollo, {
      request_id: 'lead-hash',
      items: [{ type: 'lead_upsert', external_id: 'clinic-hash', practice_name: 'Hash Clinic', public_email: 'hash@clinic.example' }],
    })
    const text = 'Approved body.'
    await ingest(world.db, world.apollo, {
      request_id: 'draft-hash',
      items: [{
        type: 'lead_event', event_type: 'draft_ready', external_id: 'clinic-hash',
        draft_text: text, to_email: 'hash@clinic.example', batch_id: 'batch-hash', batch_label: 'Hash',
      }],
    })
    const draft = (await world.db.select().from(outreachDrafts).where(eq(outreachDrafts.draftKey, 'clinic-hash')))[0]
    await decide(world.db, {
      tenantId: world.tenantId, userId: world.userId, family: 'outreach_batch', id: draft!.batchId, action: 'approve',
      seenMap: { [draft!.draftKey]: draft!.draftHash },
    })
    const mismatch = await ingest(world.db, world.apollo, {
      request_id: 'sent-hash',
      items: [{ type: 'lead_event', event_type: 'email_sent', external_id: 'clinic-hash', body: 'A different email.' }],
    })
    expect('alerts' in mismatch && mismatch.alerts.some((alert) => alert.message === 'hash_mismatch')).toBe(true)
    expect((await world.db.select().from(outreachDrafts).where(eq(outreachDrafts.id, draft!.id)))[0]?.status).toBe('failed')

    await world.db.insert(decisions).values({
      id: 248, tenantId: world.tenantId, businessId: world.outreachId, botSlug: 'apollo', kind: 'send_followup',
      entityType: 'lead', entityId: 'missing', payload: { batch_id: 'legacy-batch', decision_id: 248 },
      status: 'legacy_pending',
    })
    const feed = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': token } })
    const body = await feed.json() as { decisions: { decision_id: number }[] }
    expect(body.decisions.some((row) => row.decision_id === 248)).toBe(false)

    const hermes = mintApiKey()
    await world.db.insert(apiKeys).values({
      id: id(), tenantId: world.tenantId, botId: world.hermes.botId, label: 'hermes-e2e',
      prefix: hermes.prefix, hash: hermes.hash, scopes: ['coordinator'], businessIds: null,
    })
    const weekly = await ingest(world.db, world.hermes, {
      request_id: 'hermes-week',
      items: [{ type: 'weekly_report', source: 'pheme', week_of: '2026-12-21', title: 'Week', summary: 'Steady', action_items: [{ id: 'item-1', kind: 'fyi', text: 'Post the clip.' }] }],
    })
    expect(weekly).toMatchObject({ accepted: 1 })
    const hermesFeed = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': hermes.token } })
    expect(hermesFeed.status).toBe(200)
    expect(await hermesFeed.json()).toMatchObject({ weekly_decisions: expect.any(Array), social_decisions: expect.any(Array), rvltn_decisions: expect.any(Array) })
  })

  it('returns send_followup for an approved follow-up batch', async () => {
    world = await makeWorld()
    const { app, token } = await apolloHttp(world)
    await ingest(world.db, world.apollo, {
      request_id: 'lead-follow',
      items: [{ type: 'lead_upsert', external_id: 'clinic-follow', practice_name: 'Follow Clinic', public_email: 'follow@clinic.example' }],
    })
    const text = 'Checking in after last week.'
    await ingest(world.db, world.apollo, {
      request_id: 'draft-follow',
      items: [{
        type: 'draft_ready', draft_id: 'mail-follow', batch_id: 'batch-follow', lead_external_id: 'clinic-follow',
        draft_text: text, kind: 'followup', label: 'Follow up',
      }],
    })
    const draft = (await world.db.select().from(outreachDrafts).where(eq(outreachDrafts.draftKey, 'mail-follow')))[0]
    await decide(world.db, {
      tenantId: world.tenantId, userId: world.userId, family: 'outreach_batch', id: draft!.batchId, action: 'approve',
      seenMap: { [draft!.draftKey]: draft!.draftHash },
    })
    const feed = await app.request('/api/v1/grok-decisions', { headers: { 'x-ingest-key': token } })
    const row = ((await feed.json()) as { outreach_decisions: FeedItem[] }).outreach_decisions[0]
    expect(row).toMatchObject({
      decision: 'send_followup', lead_id: 'clinic-follow', batch_id: 'batch-follow', draft_hash: sha256Hex(text),
    })
  })
})
