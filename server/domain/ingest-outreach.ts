import { and, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { asRecord, DRAFT_ID, id, sha256Hex } from '../lib.ts'
import {
  actionItems,
  blockedAddresses,
  botMessages,
  bots,
  decisions,
  leadEvents,
  leads,
  outreachBatches,
  outreachDrafts,
  socialBatches,
  socialItems,
  tradingSnapshots,
  weeklyReports,
} from '../schema.ts'
import type { Principal } from './access.ts'
import { canBusiness, pickBusiness, touchBot } from './access.ts'
import { ackDecision } from './records.ts'
import type { Outcome, PushNote } from './ingest-types.ts'
import { parseFuture, textField } from './ingest-types.ts'
import { leadExternalId } from './ingest-legacy.ts'
import { closeDraftSendDecisions, outreachBatchLabel, outreachDraftKey } from './legacy-outreach.ts'

const LEAD_STATUSES = new Set(['cold', 'contacted', 'warm', 'reopened', 'call_ready', 'hot_opportunity', 'won', 'lost', 'unsubscribed', 'bounced', 'do_not_contact'])
const PLATFORMS = new Set(['instagram', 'linkedin', 'threads', 'x', 'tiktok'])
const SOCIAL_ACTIONS = new Set(['comment', 'reply', 'connection_request', 'like', 'follow'])

async function outreachOf(db: Db, principal: Principal, event: Record<string, unknown>) {
  return pickBusiness(db, principal, 'outreach', event.business)
}

async function leadByExternal(db: Db, tenantId: string, businessId: string, externalId: string) {
  return (await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.businessId, businessId), eq(leads.externalId, externalId))))[0] ?? null
}

async function addressBlocked(db: Db, tenantId: string, businessId: string, email: string | null | undefined): Promise<boolean> {
  const value = email?.trim().toLowerCase() ?? ''
  if (!value) return false
  const blocked = await db.select().from(blockedAddresses).where(and(
    eq(blockedAddresses.tenantId, tenantId), eq(blockedAddresses.businessId, businessId), eq(blockedAddresses.email, value),
  ))
  return Boolean(blocked[0])
}

