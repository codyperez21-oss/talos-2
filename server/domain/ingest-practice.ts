import { and, eq } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from '../db.ts'
import { DRAFT_ID, containsContact, containsFullName, hasExplicitOffset, id, sha256Hex } from '../lib.ts'
import { appointmentProposals, bots, clients, draftRecipients, practiceSessions, textDrafts } from '../schema.ts'
import type { Principal } from './access.ts'
import { canBusiness, pickBusiness, touchBot } from './access.ts'
import type { Outcome, PushNote } from './ingest-types.ts'
import { parseFuture, textField } from './ingest-types.ts'

export async function rvltnDraft(db: Db, principal: Principal, event: Record<string, unknown>, testMode: boolean, now: Date, pushes: PushNote[]): Promise<Outcome> {
  const alerts: string[] = []
  const draftKey = typeof event.draft_id === 'string' ? event.draft_id : ''
  if (!DRAFT_ID.test(draftKey)) return { kind: 'rejected', error: 'bad_draft_id', id: draftKey || undefined }
  const mode = event.recipient_mode == null ? 'single' : event.recipient_mode
  if (mode !== 'single' && mode !== 'group') return { kind: 'rejected', error: 'bad_recipient_mode', id: draftKey }
  const business = await pickBusiness(db, principal, 'practice', event.business)
  if (!business) return { kind: 'rejected', error: 'business_required', id: draftKey }
  const draftText = textField(event.draft_text, 1600)
  if (!draftText || containsContact(draftText)) return { kind: 'rejected', error: draftText ? 'pii' : 'bad_text', id: draftKey }
  const inbound = event.inbound_preview == null ? null : textField(event.inbound_preview, 280)
  if (event.inbound_preview != null && (inbound == null || containsContact(inbound))) return { kind: 'rejected', error: inbound ? 'pii' : 'bad_preview', id: draftKey }
  const threadRef = textField(event.thread_ref, 200)
  if (!threadRef) return { kind: 'rejected', error: 'bad_thread_ref', id: draftKey }
  let purpose: string | null = null
  if (typeof event.purpose === 'string' && event.purpose) {
    const normalized = event.purpose.trim().toLowerCase()
    if (normalized !== event.purpose) alerts.push('purpose_normalized')
    if (!/^[a-z0-9_]{1,40}$/.test(normalized)) return { kind: 'rejected', error: 'bad_purpose', id: draftKey }
    purpose = normalized
  }
  const expires = parseFuture(event.expires_at, now, 7)
  if (expires === 'bad') return { kind: 'rejected', error: 'bad_expires_at', id: draftKey }
  const expiresAt = expires === 'missing' ? new Date(now.getTime() + 24 * 60 * 60 * 1000) : expires
  if (expires === 'missing') alerts.push('expires_defaulted')

  let clientId: string | null = null
  const groupIds: string[] = []
  if (mode === 'single') {
    if (event.client_ids != null) return { kind: 'rejected', error: 'client_ids_forbidden', id: draftKey }
    if (typeof event.client_id !== 'string') return { kind: 'rejected', error: 'bad_client', id: draftKey }
    const found = await db.select().from(clients).where(and(eq(clients.id, event.client_id), eq(clients.tenantId, principal.tenantId), eq(clients.businessId, business.id)))
    if (!found[0]) return { kind: 'rejected', error: 'unknown_client', id: draftKey }
    if (containsFullName(draftText, found[0].name)) return { kind: 'rejected', error: 'pii_name', id: draftKey }
    clientId = found[0].id
  } else {
    if (event.client_id != null) return { kind: 'rejected', error: 'client_id_forbidden', id: draftKey }
    if (!Array.isArray(event.client_ids)) return { kind: 'rejected', error: 'bad_client_ids', id: draftKey }
    const unique = [...new Set(event.client_ids.filter((item): item is string => typeof item === 'string'))]
    if (unique.length < 2 || unique.length > 10 || unique.length !== event.client_ids.length) return { kind: 'rejected', error: 'bad_client_ids', id: draftKey }
    for (const clientKey of unique) {
      const found = await db.select().from(clients).where(and(eq(clients.id, clientKey), eq(clients.tenantId, principal.tenantId), eq(clients.businessId, business.id)))
      if (!found[0]) return { kind: 'rejected', error: 'unknown_client', id: draftKey }
      if (containsFullName(draftText, found[0].name)) return { kind: 'rejected', error: 'pii_name', id: draftKey }
      groupIds.push(found[0].id)
    }
  }

  let text = draftText
  if (purpose === 'day_after_checkin' && clientId) {
    const completed = await db.select().from(practiceSessions).where(and(eq(practiceSessions.clientId, clientId), eq(practiceSessions.status, 'completed')))
    const review = business.config?.review_line
    if (completed.length <= 1 && review && !text.includes(review)) {
      text = `${text}\n\n${review}`
      alerts.push('review_line_appended')
    }
  }
  const hash = sha256Hex(text)
  if (typeof event.draft_hash === 'string' && event.draft_hash) {
    if (event.draft_hash.toLowerCase() !== hash) return { kind: 'rejected', error: 'hash_mismatch', id: draftKey }
    if (event.draft_hash !== event.draft_hash.toLowerCase()) alerts.push('hash_normalized')
  } else alerts.push('hash_computed')

  const hidden = testMode || draftKey.startsWith('Test')
  const existing = await db.select().from(textDrafts).where(and(eq(textDrafts.tenantId, principal.tenantId), eq(textDrafts.draftKey, draftKey)))
  if (existing[0]) {
    if (existing[0].status !== 'pending') return { kind: 'rejected', error: 'already_decided', id: draftKey }
    if (existing[0].draftHash === hash && existing[0].draftText === text) return { kind: 'duplicate', id: draftKey, alerts }
    await db.update(textDrafts).set({ draftText: text, draftHash: hash, purpose, threadRef, inboundPreview: inbound, expiresAt, updatedAt: now }).where(eq(textDrafts.id, existing[0].id))
    alerts.push('draft_updated')
    return { kind: 'accepted', id: draftKey, alerts }
  }
  const draftId = id()
  await db.insert(textDrafts).values({
    id: draftId, tenantId: principal.tenantId, businessId: business.id, draftKey, clientId, recipientMode: mode,
    purpose, threadRef, draftText: text, draftHash: hash, status: 'pending', expiresAt, inboundPreview: inbound,
    testMode: hidden, createdAt: now, updatedAt: now,
  })
  for (let index = 0; index < groupIds.length; index += 1) {
    await db.insert(draftRecipients).values({ draftId, clientId: groupIds[index], sortOrder: index })
  }
  await touchBot(db, principal.tenantId, principal.botSlug, 'activity')
  if (!hidden) pushes.push({ tenantId: principal.tenantId, title: business.name, body: 'A text is waiting for approval.', tag: `text:${draftKey}`, url: '/approvals' })
  return { kind: 'accepted', id: draftKey, alerts }
}

