import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { decide } from '../server/domain/approvals'
import { ingest } from '../server/domain/ingest'
import { loadQueue } from '../server/domain/queue'
import { sha256Hex } from '../server/lib'
import { leads, outreachBatches, outreachDrafts } from '../server/schema'
import { makeWorld, type World } from './helpers'

async function seedLead(world: World, externalId: string, practiceName: string, email: string) {
  await ingest(world.db, world.apollo, {
    request_id: `lead-${externalId}`,
    items: [{ type: 'lead_upsert', external_id: externalId, practice_name: practiceName, public_email: email }],
  })
  return (await world.db.select().from(leads).where(eq(leads.externalId, externalId)))[0]!
}

async function submitDraft(world: World, externalId: string, batchId: string, text: string, requestId: string) {
  const response = await ingest(world.db, world.apollo, {
    request_id: requestId,
    items: [{
      type: 'draft_ready', draft_id: `mail-${externalId}`, batch_id: batchId, lead_external_id: externalId,
      draft_text: text, draft_hash: sha256Hex(text),
    }],
  })
  expect(response).toMatchObject({ accepted: 1, rejected: [] })
}

function leadCards(queue: Awaited<ReturnType<typeof loadQueue>>) {
  return queue.cards.filter((card) => card.family === 'lead')
}

function campaignCards(queue: Awaited<ReturnType<typeof loadQueue>>) {
  return queue.cards.filter((card) => card.family === 'outreach_batch')
}