export async function outreachDraft(db: Db, principal: Principal, event: Record<string, unknown>, testMode: boolean, now: Date, pushes: PushNote[]): Promise<Outcome> {
  if ('email' in event || 'to' in event) return { kind: 'rejected', error: 'recipient_is_lead_record' }
  const business = await outreachOf(db, principal, event)
  if (!business) return { kind: 'rejected', error: 'business_required' }
  const draftKey = outreachDraftKey(event)
  const externalId = leadExternalId(event)
  if (!DRAFT_ID.test(draftKey)) return { kind: 'rejected', error: 'bad_draft_id' }
  const lead = await leadByExternal(db, principal.tenantId, business.id, externalId)
  if (!lead) return { kind: 'rejected', error: 'unknown_lead', id: draftKey }
  if (!lead.publicEmail) return { kind: 'rejected', error: 'lead_has_no_email', id: draftKey }
  const toEmail = typeof event.to_email === 'string' ? event.to_email.trim().toLowerCase() : ''
  if (toEmail && toEmail !== lead.publicEmail.trim().toLowerCase()) return { kind: 'rejected', error: 'recipient_mismatch', id: draftKey }
  if (await addressBlocked(db, principal.tenantId, business.id, lead.publicEmail) || await addressBlocked(db, principal.tenantId, business.id, toEmail)) {
    return { kind: 'rejected', error: 'blocked_address', id: draftKey }
  }
  const draftText = textField(event.draft_text, 8000)
  if (!draftText) return { kind: 'rejected', error: 'bad_text', id: draftKey }
  const alerts: string[] = []
  const hash = sha256Hex(draftText)
  if (typeof event.draft_hash === 'string' && event.draft_hash) {
    if (event.draft_hash.toLowerCase() !== hash) return { kind: 'rejected', error: 'hash_mismatch', id: draftKey }
  } else alerts.push('hash_computed')
  const batchKey = typeof event.batch_id === 'string' && DRAFT_ID.test(event.batch_id) ? event.batch_id : draftKey
  const batchLabel = outreachBatchLabel(event)
  let batch = (await db.select().from(outreachBatches).where(and(eq(outreachBatches.tenantId, principal.tenantId), eq(outreachBatches.batchKey, batchKey))))[0]
  if (!batch) {
    const batchId = id()
    await db.insert(outreachBatches).values({
      id: batchId, tenantId: principal.tenantId, businessId: business.id, batchKey,
      label: batchLabel ?? 'Outreach', kind: event.kind === 'followup' ? 'followup' : 'outreach', status: 'pending', testMode, createdAt: now,
    })
    batch = (await db.select().from(outreachBatches).where(eq(outreachBatches.id, batchId)))[0]
  } else if (['rejected'].includes(batch.status)) return { kind: 'rejected', error: 'already_decided', id: draftKey }
  if (batchLabel && batch.label !== batchLabel) {
    await db.update(outreachBatches).set({ label: batchLabel }).where(eq(outreachBatches.id, batch.id))
    batch = { ...batch, label: batchLabel }
  }
  const existing = (await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.batchId, batch.id), eq(outreachDrafts.draftKey, draftKey))))[0]
  if (existing && existing.draftHash === hash && ['pending', 'needs_reapproval', 'approved'].includes(existing.status)) {
    return { kind: 'duplicate', id: draftKey, alerts }
  }
  if (existing?.status === 'sent' && existing.draftHash === hash) return { kind: 'duplicate', id: draftKey, alerts }
  const reopenBatch = ['approved', 'partial'].includes(batch.status) || existing?.status === 'approved' || existing?.status === 'sent'
  const status = reopenBatch || existing?.status === 'needs_reapproval' || batch.status === 'needs_reapproval' ? 'needs_reapproval' : 'pending'
  if (existing) {
    await db.update(outreachDrafts).set({ draftText, draftHash: hash, status, approvedHash: null, firstLine: draftText.slice(0, 80), failureReason: null }).where(eq(outreachDrafts.id, existing.id))
    alerts.push('draft_updated')
    await closeDraftSendDecisions(db, principal.tenantId, existing.id, existing.draftKey, batch.id, now)
  } else {
    await db.insert(outreachDrafts).values({
      id: id(), batchId: batch.id, tenantId: principal.tenantId, leadId: lead.id, draftKey, subject: textField(event.subject, 200),
      draftText, draftHash: hash, status: reopenBatch ? 'needs_reapproval' : 'pending', firstLine: draftText.slice(0, 80), createdAt: now,
    })
  }
  if (reopenBatch || batch.status === 'approved') {
    await db.update(outreachBatches).set({ status: 'needs_reapproval' }).where(eq(outreachBatches.id, batch.id))
  }
  await db.update(leads).set({ needsDecision: true, updatedAt: now }).where(eq(leads.id, lead.id))
  await db.insert(leadEvents).values({
    id: id(), tenantId: principal.tenantId, leadId: lead.id, eventType: 'draft_ready',
    summary: textField(event.summary, 280), draftText, draftHash: hash, source: principal.botSlug, createdAt: now,
  })
  await touchBot(db, principal.tenantId, principal.botSlug, 'activity')
  if (!testMode) pushes.push({ tenantId: principal.tenantId, title: business.name, body: 'An outreach batch is waiting for approval.', tag: `batch:${batchKey}`, url: '/approvals' })
  return { kind: 'accepted', id: draftKey, alerts }
}

export async function replyReceived(db: Db, principal: Principal, event: Record<string, unknown>, testMode: boolean, now: Date, pushes: PushNote[]): Promise<Outcome> {
  const business = await outreachOf(db, principal, event)
  if (!business) return { kind: 'rejected', error: 'business_required' }
  const lead = await leadByExternal(db, principal.tenantId, business.id, leadExternalId(event))
  if (!lead) return { kind: 'rejected', error: 'unknown_lead' }
  const reply = textField(event.reply_text, 8000)
  if (!reply) return { kind: 'rejected', error: 'bad_text' }
  const summary = event.summary == null ? null : textField(event.summary, 280)
  if (event.summary != null && !summary) return { kind: 'rejected', error: 'bad_summary' }
  await db.insert(leadEvents).values({ id: id(), tenantId: principal.tenantId, leadId: lead.id, eventType: 'reply_received', replyText: reply, summary, source: principal.botSlug, createdAt: now })
  await db.update(leads).set({ needsDecision: true, lastTouchAt: now, updatedAt: now }).where(eq(leads.id, lead.id))
  await touchBot(db, principal.tenantId, principal.botSlug, 'activity')
  if (!testMode) pushes.push({ tenantId: principal.tenantId, title: business.name, body: 'A clinic replied.', tag: `reply:${lead.id}`, url: '/outreach' })
  return { kind: 'accepted', id: lead.externalId }
}

