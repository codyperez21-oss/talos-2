import { and, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { DRAFT_ID, sha256Hex } from '../lib.ts'
import { blockedAddresses, decisions, leads, outreachBatches, outreachDrafts } from '../schema.ts'
import type { Principal } from './access.ts'
import { botForBusiness } from './access.ts'
import { recordDecision } from './records.ts'
import { leadExternalId } from './ingest-legacy.ts'

export const SENDABLE_OUTREACH = new Set(['approve_outreach', 'send_followup'])
const HOLD_LEAD_STATUSES = new Set(['unsubscribed', 'bounced', 'do_not_contact'])

export function outreachSendKind(batchKind: string | null | undefined): 'send_followup' | 'approve_outreach' {
  return batchKind === 'followup' ? 'send_followup' : 'approve_outreach'
}

export function outreachDraftKey(event: Record<string, unknown>): string {
  if (typeof event.draft_id === 'string' && event.draft_id.trim()) return event.draft_id.trim()
  const externalId = leadExternalId(event)
  if (!externalId) return ''
  if (DRAFT_ID.test(externalId)) return externalId
  return `d_${sha256Hex(externalId).slice(0, 40)}`
}

export function outreachBatchLabel(event: Record<string, unknown>): string | null {
  if (typeof event.batch_label === 'string' && event.batch_label.trim()) return event.batch_label.trim().slice(0, 200)
  if (typeof event.label === 'string' && event.label.trim()) return event.label.trim().slice(0, 200)
  return null
}

export async function closeDraftSendDecisions(db: Db, tenantId: string, draftId: string, draftKey: string, batchId: string, now: Date): Promise<void> {
  const rows = await db.select().from(decisions).where(and(eq(decisions.tenantId, tenantId), eq(decisions.status, 'open')))
  for (const row of rows) {
    const payload = row.payload ?? {}
    const nested = Array.isArray(payload.drafts) ? payload.drafts as { draft_id?: string }[] : []
    const matchesDraft = (row.entityType === 'outreach_draft' && row.entityId === draftId)
      || payload.draft_id === draftKey
      || nested.some((item) => item.draft_id === draftKey)
    const matchesBatch = row.entityType === 'outreach_batch' && row.entityId === batchId && payload.decision === 'approve'
    if (!matchesDraft && !matchesBatch) continue
    await db.update(decisions).set({
      status: 'acked', ackedAt: now, ackStatus: 'skipped', ackNote: 'draft_changed',
    }).where(and(eq(decisions.id, row.id), eq(decisions.tenantId, tenantId)))
  }
}

export async function recordClinicSendDecision(db: Db, input: {
  tenantId: string
  businessId: string
  botSlug: string | null
  draft: typeof outreachDrafts.$inferSelect
  lead: typeof leads.$inferSelect
  batch: typeof outreachBatches.$inferSelect
  note: string | null
  now: Date
  testMode?: boolean
}): Promise<number> {
  const kind = outreachSendKind(input.batch.kind)
  return recordDecision(db, {
    range: 'outreach',
    tenantId: input.tenantId,
    businessId: input.businessId,
    botSlug: input.botSlug,
    kind,
    entityType: 'outreach_draft',
    entityId: input.draft.id,
    testMode: input.testMode,
    payload: {
      lead_id: input.lead.externalId,
      lead_external_id: input.lead.externalId,
      batch_id: input.batch.batchKey,
      draft_id: input.draft.draftKey,
      draft_hash: input.draft.approvedHash ?? input.draft.draftHash,
      draft_text: input.draft.draftText,
      decision: kind,
      note: input.note,
      decided_at: input.now.toISOString(),
    },
  })
}

async function addressBlocked(db: Db, tenantId: string, businessId: string, email: string | null | undefined): Promise<boolean> {
  const value = email?.trim().toLowerCase() ?? ''
  if (!value) return false
  const blocked = await db.select().from(blockedAddresses).where(and(
    eq(blockedAddresses.tenantId, tenantId), eq(blockedAddresses.businessId, businessId), eq(blockedAddresses.email, value),
  ))
  return Boolean(blocked[0])
}

export async function clinicSendStillValid(db: Db, draft: typeof outreachDrafts.$inferSelect, lead: typeof leads.$inferSelect | undefined): Promise<boolean> {
  if (!lead) return false
  if (draft.status !== 'approved') return false
  if (!draft.approvedHash || draft.approvedHash !== draft.draftHash) return false
  if (HOLD_LEAD_STATUSES.has(lead.status)) return false
  if (await addressBlocked(db, draft.tenantId, lead.businessId, lead.publicEmail)) return false
  return true
}

export async function materializeClinicDecisions(db: Db, principal: Principal, rows: (typeof decisions.$inferSelect)[]): Promise<void> {
  for (const row of rows) {
    if (row.kind !== 'outreach_batch' || row.status !== 'open') continue
    const payload = row.payload ?? {}
    if (payload.decision !== 'approve' || !Array.isArray(payload.drafts)) continue
    const batch = row.entityId
      ? (await db.select().from(outreachBatches).where(and(eq(outreachBatches.id, row.entityId), eq(outreachBatches.tenantId, principal.tenantId))))[0]
      : undefined
    if (!batch) continue
    const drafts = await db.select().from(outreachDrafts).where(eq(outreachDrafts.batchId, batch.id))
    for (const item of payload.drafts as { draft_id?: string }[]) {
      const draft = drafts.find((entry) => entry.draftKey === item.draft_id)
      if (!draft) continue
      const lead = (await db.select().from(leads).where(eq(leads.id, draft.leadId)))[0]
      if (!lead || !(await clinicSendStillValid(db, draft, lead))) continue
      const open = (await db.select().from(decisions).where(and(
        eq(decisions.tenantId, principal.tenantId),
        eq(decisions.status, 'open'),
        eq(decisions.entityType, 'outreach_draft'),
        eq(decisions.entityId, draft.id),
      )))[0]
      if (open) continue
      await recordClinicSendDecision(db, {
        tenantId: principal.tenantId,
        businessId: batch.businessId,
        botSlug: row.botSlug ?? await botForBusiness(db, principal.tenantId, batch.businessId),
        draft, lead, batch, note: typeof payload.note === 'string' ? payload.note : null, now: new Date(), testMode: row.testMode,
      })
    }
  }
}

export async function presentOutreachDecision(
  db: Db,
  row: typeof decisions.$inferSelect,
): Promise<Record<string, unknown> | null> {
  const payload = row.payload ?? {}
  if (row.kind === 'outreach_batch' && payload.decision === 'approve' && Array.isArray(payload.drafts)) return null
  const sendable = SENDABLE_OUTREACH.has(row.kind) || payload.decision === 'approve' || payload.decision === 'approve_outreach' || payload.decision === 'send_followup'
  if (!sendable) {
    return {
      ...payload,
      decision_id: row.id,
      kind: row.kind,
      decision: typeof payload.decision === 'string' ? payload.decision : row.kind,
      status: row.status,
    }
  }
  const draft = row.entityType === 'outreach_draft' && row.entityId
    ? (await db.select().from(outreachDrafts).where(eq(outreachDrafts.id, row.entityId)))[0]
    : typeof payload.draft_id === 'string'
      ? (await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.tenantId, row.tenantId), eq(outreachDrafts.draftKey, payload.draft_id))))[0]
      : undefined
  if (!draft) {
    return {
      ...payload,
      decision_id: row.id,
      kind: row.kind,
      decision: typeof payload.decision === 'string' ? payload.decision : row.kind,
      status: row.status,
    }
  }
  const lead = (await db.select().from(leads).where(eq(leads.id, draft.leadId)))[0]
  const batch = (await db.select().from(outreachBatches).where(eq(outreachBatches.id, draft.batchId)))[0]
  if (!batch || !(await clinicSendStillValid(db, draft, lead))) return null
  const kind = outreachSendKind(batch.kind)
  return {
    decision_id: row.id,
    kind,
    decision: kind,
    lead_id: lead!.externalId,
    lead_external_id: lead!.externalId,
    batch_id: batch.batchKey,
    draft_id: draft.draftKey,
    draft_hash: draft.approvedHash,
    draft_text: draft.draftText,
    status: row.status,
  }
}
