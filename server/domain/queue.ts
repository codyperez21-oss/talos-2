import { and, eq, gte } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { iso } from '../lib.ts'
import {
  actionItems,
  appointmentProposals,
  businesses,
  clients,
  draftRecipients,
  leads,
  outreachBatches,
  outreachDrafts,
  smsLedger,
  socialBatches,
  socialItems,
  tenants,
  textDrafts,
} from '../schema.ts'
import { DateTime } from 'luxon'

export type QueueCard = {
  id: string
  family: 'text' | 'appointment' | 'social_batch' | 'outreach_batch' | 'action_item' | 'delivery' | 'lead' | 'outreach_failure'
  businessId: string
  businessName: string
  glyph: string
  hue: number
  title: string
  subtitle: string
  createdAt: string
  detail: Record<string, unknown>
}

export type HistoryRow = {
  id: string
  family: string
  title: string
  label: string
  when: string
  businessName: string
}

export async function loadQueue(db: Db, tenantId: string, now = new Date()): Promise<{ cards: QueueCard[]; badge: number; history: HistoryRow[] }> {
  const businessRows = await db.select().from(businesses).where(eq(businesses.tenantId, tenantId))
  const business = new Map(businessRows.map((row) => [row.id, row]))
  const clientRows = await db.select().from(clients).where(eq(clients.tenantId, tenantId))
  const clientName = new Map(clientRows.map((row) => [row.id, row.name]))
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]
  const zone = tenant?.timezone ?? 'America/New_York'
  const cards: QueueCard[] = []

  const drafts = await db.select().from(textDrafts).where(and(eq(textDrafts.tenantId, tenantId), eq(textDrafts.testMode, false)))
  for (const draft of drafts) {
    const biz = business.get(draft.businessId)
    if (!biz) continue
    if (draft.status === 'pending') {
      const names = draft.recipientMode === 'group' ? await groupNames(db, draft.id, clientName) : []
      cards.push({
        id: draft.id, family: 'text', businessId: biz.id, businessName: biz.name, glyph: biz.glyph, hue: biz.hue,
        title: draft.recipientMode === 'group' ? 'Group message' : (clientName.get(draft.clientId ?? '') ?? 'Client'),
        subtitle: draft.purpose?.replaceAll('_', ' ') ?? 'Text',
        createdAt: draft.createdAt.toISOString(),
        detail: {
          draftKey: draft.draftKey, draftText: draft.draftText, draftHash: draft.draftHash, recipientMode: draft.recipientMode,
          groupNames: names, inboundPreview: draft.inboundPreview, purpose: draft.purpose,
          stale: Boolean(draft.expiresAt && draft.expiresAt.getTime() <= now.getTime()),
          expiresAt: iso(draft.expiresAt),
        },
      })
    } else if (draft.sendState === 'queued' || draft.sendState === 'pending_release') {
      const until = draft.sendAfter ?? draft.releaseAt
      const when = until ? DateTime.fromJSDate(until, { zone }).toFormat('h:mm a') : 'the next open hour'
      cards.push({
        id: draft.id, family: 'delivery', businessId: biz.id, businessName: biz.name, glyph: biz.glyph, hue: biz.hue,
        title: clientName.get(draft.clientId ?? '') ?? 'Client',
        subtitle: `Queued until ${when} ET`,
        createdAt: draft.updatedAt.toISOString(),
        detail: { sendState: draft.sendState, sendError: draft.sendError, text: draft.finalText ?? draft.draftText, queued: true, sendAfter: iso(until) },
      })
    } else if (draft.sendState === 'failed' || (draft.sendState === 'sent' && draft.updatedAt.getTime() < now.getTime() - 5 * 60 * 1000)) {
      const ledger = (await db.select().from(smsLedger).where(eq(smsLedger.draftId, draft.id)))
      if (ledger.some((row) => row.dismissedAt)) continue
      if (draft.sendState === 'sent' && ledger.some((row) => row.status === 'delivered')) continue
      cards.push({
        id: draft.id, family: 'delivery', businessId: biz.id, businessName: biz.name, glyph: biz.glyph, hue: biz.hue,
        title: clientName.get(draft.clientId ?? '') ?? 'Client',
        subtitle: draft.sendState === 'failed' ? 'Not confirmed sent' : 'Delivery still open',
        createdAt: draft.updatedAt.toISOString(),
        detail: { sendState: draft.sendState, sendError: draft.sendError, text: draft.finalText, unknown: (draft.sendError ?? '').startsWith('unknown_outcome') },
      })
    }
  }

  const proposals = await db.select().from(appointmentProposals).where(and(eq(appointmentProposals.tenantId, tenantId), eq(appointmentProposals.status, 'pending'), eq(appointmentProposals.testMode, false)))
  for (const proposal of proposals) {
    const biz = business.get(proposal.businessId)
    if (!biz) continue
    cards.push({
      id: proposal.id, family: 'appointment', businessId: biz.id, businessName: biz.name, glyph: biz.glyph, hue: biz.hue,
      title: clientName.get(proposal.clientId) ?? 'Client', subtitle: 'Appointment',
      createdAt: proposal.createdAt.toISOString(),
      detail: {
        startAt: proposal.startAt.toISOString(), endAt: iso(proposal.endAt), location: proposal.location, sessionType: proposal.sessionType,
        sourceSnippet: proposal.sourceSnippet, startKey: proposal.startKey, past: proposal.startAt.getTime() < now.getTime(),
      },
    })
  }

  const batches = await db.select().from(outreachBatches).where(eq(outreachBatches.tenantId, tenantId))
  for (const batch of batches) {
    if (batch.testMode || !['pending', 'partial', 'needs_reapproval'].includes(batch.status)) continue
    const draftsForBatch = await db.select().from(outreachDrafts).where(eq(outreachDrafts.batchId, batch.id))
    const open = draftsForBatch.filter((draft) => draft.status === 'pending' || draft.status === 'needs_reapproval')
    if (!open.length) continue
    const biz = business.get(batch.businessId)
    if (!biz) continue
    const enriched = []
    for (const draft of open) {
      const lead = (await db.select().from(leads).where(eq(leads.id, draft.leadId)))[0]
      enriched.push({ id: draft.id, draftKey: draft.draftKey, draftText: draft.draftText, draftHash: draft.draftHash, practiceName: lead?.practiceName ?? '', city: lead?.city ?? '' })
    }
    cards.push({
      id: batch.id, family: 'outreach_batch', businessId: biz.id, businessName: biz.name, glyph: biz.glyph, hue: biz.hue,
      title: batch.label || 'Outreach', subtitle: `${open.length} drafts`, createdAt: batch.createdAt.toISOString(),
      detail: { kind: batch.kind, drafts: enriched },
    })
  }
  const failedDrafts = await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.tenantId, tenantId), eq(outreachDrafts.status, 'failed')))
  for (const draft of failedDrafts) {
    const batch = batches.find((row) => row.id === draft.batchId)
    const biz = batch ? business.get(batch.businessId) : undefined
    if (!biz || batch?.testMode) continue
    const lead = (await db.select().from(leads).where(eq(leads.id, draft.leadId)))[0]
    cards.push({
      id: draft.id, family: 'outreach_failure', businessId: biz.id, businessName: biz.name, glyph: biz.glyph, hue: biz.hue,
      title: lead?.practiceName ?? 'Clinic', subtitle: draft.failureReason === 'hash_mismatch' ? 'Sent text did not match the approval' : 'Email left without approval',
      createdAt: draft.createdAt.toISOString(), detail: { failureReason: draft.failureReason, draftKey: draft.draftKey },
    })
  }

  const social = await db.select().from(socialBatches).where(eq(socialBatches.tenantId, tenantId))
  for (const batch of social) {
    if (batch.testMode || (batch.status !== 'pending' && batch.status !== 'partial')) continue
    const biz = business.get(batch.businessId)
    if (!biz) continue
    const items = await db.select().from(socialItems).where(eq(socialItems.batchId, batch.id))
    cards.push({
      id: batch.id, family: 'social_batch', businessId: biz.id, businessName: biz.name, glyph: biz.glyph, hue: biz.hue,
      title: batch.label || 'Social', subtitle: `${items.length} items`, createdAt: batch.createdAt.toISOString(),
      detail: {
        expiresAt: iso(batch.expiresAt),
        items: items.map((item) => ({
          itemNo: item.itemNo, platform: item.platform, action: item.action, targetHandle: item.targetHandle,
          draftText: item.draftText, draftHash: item.draftHash, decision: item.decision,
        })),
      },
    })
  }

  const actions = await db.select().from(actionItems).where(eq(actionItems.tenantId, tenantId))
  for (const item of actions) {
    if (item.decision) continue
    const biz = item.businessId ? business.get(item.businessId) : undefined
    cards.push({
      id: item.id, family: 'action_item', businessId: item.businessId ?? '', businessName: biz?.name ?? 'Weekly', glyph: biz?.glyph ?? '✶', hue: biz?.hue ?? 36,
      title: item.text, subtitle: item.sourceBot, createdAt: item.dueAt?.toISOString() ?? new Date().toISOString(),
      detail: { kind: item.kind, options: item.options, weekOf: item.weekOf, source: item.sourceBot },
    })
  }

  const hot = await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.needsDecision, true), eq(leads.testMode, false)))
  for (const lead of hot) {
    const biz = business.get(lead.businessId)
    if (!biz) continue
    cards.push({
      id: lead.id, family: 'lead', businessId: biz.id, businessName: biz.name, glyph: biz.glyph, hue: biz.hue,
      title: lead.practiceName, subtitle: lead.status.replaceAll('_', ' '), createdAt: (lead.lastTouchAt ?? lead.updatedAt).toISOString(),
      detail: { status: lead.status, city: lead.city, externalId: lead.externalId },
    })
  }

  cards.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
  const history = await loadHistory(db, tenantId, since, business, clientName)
  return { cards, badge: cards.length, history }
}