export async function reopenLead(db: Db, tenantId: string, leadId: string, newEmail: string, reason: string, sourceUrl: string, source: string, now: Date, oldEmail?: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) return { ok: false, error: 'bad_email' }
  if (!reason.trim() || reason.length > 280) return { ok: false, error: 'bad_reason' }
  let url: URL
  try { url = new URL(sourceUrl) } catch { return { ok: false, error: 'bad_source_url' } }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, error: 'bad_source_url' }
  const lead = (await db.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId))))[0]
  if (!lead) return { ok: false, error: 'not_found' }
  const email = newEmail.trim().toLowerCase()
  const blocked = await db.select().from(blockedAddresses).where(and(eq(blockedAddresses.tenantId, tenantId), eq(blockedAddresses.businessId, lead.businessId), eq(blockedAddresses.email, email)))
  if (blocked[0]) return { ok: false, error: 'blocked_address' }
  const previous = lead.publicEmail?.trim().toLowerCase() ?? ''
  const namedOld = typeof oldEmail === 'string' ? oldEmail.trim().toLowerCase() : ''
  if (namedOld && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(namedOld)) return { ok: false, error: 'bad_email' }
  if (namedOld && previous && namedOld !== previous) return { ok: false, error: 'old_email_mismatch' }
  const block = namedOld || previous
  if (block && block !== email) {
    await db.insert(blockedAddresses).values({
      id: id(), tenantId, businessId: lead.businessId, email: block, reason: `Replaced after bounce: ${reason.trim()}`.slice(0, 200),
    }).onConflictDoNothing()
  }
  await db.update(leads).set({ publicEmail: email, status: 'reopened', wasReopened: true, needsDecision: true, updatedAt: now }).where(eq(leads.id, lead.id))
  await db.insert(leadEvents).values({ id: id(), tenantId, leadId, eventType: 'lead_reopened', summary: reason.trim(), note: url.toString(), source, createdAt: now })
  return { ok: true }
}

export async function leadReopened(db: Db, principal: Principal, event: Record<string, unknown>, now: Date): Promise<Outcome> {
  const business = await outreachOf(db, principal, event)
  if (!business) return { kind: 'rejected', error: 'business_required' }
  const externalId = leadExternalId(event)
  const lead = await leadByExternal(db, principal.tenantId, business.id, externalId)
  if (!lead) return { kind: 'rejected', error: 'unknown_lead' }
  const oldEmail = typeof event.old_email === 'string' ? event.old_email : ''
  if (!oldEmail.trim()) return { kind: 'rejected', error: 'bad_email', id: externalId }
  const result = await reopenLead(db, principal.tenantId, lead.id, String(event.new_email ?? ''), String(event.reason ?? ''), String(event.source_url ?? ''), principal.botSlug ?? 'bot', now, oldEmail)
  if (!result.ok) return { kind: 'rejected', error: result.error, id: externalId }
  return { kind: 'accepted', id: externalId }
}

function providedText(event: Record<string, unknown>, key: string, max: number): string | undefined {
  if (!(key in event)) return undefined
  const value = textField(event[key], max)
  if (value == null || value.trim() === '') return undefined
  return value
}