export async function withdrawDraft(db: Db, principal: Principal, event: Record<string, unknown>): Promise<Outcome> {
  const draftKey = typeof event.draft_id === 'string' ? event.draft_id : ''
  if (!DRAFT_ID.test(draftKey)) return { kind: 'rejected', error: 'bad_draft_id' }
  const reason = textField(event.reason, 200)
  if (!reason || containsContact(reason)) return { kind: 'rejected', error: 'bad_reason', id: draftKey }
  if (event.card_kind != null && event.card_kind !== 'rvltn_text_draft') return { kind: 'rejected', error: 'bad_card_kind', id: draftKey }
  const source = typeof event.source === 'string' ? event.source : ''
  const bot = await db.select().from(bots).where(and(eq(bots.tenantId, principal.tenantId), eq(bots.slug, source)))
  if (!bot[0]) return { kind: 'rejected', error: 'bad_source', id: draftKey }
  const draft = (await db.select().from(textDrafts).where(and(eq(textDrafts.tenantId, principal.tenantId), eq(textDrafts.draftKey, draftKey))))[0]
  if (!draft) return { kind: 'rejected', error: 'not_found', id: draftKey }
  if (!canBusiness(principal, draft.businessId)) return { kind: 'rejected', error: 'forbidden', id: draftKey }
  if (draft.status === 'withdrawn') return { kind: 'duplicate', id: draftKey }
  if (draft.status !== 'pending' || draft.sendState) return { kind: 'rejected', error: 'not_pending', id: draftKey }
  await db.update(textDrafts).set({ status: 'withdrawn', withdrawnBy: source, withdrawReason: reason, updatedAt: new Date() }).where(eq(textDrafts.id, draft.id))
  return { kind: 'accepted', id: draftKey }
}