async function groupNames(db: Db, draftId: string, names: Map<string, string>): Promise<string[]> {
  const rows = await db.select().from(draftRecipients).where(eq(draftRecipients.draftId, draftId))
  return rows.sort((a, b) => a.sortOrder - b.sortOrder).map((row) => names.get(row.clientId) ?? 'Client')
}

async function loadHistory(db: Db, tenantId: string, since: Date, business: Map<string, { name: string }>, clientName: Map<string, string>): Promise<HistoryRow[]> {
  const rows: HistoryRow[] = []
  const drafts = await db.select().from(textDrafts).where(and(eq(textDrafts.tenantId, tenantId), gte(textDrafts.updatedAt, since)))
  for (const draft of drafts) {
    if (draft.status === 'pending' && !draft.sendState) continue
    rows.push({
      id: draft.id, family: 'text', title: clientName.get(draft.clientId ?? '') ?? 'Text',
      label: labelForDraft(draft.status, draft.sendState), when: draft.updatedAt.toISOString(),
      businessName: business.get(draft.businessId)?.name ?? '',
    })
  }
  return rows.sort((a, b) => b.when.localeCompare(a.when)).slice(0, 40)
}

function labelForDraft(status: string, sendState: string | null): string {
  if (sendState === 'delivered') return 'Delivered'
  if (sendState === 'sent') return 'Handed to the phone'
  if (sendState === 'failed') return 'Not confirmed sent'
  if (sendState === 'queued' || sendState === 'pending_release') return 'Queued'
  if (status === 'withdrawn') return 'Withdrawn'
  if (status === 'held') return 'Held'
  if (status === 'rejected') return 'Rejected'
  if (status === 'approved') return 'Approved'
  return status
}