export async function upsertLead(db: Db, principal: Principal, event: Record<string, unknown>, testMode: boolean, now: Date): Promise<Outcome> {
  const business = await outreachOf(db, principal, event)
  if (!business) return { kind: 'rejected', error: 'business_required' }
  const externalId = typeof event.external_id === 'string' ? event.external_id.slice(0, 80) : leadExternalId(event).slice(0, 80)
  const existing = externalId ? await leadByExternal(db, principal.tenantId, business.id, externalId) : null
  const practiceName = providedText(event, 'practice_name', 200) ?? existing?.practiceName ?? null
  if (!externalId || !practiceName) return { kind: 'rejected', error: 'bad_lead' }
  const statusProvided = typeof event.status === 'string' && event.status.trim() !== ''
  const status = statusProvided ? String(event.status) : (existing?.status ?? 'cold')
  if (!LEAD_STATUSES.has(status)) return { kind: 'rejected', error: 'bad_status', id: externalId }
  const emailProvided = 'public_email' in event && typeof event.public_email === 'string' && event.public_email.trim() !== ''
  const email = emailProvided ? String(event.public_email).trim().toLowerCase() : (existing?.publicEmail ?? null)
  if (emailProvided && email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { kind: 'rejected', error: 'bad_email', id: externalId }
  if (emailProvided && email && await addressBlocked(db, principal.tenantId, business.id, email)) return { kind: 'rejected', error: 'blocked_address', id: externalId }
  if (existing) {
    const patch: Partial<typeof leads.$inferInsert> = { updatedAt: now }
    if (providedText(event, 'practice_name', 200)) patch.practiceName = practiceName
    if (statusProvided) patch.status = status
    const city = providedText(event, 'city', 120)
    const territory = providedText(event, 'territory', 120)
    const medicalDirector = providedText(event, 'medical_director', 200)
    const phone = providedText(event, 'phone', 40)
    const website = providedText(event, 'website', 300)
    const contactFormUrl = providedText(event, 'contact_form_url', 300)
    const address = providedText(event, 'address', 300)
    const notes = providedText(event, 'notes', 2000)
    if (city) patch.city = city
    if (territory) patch.territory = territory
    if (medicalDirector) patch.medicalDirector = medicalDirector
    if (emailProvided) patch.publicEmail = email
    if (phone) patch.phone = phone
    if (website) patch.website = website
    if (contactFormUrl) patch.contactFormUrl = contactFormUrl
    if (address) patch.address = address
    if (notes) patch.notes = notes
    await db.update(leads).set(patch).where(eq(leads.id, existing.id))
    await db.insert(leadEvents).values({ id: id(), tenantId: principal.tenantId, leadId: existing.id, eventType: 'lead_updated', source: principal.botSlug, createdAt: now })
    return { kind: 'accepted', id: externalId, alerts: ['lead_updated'] }
  }
  const leadId = id()
  await db.insert(leads).values({
    id: leadId, tenantId: principal.tenantId, businessId: business.id, externalId, practiceName,
    city: providedText(event, 'city', 120) ?? null, territory: providedText(event, 'territory', 120) ?? null, status,
    medicalDirector: providedText(event, 'medical_director', 200) ?? null, publicEmail: email, phone: providedText(event, 'phone', 40) ?? null,
    website: providedText(event, 'website', 300) ?? null, contactFormUrl: providedText(event, 'contact_form_url', 300) ?? null,
    address: providedText(event, 'address', 300) ?? null, notes: providedText(event, 'notes', 2000) ?? null,
    updatedAt: now, testMode, createdAt: now,
  })
  await db.insert(leadEvents).values({ id: id(), tenantId: principal.tenantId, leadId, eventType: 'lead_created', source: principal.botSlug, createdAt: now })
  await touchBot(db, principal.tenantId, principal.botSlug, 'activity')
  return { kind: 'accepted', id: externalId }
}

export async function statusChange(db: Db, principal: Principal, event: Record<string, unknown>, testMode: boolean, now: Date, pushes: PushNote[]): Promise<Outcome> {
  const business = await outreachOf(db, principal, event)
  if (!business) return { kind: 'rejected', error: 'business_required' }
  const externalId = leadExternalId(event)
  const lead = await leadByExternal(db, principal.tenantId, business.id, externalId)
  if (!lead) return { kind: 'rejected', error: 'unknown_lead' }
  const status = typeof event.new_status === 'string' ? event.new_status : ''
  if (!LEAD_STATUSES.has(status)) return { kind: 'rejected', error: 'bad_status', id: externalId }
  const hot = status === 'hot_opportunity' || status === 'call_ready'
  await db.update(leads).set({ status, needsDecision: hot || lead.needsDecision, updatedAt: now }).where(eq(leads.id, lead.id))
  await db.insert(leadEvents).values({ id: id(), tenantId: principal.tenantId, leadId: lead.id, eventType: 'status_change', summary: status, source: principal.botSlug, createdAt: now })
  if (hot && !testMode) pushes.push({ tenantId: principal.tenantId, title: business.name, body: 'A lead is ready for a call.', tag: `lead:${lead.id}`, url: '/approvals' })
  return { kind: 'accepted', id: externalId }
}

export async function emailSent(db: Db, principal: Principal, event: Record<string, unknown>, now: Date): Promise<Outcome> {
  const business = await outreachOf(db, principal, event)
  if (!business) return { kind: 'rejected', error: 'business_required' }
  const externalId = leadExternalId(event)
  const lead = await leadByExternal(db, principal.tenantId, business.id, externalId)
  if (!lead) return { kind: 'rejected', error: 'unknown_lead' }
  const draftKey = typeof event.draft_id === 'string' && event.draft_id.trim() ? event.draft_id.trim() : ''
  const alerts: string[] = []
  let hash: string | null = null
  if (typeof event.body === 'string') hash = sha256Hex(event.body)
  else if (typeof event.body_hash === 'string') hash = event.body_hash.toLowerCase()
  else if (typeof event.draft_hash === 'string') hash = event.draft_hash.toLowerCase()
  const draft = await matchSentDraft(db, principal.tenantId, lead.id, draftKey, hash)
  if (draft) {
    const approved = Boolean(draft.approvedHash && draft.approvedHash === draft.draftHash && draft.status === 'approved')
    if (approved && (!hash || hash === draft.approvedHash)) {
      await db.update(outreachDrafts).set({ status: 'sent', failureReason: null }).where(eq(outreachDrafts.id, draft.id))
    } else {
      const reason = draft.approvedHash ? 'hash_mismatch' : 'unapproved_send'
      await db.update(outreachDrafts).set({ status: 'failed', failureReason: reason }).where(eq(outreachDrafts.id, draft.id))
      alerts.push(reason)
    }
  } else alerts.push('unknown_draft')
  await db.insert(leadEvents).values({
    id: id(), tenantId: principal.tenantId, leadId: lead.id, eventType: 'email_sent',
    summary: textField(event.summary, 280), draftHash: hash, source: principal.botSlug, createdAt: now,
  })
  await db.update(leads).set({ status: lead.status === 'cold' ? 'contacted' : lead.status, lastTouchAt: now, updatedAt: now }).where(eq(leads.id, lead.id))
  await touchBot(db, principal.tenantId, principal.botSlug, 'activity')
  return { kind: 'accepted', id: draft?.draftKey || draftKey || externalId, alerts }
}

async function matchSentDraft(db: Db, tenantId: string, leadId: string, draftKey: string, hash: string | null) {
  if (draftKey) {
    return (await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.tenantId, tenantId), eq(outreachDrafts.draftKey, draftKey))))[0]
  }
  const drafts = await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.tenantId, tenantId), eq(outreachDrafts.leadId, leadId)))
  const approved = drafts.filter((draft) => draft.status === 'approved')
  if (hash) {
    const hashed = approved.find((draft) => draft.approvedHash === hash || draft.draftHash === hash)
    if (hashed) return hashed
  }
  if (approved.length === 1) return approved[0]
  return approved.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
}

