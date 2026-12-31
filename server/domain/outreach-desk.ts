import { and, desc, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { containsContact, id } from '../lib.ts'
import { blockedAddresses, leadEvents, leads, outreachBatches, outreachDrafts } from '../schema.ts'
import { botForBusiness } from './access.ts'
import { decide } from './approvals.ts'
import { audit, recordDecision } from './records.ts'
import { recordClinicSendDecision } from './legacy-outreach.ts'

const ACTIONS = new Set(['approve', 'hold', 'skip', 'won', 'lost', 'dnc', 'note', 'call_ready', 'mark_call_ready'])

function cleanNote(note: unknown, max = 280): { value: string | null; error?: string } {
  if (note == null || note === '') return { value: null }
  if (typeof note !== 'string') return { value: null, error: 'bad_text' }
  const value = note.trim()
  if (!value) return { value: null }
  if (value.length > max) return { value: null, error: 'bad_text' }
  return { value }
}

export async function leadDetail(db: Db, tenantId: string, leadId: string) {
  const lead = (await db.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId))))[0]
  if (!lead || lead.testMode) return null
  const events = await db.select().from(leadEvents).where(and(eq(leadEvents.tenantId, tenantId), eq(leadEvents.leadId, lead.id))).orderBy(desc(leadEvents.createdAt))
  const drafts = await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.tenantId, tenantId), eq(outreachDrafts.leadId, lead.id))).orderBy(desc(outreachDrafts.createdAt))
  const blocked = lead.publicEmail
    ? await db.select().from(blockedAddresses).where(and(eq(blockedAddresses.tenantId, tenantId), eq(blockedAddresses.businessId, lead.businessId), eq(blockedAddresses.email, lead.publicEmail)))
    : []
  const open = drafts.find((draft) => draft.status === 'pending' || draft.status === 'needs_reapproval') ?? null
  return {
    lead: {
      id: lead.id,
      practiceName: lead.practiceName,
      contactName: lead.medicalDirector,
      email: lead.publicEmail,
      phone: lead.phone,
      city: lead.city,
      region: lead.territory || lead.city,
      status: lead.status,
      sourceUrl: lead.website || lead.contactFormUrl,
      website: lead.website,
      contactFormUrl: lead.contactFormUrl,
      address: lead.address,
      notes: lead.notes,
      needsDecision: lead.needsDecision,
      wasReopened: lead.wasReopened,
      blocked: Boolean(blocked[0]),
      blockedId: blocked[0]?.id ?? null,
    },
    draft: open ? { id: open.id, subject: open.subject, text: open.draftText, hash: open.draftHash, status: open.status, batchId: open.batchId } : null,
    events: events.map((event) => ({
      id: event.id,
      eventType: event.eventType,
      summary: event.summary,
      note: event.note,
      replyText: event.replyText,
      source: event.source,
      createdAt: event.createdAt.toISOString(),
    })),
  }
}

async function logEvent(db: Db, tenantId: string, leadId: string, eventType: string, summary: string, note: string | null, now: Date) {
  await db.insert(leadEvents).values({ id: id(), tenantId, leadId, eventType, summary, note, source: 'operator', createdAt: now })
}

export async function actOnLead(
  db: Db,
  input: { tenantId: string; userId: string; leadId: string; action: string; note?: unknown; draftId?: unknown; seen?: unknown },
  now = new Date(),
) {
  if (!ACTIONS.has(input.action)) return { ok: false as const, error: 'bad_action' }
  const lead = (await db.select().from(leads).where(and(eq(leads.id, input.leadId), eq(leads.tenantId, input.tenantId))))[0]
  if (!lead || lead.testMode) return { ok: false as const, error: 'not_found' }
  const note = cleanNote(input.note)
  if (note.error) return { ok: false as const, error: note.error }

  if (input.action === 'note') {
    if (!note.value) return { ok: false as const, error: 'note_required' }
    const nextNotes = [lead.notes, note.value].filter(Boolean).join('\n').slice(0, 2000)
    await db.update(leads).set({ notes: nextNotes, updatedAt: now }).where(eq(leads.id, lead.id))
    await logEvent(db, input.tenantId, lead.id, 'note', note.value, null, now)
    return { ok: true as const }
  }

  if (input.action === 'approve') {
    const draftId = typeof input.draftId === 'string' ? input.draftId : ''
    const seen = typeof input.seen === 'string' ? input.seen : ''
    const draft = draftId
      ? (await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.id, draftId), eq(outreachDrafts.tenantId, input.tenantId), eq(outreachDrafts.leadId, lead.id))))[0]
      : undefined
    if (!draft || (draft.status !== 'pending' && draft.status !== 'needs_reapproval')) return { ok: false as const, error: 'no_draft' }
    if (!seen || seen !== draft.draftHash) return { ok: false as const, error: 'stale' }
    await db.update(outreachDrafts).set({ status: 'approved', approvedHash: draft.draftHash, failureReason: null }).where(eq(outreachDrafts.id, draft.id))
    await db.update(leads).set({ needsDecision: false, updatedAt: now }).where(eq(leads.id, lead.id))
    await refreshBatch(db, draft.batchId, now)
    const batch = (await db.select().from(outreachBatches).where(eq(outreachBatches.id, draft.batchId)))[0]
    if (!batch) return { ok: false as const, error: 'not_found' }
    const decisionId = await recordClinicSendDecision(db, {
      tenantId: input.tenantId, businessId: lead.businessId, botSlug: await botForBusiness(db, input.tenantId, lead.businessId),
      draft: { ...draft, status: 'approved', approvedHash: draft.draftHash }, lead, batch, note: note.value, now,
    })
    await logEvent(db, input.tenantId, lead.id, 'decision', 'approve', note.value, now)
    await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.record', entityType: 'outreach_draft', entityId: draft.id, meta: { decision_id: decisionId } })
    return { ok: true as const, recorded: true, decision_id: decisionId }
  }

  const mapped = input.action === 'won' ? 'mark_won' : input.action === 'lost' ? 'mark_lost' : input.action === 'dnc' ? 'do_not_contact' : input.action === 'call_ready' || input.action === 'mark_call_ready' ? 'mark_call_ready' : input.action
  const result = await decide(db, {
    tenantId: input.tenantId,
    userId: input.userId,
    family: 'lead',
    id: lead.id,
    action: mapped,
    note: note.value && !containsContact(note.value) ? note.value : null,
  }, now)
  if (!result.ok) return result
  if (note.value && containsContact(note.value)) {
    const latest = (await db.select().from(leadEvents).where(and(eq(leadEvents.leadId, lead.id), eq(leadEvents.eventType, 'decision'))).orderBy(desc(leadEvents.createdAt)))[0]
    if (latest) await db.update(leadEvents).set({ note: note.value }).where(eq(leadEvents.id, latest.id))
  }
  if (input.action === 'dnc' && lead.publicEmail) {
    await db.insert(blockedAddresses).values({
      id: id(), tenantId: input.tenantId, businessId: lead.businessId, email: lead.publicEmail, reason: 'Marked do not contact',
    }).onConflictDoNothing()
  }
  return { ok: true as const, recorded: true, decision_id: result.decision_id }
}