describe('clinic cards in the decision queue', () => {
  let world: World
  afterEach(async () => { await world?.close() })

  it('does not flag a lead or show a clinic card when a draft is submitted', async () => {
    world = await makeWorld()
    const lead = await seedLead(world, 'clinic-draft', 'Draft Clinic', 'front@draft.example')
    await submitDraft(world, 'clinic-draft', 'batch-draft', 'A short note about Thursday.', 'draft-ready-1')

    const stored = (await world.db.select().from(leads).where(eq(leads.id, lead.id)))[0]
    expect(stored?.needsDecision).toBe(false)

    const queue = await loadQueue(world.db, world.tenantId)
    expect(campaignCards(queue)).toHaveLength(1)
    expect(leadCards(queue)).toHaveLength(0)
  })

  it('clears needs_decision on every lead when a campaign is approved or rejected', async () => {
    world = await makeWorld()
    const approveLead = await seedLead(world, 'clinic-approve', 'Approve Clinic', 'front@approve.example')
    const rejectLead = await seedLead(world, 'clinic-reject', 'Reject Clinic', 'front@reject.example')
    await submitDraft(world, 'clinic-approve', 'batch-approve', 'Approve this Thursday note.', 'draft-approve-1')
    await submitDraft(world, 'clinic-reject', 'batch-reject', 'Reject this Thursday note.', 'draft-reject-1')

    await world.db.update(leads).set({ needsDecision: true }).where(eq(leads.id, approveLead.id))
    await world.db.update(leads).set({ needsDecision: true }).where(eq(leads.id, rejectLead.id))

    const approveDraft = (await world.db.select().from(outreachDrafts).where(eq(outreachDrafts.leadId, approveLead.id)))[0]!
    const approveBatch = (await world.db.select().from(outreachBatches).where(eq(outreachBatches.batchKey, 'batch-approve')))[0]!
    const approved = await decide(world.db, {
      tenantId: world.tenantId, userId: world.userId, family: 'outreach_batch', id: approveBatch.id, action: 'approve',
      seenMap: { [approveDraft.draftKey]: approveDraft.draftHash },
    })
    expect(approved.ok).toBe(true)
    expect((await world.db.select().from(leads).where(eq(leads.id, approveLead.id)))[0]?.needsDecision).toBe(false)

    const rejectBatch = (await world.db.select().from(outreachBatches).where(eq(outreachBatches.batchKey, 'batch-reject')))[0]!
    const rejected = await decide(world.db, {
      tenantId: world.tenantId, userId: world.userId, family: 'outreach_batch', id: rejectBatch.id, action: 'reject',
    })
    expect(rejected.ok).toBe(true)
    expect((await world.db.select().from(leads).where(eq(leads.id, rejectLead.id)))[0]?.needsDecision).toBe(false)

    const queue = await loadQueue(world.db, world.tenantId)
    expect(leadCards(queue)).toHaveLength(0)
    expect(campaignCards(queue)).toHaveLength(0)
  })

  it('hides a clinic card while the lead has a pending draft in an open campaign', async () => {
    world = await makeWorld()
    const lead = await seedLead(world, 'clinic-pending', 'Pending Clinic', 'front@pending.example')
    await ingest(world.db, world.apollo, {
      request_id: 'reply-pending-1',
      items: [{ type: 'reply_received', lead_external_id: 'clinic-pending', reply_text: 'Please send the packet.' }],
    })
    expect((await world.db.select().from(leads).where(eq(leads.id, lead.id)))[0]?.needsDecision).toBe(true)

    const before = await loadQueue(world.db, world.tenantId)
    expect(leadCards(before).map((card) => card.id)).toEqual([lead.id])

    await submitDraft(world, 'clinic-pending', 'batch-pending', 'Here is the packet.', 'draft-pending-1')
    expect((await world.db.select().from(leads).where(eq(leads.id, lead.id)))[0]?.needsDecision).toBe(true)

    const after = await loadQueue(world.db, world.tenantId)
    expect(campaignCards(after)).toHaveLength(1)
    expect(leadCards(after)).toHaveLength(0)
  })

  it('still shows clinic cards for replies, reopened leads, and call-ready or hot leads', async () => {
    world = await makeWorld()
    const replied = await seedLead(world, 'clinic-reply', 'Reply Clinic', 'front@reply.example')
    const reopened = await seedLead(world, 'clinic-reopen', 'Reopen Clinic', 'old@reopen.example')
    const callReady = await seedLead(world, 'clinic-call', 'Call Clinic', 'front@call.example')
    const hot = await seedLead(world, 'clinic-hot', 'Hot Clinic', 'front@hot.example')

    await ingest(world.db, world.apollo, {
      request_id: 'reply-keep-1',
      items: [{ type: 'reply_received', lead_external_id: 'clinic-reply', reply_text: 'Thursday works.' }],
    })
    await ingest(world.db, world.apollo, {
      request_id: 'reopen-keep-1',
      items: [{
        type: 'lead_reopen', external_id: 'clinic-reopen', new_email: 'new@reopen.example',
        old_email: 'old@reopen.example', reason: 'Listed on the contact page', source_url: 'https://reopen.example/contact',
      }],
    })
    await ingest(world.db, world.apollo, {
      request_id: 'call-keep-1',
      items: [{ type: 'status_change', lead_external_id: 'clinic-call', new_status: 'call_ready' }],
    })
    await ingest(world.db, world.apollo, {
      request_id: 'hot-keep-1',
      items: [{ type: 'status_change', lead_external_id: 'clinic-hot', new_status: 'hot_opportunity' }],
    })

    expect((await world.db.select().from(leads).where(eq(leads.id, replied.id)))[0]?.needsDecision).toBe(true)
    expect((await world.db.select().from(leads).where(eq(leads.id, reopened.id)))[0]?.needsDecision).toBe(true)
    expect((await world.db.select().from(leads).where(eq(leads.id, callReady.id)))[0]?.needsDecision).toBe(true)
    expect((await world.db.select().from(leads).where(eq(leads.id, hot.id)))[0]?.needsDecision).toBe(true)

    const queue = await loadQueue(world.db, world.tenantId)
    expect(new Set(leadCards(queue).map((card) => card.id))).toEqual(new Set([replied.id, reopened.id, callReady.id, hot.id]))
  })
})