export async function socialBatch(db: Db, principal: Principal, event: Record<string, unknown>, testMode: boolean, now: Date, pushes: PushNote[]): Promise<Outcome> {
  const business = await pickBusiness(db, principal, 'social', event.business)
  if (!business) return { kind: 'rejected', error: 'business_required' }
  const batchKey = typeof event.batch_id === 'string' ? event.batch_id : ''
  if (!DRAFT_ID.test(batchKey)) return { kind: 'rejected', error: 'bad_batch_id' }
  if (!Array.isArray(event.items) || event.items.length < 1 || event.items.length > 40) return { kind: 'rejected', error: 'bad_items', id: batchKey }
  const alerts: string[] = []
  const expires = parseFuture(event.expires_at, now, 14)
  if (expires === 'bad') return { kind: 'rejected', error: 'bad_expires_at', id: batchKey }
  const expiresAt = expires === 'missing' ? new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) : expires
  if (expires === 'missing') alerts.push('expires_defaulted')
  const normalized: { itemNo: number; platform: string; action: string; draftText: string | null; draftHash: string | null; extras: Record<string, string | null> }[] = []
  for (const raw of event.items) {
    const item = asRecord(raw)
    if (!item || typeof item.item_no !== 'number') return { kind: 'rejected', error: 'bad_items', id: batchKey }
    if (typeof item.platform !== 'string' || !PLATFORMS.has(item.platform)) return { kind: 'rejected', error: 'bad_platform', id: batchKey }
    if (typeof item.action !== 'string' || !SOCIAL_ACTIONS.has(item.action)) return { kind: 'rejected', error: 'bad_action', id: batchKey }
    const draftText = item.draft_text == null ? null : textField(item.draft_text, 2000)
    if (item.draft_text != null && draftText == null) return { kind: 'rejected', error: 'bad_text', id: batchKey }
    if (item.action !== 'like' && item.action !== 'follow' && !draftText) return { kind: 'rejected', error: 'bad_text', id: batchKey }
    let draftHash: string | null = null
    if (draftText) {
      draftHash = sha256Hex(draftText)
      if (typeof item.draft_hash === 'string' && item.draft_hash.toLowerCase() !== draftHash) return { kind: 'rejected', error: 'hash_mismatch', id: batchKey }
      if (typeof item.draft_hash !== 'string') alerts.push('hash_computed')
    }
    normalized.push({
      itemNo: item.item_no, platform: item.platform, action: item.action, draftText, draftHash,
      extras: {
        handle: textField(item.target_handle, 80), name: textField(item.target_display_name, 120),
        url: textField(item.target_url, 300), context: textField(item.target_context, 500),
        parent: textField(item.parent_comment, 500), note: textField(item.connection_note, 300),
      },
    })
  }
  const existing = (await db.select().from(socialBatches).where(and(eq(socialBatches.tenantId, principal.tenantId), eq(socialBatches.batchKey, batchKey))))[0]
  if (existing && existing.status !== 'pending') return { kind: 'rejected', error: 'already_decided', id: batchKey }
  const batchId = existing?.id ?? id()
  if (!existing) {
    await db.insert(socialBatches).values({ id: batchId, tenantId: principal.tenantId, businessId: business.id, batchKey, label: textField(event.label, 200) ?? 'Social', status: 'pending', expiresAt, testMode, createdAt: now })
  } else {
    await db.delete(socialItems).where(eq(socialItems.batchId, batchId))
    alerts.push('batch_updated')
  }
  for (const item of normalized) {
    await db.insert(socialItems).values({
      id: id(), batchId, tenantId: principal.tenantId, itemNo: item.itemNo, platform: item.platform, action: item.action,
      targetHandle: item.extras.handle, targetDisplayName: item.extras.name, targetUrl: item.extras.url, targetContext: item.extras.context,
      parentComment: item.extras.parent, connectionNote: item.extras.note, draftText: item.draftText, draftHash: item.draftHash,
    })
  }
  await touchBot(db, principal.tenantId, principal.botSlug, 'activity')
  if (!testMode) pushes.push({ tenantId: principal.tenantId, title: business.name, body: 'A social batch is waiting for approval.', tag: `social:${batchKey}`, url: '/approvals' })
  return { kind: 'accepted', id: batchKey, alerts }
}