async function refreshBatch(db: Db, batchId: string, now: Date) {
  const batch = (await db.select().from(outreachBatches).where(eq(outreachBatches.id, batchId)))[0]
  if (!batch) return
  const drafts = await db.select().from(outreachDrafts).where(eq(outreachDrafts.batchId, batchId))
  const pending = drafts.filter((draft) => draft.status === 'pending' || draft.status === 'needs_reapproval')
  const approved = drafts.filter((draft) => draft.status === 'approved' || draft.status === 'sent')
  const status = pending.length ? (approved.length || drafts.some((draft) => draft.status === 'skipped') ? 'partial' : batch.status) : approved.length ? 'approved' : 'rejected'
  await db.update(outreachBatches).set({ status, decidedAt: pending.length ? batch.decidedAt : now }).where(eq(outreachBatches.id, batchId))
}

export async function removeDraft(db: Db, tenantId: string, userId: string, draftId: string, now = new Date()) {
  const draft = (await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.id, draftId), eq(outreachDrafts.tenantId, tenantId))))[0]
  if (!draft) return { ok: false as const, error: 'not_found' }
  if (draft.status === 'approved' || draft.status === 'sent') return { ok: false as const, error: 'already_decided' }
  await db.update(outreachDrafts).set({ status: 'skipped', failureReason: 'Removed from the batch' }).where(eq(outreachDrafts.id, draft.id))
  await refreshBatch(db, draft.batchId, now)
  await logEvent(db, tenantId, draft.leadId, 'decision', 'removed_from_batch', null, now)
  await audit(db, { tenantId, actorType: 'user', actorId: userId, action: 'outreach.remove', entityType: 'outreach_draft', entityId: draft.id, meta: null })
  return { ok: true as const }
}

export async function redraftDraft(db: Db, tenantId: string, userId: string, draftId: string, note: unknown, now = new Date()) {
  const cleaned = cleanNote(note, 280)
  if (cleaned.error) return { ok: false as const, error: cleaned.error }
  if (!cleaned.value) return { ok: false as const, error: 'note_required' }
  const draft = (await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.id, draftId), eq(outreachDrafts.tenantId, tenantId))))[0]
  if (!draft) return { ok: false as const, error: 'not_found' }
  if (draft.status === 'approved' || draft.status === 'sent') return { ok: false as const, error: 'already_decided' }
  const stored = cleaned.value.startsWith('REDRAFT:') ? cleaned.value : `REDRAFT: ${cleaned.value}`
  await db.update(outreachDrafts).set({ status: 'needs_reapproval', failureReason: stored }).where(eq(outreachDrafts.id, draft.id))
  await db.update(outreachBatches).set({ status: 'needs_reapproval', decisionNote: stored }).where(eq(outreachBatches.id, draft.batchId))
  await db.update(leads).set({ needsDecision: true, updatedAt: now }).where(eq(leads.id, draft.leadId))
  const lead = (await db.select().from(leads).where(eq(leads.id, draft.leadId)))[0]
  if (lead) {
    await recordDecision(db, {
      range: 'outreach', tenantId, businessId: lead.businessId, botSlug: await botForBusiness(db, tenantId, lead.businessId),
      kind: 'outreach_batch', entityType: 'outreach_draft', entityId: draft.id,
      payload: { draft_id: draft.draftKey, lead_external_id: lead.externalId, decision: 'redraft', note: stored, decided_at: now.toISOString() },
    })
  }
  await logEvent(db, tenantId, draft.leadId, 'decision', 'redraft', stored, now)
  await audit(db, { tenantId, actorType: 'user', actorId: userId, action: 'outreach.redraft', entityType: 'outreach_draft', entityId: draft.id, meta: null })
  return { ok: true as const }
}