export async function proposeAppointment(db: Db, principal: Principal, event: Record<string, unknown>, testMode: boolean, now: Date, pushes: PushNote[]): Promise<Outcome> {
  const proposalKey = typeof event.proposal_id === 'string' ? event.proposal_id : ''
  if (!DRAFT_ID.test(proposalKey)) return { kind: 'rejected', error: 'bad_proposal_id' }
  const business = await pickBusiness(db, principal, 'practice', event.business)
  if (!business) return { kind: 'rejected', error: 'business_required', id: proposalKey }
  if (typeof event.client_id !== 'string') return { kind: 'rejected', error: 'bad_client', id: proposalKey }
  const client = (await db.select().from(clients).where(and(eq(clients.id, event.client_id), eq(clients.businessId, business.id))))[0]
  if (!client) return { kind: 'rejected', error: 'unknown_client', id: proposalKey }
  if (typeof event.start !== 'string' || !hasExplicitOffset(event.start)) return { kind: 'rejected', error: 'bad_start', id: proposalKey }
  const start = DateTime.fromISO(event.start, { setZone: true })
  if (!start.isValid || start.toMillis() < now.getTime() - 60 * 60 * 1000) return { kind: 'rejected', error: 'bad_start', id: proposalKey }
  let end: Date | null = null
  if (event.end != null) {
    if (typeof event.end !== 'string' || !hasExplicitOffset(event.end)) return { kind: 'rejected', error: 'bad_end', id: proposalKey }
    const parsed = DateTime.fromISO(event.end, { setZone: true })
    if (!parsed.isValid || parsed.toMillis() <= start.toMillis() || parsed.toMillis() - start.toMillis() > 8 * 60 * 60 * 1000) return { kind: 'rejected', error: 'bad_end', id: proposalKey }
    end = parsed.toUTC().toJSDate()
  }
  let location = event.location == null || event.location === '' ? null : textField(event.location, 200)
  if (event.location != null && event.location !== '' && location == null) return { kind: 'rejected', error: 'bad_location', id: proposalKey }
  if (location && containsContact(location)) return { kind: 'rejected', error: 'pii', id: proposalKey }
  if (!location && (event.session_type === 'recovery' || client.clientType === 'recovery')) location = client.address
  let sessionType: string | null = null
  if (event.session_type != null) {
    if (event.session_type !== 'training' && event.session_type !== 'recovery') return { kind: 'rejected', error: 'bad_type', id: proposalKey }
    sessionType = event.session_type
  } else if (client.clientType === 'training' || client.clientType === 'recovery') sessionType = client.clientType
  const snippet = event.source_snippet == null ? null : textField(event.source_snippet, 280)
  if (event.source_snippet != null && (snippet == null || containsContact(snippet))) return { kind: 'rejected', error: snippet ? 'pii' : 'bad_snippet', id: proposalKey }
  const startKey = sha256Hex(event.start.trim())
  const existing = (await db.select().from(appointmentProposals).where(and(eq(appointmentProposals.tenantId, principal.tenantId), eq(appointmentProposals.proposalKey, proposalKey))))[0]
  if (existing) {
    if (existing.status !== 'pending') return { kind: 'rejected', error: 'already_decided', id: proposalKey }
    if (existing.startKey === startKey) return { kind: 'duplicate', id: proposalKey }
    await db.update(appointmentProposals).set({ startAt: start.toUTC().toJSDate(), endAt: end, location, sessionType, sourceSnippet: snippet, startKey }).where(eq(appointmentProposals.id, existing.id))
    return { kind: 'accepted', id: proposalKey, alerts: ['proposal_updated'] }
  }
  await db.insert(appointmentProposals).values({
    id: id(), tenantId: principal.tenantId, businessId: business.id, proposalKey, clientId: client.id,
    startAt: start.toUTC().toJSDate(), endAt: end, location, sessionType, sourceSnippet: snippet, startKey, status: 'pending', testMode, createdAt: now,
  })
  await touchBot(db, principal.tenantId, principal.botSlug, 'activity')
  if (!testMode) pushes.push({ tenantId: principal.tenantId, title: business.name, body: 'An appointment is waiting for approval.', tag: `appt:${proposalKey}`, url: '/approvals' })
  return { kind: 'accepted', id: proposalKey }
}