export async function decisionAck(db: Db, principal: Principal, event: Record<string, unknown>, now: Date): Promise<Outcome> {
  const decisionId = typeof event.decision_id === 'number' ? event.decision_id : Number(event.decision_id)
  if (!Number.isInteger(decisionId)) return { kind: 'rejected', error: 'bad_decision_id' }
  const note = event.note == null ? null : textField(event.note, 500)
  if (event.note != null && (note == null || /[@]|\d{3}[-.\s)]\d{3}/.test(note))) return { kind: 'rejected', error: 'bad_note' }
  const rawStatus = typeof event.status === 'string' ? event.status : typeof event.result === 'string' ? event.result : ''
  if (!rawStatus) return { kind: 'rejected', error: 'bad_status' }
  const result = await ackDecision(db, principal, decisionId, rawStatus, note, now)
  if (result.result === 'duplicate') return { kind: 'duplicate', id: String(decisionId) }
  if (result.result !== 'ok') return { kind: 'rejected', error: result.result === 'bad_status' ? 'bad_status' : result.result, id: String(decisionId) }
  const decision = (await db.select().from(decisions).where(eq(decisions.id, decisionId)))[0]
  if (decision?.entityType === 'action_item' && decision.entityId) {
    await db.update(actionItems).set({ status: decision.ackStatus, statusNote: note }).where(eq(actionItems.id, decision.entityId))
  }
  return { kind: 'accepted', id: String(decisionId), alerts: result.legacy ? ['legacy_status_mapped'] : [] }
}

export async function weeklyReport(db: Db, principal: Principal, event: Record<string, unknown>, testMode: boolean, now: Date): Promise<Outcome> {
  const slug = typeof event.bot === 'string' ? event.bot : typeof event.source === 'string' ? event.source : principal.botSlug
  if (!slug) return { kind: 'rejected', error: 'bad_bot' }
  const bot = (await db.select().from(bots).where(and(eq(bots.tenantId, principal.tenantId), eq(bots.slug, slug))))[0]
  if (!bot) return { kind: 'rejected', error: 'unknown_bot' }
  if (bot.businessId && !canBusiness(principal, bot.businessId)) return { kind: 'rejected', error: 'forbidden' }
  const weekOf = typeof event.week_of === 'string' ? event.week_of : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekOf)) return { kind: 'rejected', error: 'bad_week' }
  const alerts: string[] = []
  let summary = textField(event.summary, 8000)
  if (event.summary != null && summary == null) return { kind: 'rejected', error: 'bad_summary' }
  if (event.summary == null) {
    summary = ''
    alerts.push('summary_defaulted')
  }
  const metrics = metricBag(event.metrics)
  const prev = metricBag(event.prev_metrics ?? {})
  if (metrics === 'bad' || prev === 'bad') return { kind: 'rejected', error: 'bad_metrics' }
  const items = Array.isArray(event.action_items) ? event.action_items : []
  if (items.length > 15) return { kind: 'rejected', error: 'bad_items' }
  if (event.title == null || event.title === '') alerts.push('title_defaulted')
  const upcoming: { at: string; label: string }[] = []
  for (const entry of Array.isArray(event.upcoming) ? event.upcoming : []) {
    const row = asRecord(entry)
    if (!row || typeof row.at !== 'string' || typeof row.label !== 'string') return { kind: 'rejected', error: 'bad_upcoming' }
    upcoming.push({ at: row.at, label: row.label.slice(0, 200) })
  }
  const existing = (await db.select().from(weeklyReports).where(and(eq(weeklyReports.tenantId, principal.tenantId), eq(weeklyReports.botSlug, slug), eq(weeklyReports.weekOf, weekOf))))[0]
  const reportId = existing?.id ?? id()
  if (!existing) {
    await db.insert(weeklyReports).values({
      id: reportId, tenantId: principal.tenantId, businessId: bot.businessId, botSlug: slug, weekOf,
      title: textField(event.title, 200) ?? '', summary: summary ?? '', metrics: metrics ?? {}, prevMetrics: prev ?? {},
      series: Array.isArray(event.metrics_series) ? event.metrics_series as { label: string; points: { date: string; value: number }[] }[] : [],
      upcoming, testMode, createdAt: now,
    })
  } else {
    await db.update(weeklyReports).set({ title: textField(event.title, 200) ?? existing.title, summary: summary ?? '', metrics: metrics ?? {}, prevMetrics: prev ?? {}, upcoming }).where(eq(weeklyReports.id, reportId))
    alerts.push('report_refreshed')
  }
  for (let index = 0; index < items.length; index += 1) {
    const item = asRecord(items[index])
    const text = item && typeof item.text === 'string' ? item.text : item && typeof item.preview_text === 'string' ? item.preview_text : null
    if (!item || text == null || text.length > 2000) return { kind: 'rejected', error: 'bad_items' }
    if (typeof item.text !== 'string' && typeof item.preview_text === 'string') alerts.push('text_from_preview')
    if (item.kind !== 'approve' && item.kind !== 'decide' && item.kind !== 'fyi') return { kind: 'rejected', error: 'bad_items' }
    const itemKey = typeof item.id === 'string' ? item.id.slice(0, 80) : `item-${index + 1}`
    if (typeof item.id !== 'string') alerts.push('item_id_defaulted')
    const current = (await db.select().from(actionItems).where(and(eq(actionItems.reportId, reportId), eq(actionItems.itemKey, itemKey))))[0]
    if (current?.decision) { alerts.push('item_kept'); continue }
    const due = typeof item.due_at === 'string' ? new Date(item.due_at) : null
    if (!current) {
      await db.insert(actionItems).values({
        id: id(), tenantId: principal.tenantId, businessId: bot.businessId, reportId, itemKey, sourceBot: slug, weekOf,
        kind: item.kind, text, options: Array.isArray(item.options) ? item.options as { id: string; label: string }[] : null,
        dueAt: due && !Number.isNaN(due.getTime()) ? due : null,
      })
    } else await db.update(actionItems).set({ text, kind: item.kind }).where(eq(actionItems.id, current.id))
  }
  await touchBot(db, principal.tenantId, slug, 'report')
  return { kind: 'accepted', id: `${slug}:${weekOf}`, alerts }
}

export async function messageAck(db: Db, principal: Principal, event: Record<string, unknown>, now: Date): Promise<Outcome> {
  const messageId = typeof event.message_id === 'string' ? event.message_id : typeof event.id === 'string' ? event.id : typeof event.public_id === 'string' ? event.public_id : ''
  const message = (await db.select().from(botMessages).where(and(eq(botMessages.id, messageId), eq(botMessages.tenantId, principal.tenantId))))[0]
  if (!message) return { kind: 'rejected', error: 'not_found' }
  if (principal.botSlug && message.toBot !== principal.botSlug && !canBusiness(principal, '') && !principal.coordinator && !principal.scopes.includes('coordinator')) {
    return { kind: 'rejected', error: 'forbidden' }
  }
  if (principal.botSlug && message.toBot !== principal.botSlug && !principal.coordinator && !principal.scopes.includes('coordinator')) return { kind: 'rejected', error: 'forbidden' }
  const status = typeof event.status === 'string' ? event.status : ''
  if (!['queued', 'relayed', 'in_progress', 'done', 'failed', 'needs_cody', 'skipped'].includes(status)) return { kind: 'rejected', error: 'bad_status' }
  const reply = event.reply == null ? null : textField(event.reply, 4000)
  if (event.reply != null && reply == null) return { kind: 'rejected', error: 'bad_reply' }
  const note = event.note == null ? null : textField(event.note, 500)
  if (event.note != null && note == null) return { kind: 'rejected', error: 'bad_note' }
  if (message.status === status && message.reply === reply) return { kind: 'duplicate', id: messageId }
  await db.update(botMessages).set({ status, reply, note, updatedAt: now }).where(eq(botMessages.id, message.id))
  await touchBot(db, principal.tenantId, principal.botSlug, 'activity')
  return { kind: 'accepted', id: messageId }
}

export async function tradingSnapshot(db: Db, principal: Principal, event: Record<string, unknown>, now: Date): Promise<Outcome> {
  if (hasOrderKey(event)) return { kind: 'rejected', error: 'paper_only' }
  const business = await pickBusiness(db, principal, 'trading', event.business)
  if (!business) return { kind: 'rejected', error: 'business_required' }
  const payload = { ...event }
  delete payload.type
  delete payload.business
  const existing = (await db.select().from(tradingSnapshots).where(and(eq(tradingSnapshots.tenantId, principal.tenantId), eq(tradingSnapshots.businessId, business.id))))[0]
  if (existing) await db.update(tradingSnapshots).set({ payload, updatedAt: now }).where(eq(tradingSnapshots.id, existing.id))
  else await db.insert(tradingSnapshots).values({ id: id(), tenantId: principal.tenantId, businessId: business.id, payload, updatedAt: now })
  await touchBot(db, principal.tenantId, principal.botSlug, 'activity')
  return { kind: 'accepted' }
}

function hasOrderKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasOrderKey)
  if (!value || typeof value !== 'object') return false
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (['place_order', 'submit_order', 'new_order', 'live_trading'].includes(key)) return true
    if (hasOrderKey(child)) return true
  }
  return false
}

function metricBag(value: unknown): Record<string, import('../schema.ts').WeeklyMetric> | null | 'bad' {
  if (value == null) return null
  const record = asRecord(value)
  if (!record) return 'bad'
  const out: Record<string, import('../schema.ts').WeeklyMetric> = {}
  for (const [key, item] of Object.entries(record)) {
    if (typeof item === 'number' && Number.isFinite(item)) { out[key] = item; continue }
    if (typeof item === 'string' && item.trim() && Number.isFinite(Number(item))) { out[key] = Number(item); continue }
    if (key === 'next_moves' || key === 'nextMoves') {
      const moves = cleanStrings(item)
      if (!moves) return 'bad'
      out.next_moves = moves
      continue
    }
    if (key === 'platforms') {
      const platforms = cleanPlatforms(item)
      if (!platforms) return 'bad'
      out.platforms = platforms
      continue
    }
    if (key === 'monetization') {
      const nested = asRecord(item)
      if (!nested) return 'bad'
      const monetization: Record<string, number> = {}
      for (const [name, child] of Object.entries(nested)) {
        if (typeof child === 'number' && Number.isFinite(child)) monetization[name] = child
        else if (typeof child === 'string' && child.trim() && Number.isFinite(Number(child))) monetization[name] = Number(child)
        else return 'bad'
      }
      out.monetization = monetization
      continue
    }
    return 'bad'
  }
  return out
}

function cleanStrings(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 12) return null
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') return null
    const text = item.trim().slice(0, 240)
    if (!text) return null
    out.push(text)
  }
  return out
}

function cleanPlatforms(value: unknown): { platform: string; handle?: string; followers: number; delta?: number; note?: string }[] | null {
  if (!Array.isArray(value) || value.length > 12) return null
  const out: { platform: string; handle?: string; followers: number; delta?: number; note?: string }[] = []
  for (const item of value) {
    const row = asRecord(item)
    if (!row || typeof row.platform !== 'string' || !row.platform.trim()) return null
    const followers = typeof row.followers === 'number' ? row.followers : Number(row.followers)
    if (!Number.isFinite(followers)) return null
    const platform: { platform: string; handle?: string; followers: number; delta?: number; note?: string } = {
      platform: row.platform.trim().slice(0, 40),
      followers,
    }
    if (typeof row.handle === 'string' && row.handle.trim()) platform.handle = row.handle.trim().slice(0, 80)
    if (typeof row.delta === 'number' && Number.isFinite(row.delta)) platform.delta = row.delta
    if (typeof row.note === 'string' && row.note.trim()) platform.note = row.note.trim().slice(0, 200)
    out.push(platform)
  }
  return out
}
