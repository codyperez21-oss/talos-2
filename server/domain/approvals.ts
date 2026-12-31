import { and, eq, inArray } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from '../db.ts'
import { addMs, containsContact, hasExplicitOffset, id, sha256Hex } from '../lib.ts'
import {
  actionItems,
  appointmentProposals,
  clients,
  decisions,
  draftRecipients,
  leadEvents,
  leads,
  outreachBatches,
  outreachDrafts,
  practiceSessions,
  smsLedger,
  socialBatches,
  socialItems,
  tenants,
  textDrafts,
} from '../schema.ts'
import { botForBusiness, coordinatorSlug } from './access.ts'
import { audit, recordDecision } from './records.ts'
import { recordClinicSendDecision } from './legacy-outreach.ts'

export type DecideInput = {
  tenantId: string
  userId: string
  family: string
  id: string
  action: string
  text?: string | null
  note?: string | null
  seen?: string | null
  seenMap?: Record<string, string> | null
  confirm?: boolean
  start?: string | null
  end?: string | null
  location?: string | null
  type?: string | null
  optionId?: string | null
  comment?: string | null
  items?: { item_no: number; decision: string; text?: string | null }[] | null
}

export type CalendarHandoff = {
  sessionId: string
  proposalId: string
  clientId: string
  clientName: string
  start: string
  end: string
  sessionType: string
  location: string | null
}

export type DecideOk = {
  ok: true
  recorded: true
  undo_until: string | null
  send_state: string | null
  decision_id: number | null
  skipped?: { id: string; reason: string }[]
  new_unreviewed?: number
  calendar?: CalendarHandoff | null
}

export type DecideResult = DecideOk | { ok: false; error: string }

const fail = (error: string): DecideResult => ({ ok: false, error })

function cleanNote(note: string | null | undefined, max = 1000): { value: string | null; error?: string } {
  if (note == null || note.trim() === '') return { value: null }
  const value = note.trim()
  if (value.length > max || containsContact(value)) return { value: null, error: 'bad_text' }
  return { value }
}

export async function decide(db: Db, input: DecideInput, now = new Date()): Promise<DecideResult> {
  const tenantRows = await db.select().from(tenants).where(eq(tenants.id, input.tenantId))
  const tenant = tenantRows[0]
  if (!tenant) return fail('not_found')
  switch (input.family) {
    case 'text':
      return decideText(db, input, tenant.undoMs, now)
    case 'appointment':
      return decideAppointment(db, input, now)
    case 'social_batch':
      return decideSocial(db, input, now)
    case 'outreach_batch':
      return decideOutreach(db, input, now)
    case 'action_item':
      return decideAction(db, input, now)
    case 'delivery':
      return decideDelivery(db, input, tenant.undoMs, now)
    case 'lead':
      return decideLead(db, input, now)
    default:
      return fail('bad_family')
  }
}

async function decideText(db: Db, input: DecideInput, undoMs: number, now: Date): Promise<DecideResult> {
  const rows = await db.select().from(textDrafts).where(and(eq(textDrafts.id, input.id), eq(textDrafts.tenantId, input.tenantId)))
  const draft = rows[0]
  if (!draft || draft.testMode) return fail('not_found')
  if (draft.status !== 'pending') return fail('already_decided')
  if (input.seen && input.seen !== draft.draftHash) return fail('stale')
  const note = cleanNote(input.note)
  if (note.error) return fail(note.error)
  if (input.action === 'reject') {
    await db.update(textDrafts).set({ status: 'rejected', decidedAt: now, decisionNote: note.value, updatedAt: now }).where(eq(textDrafts.id, draft.id))
    await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.reject', entityType: 'text_draft', entityId: draft.id, meta: null })
    return { ok: true, recorded: true, undo_until: null, send_state: null, decision_id: null, calendar: null }
  }
  if (input.action === 'hold' || input.action === 'redraft') {
    if (input.action === 'redraft' && !note.value) return fail('note_required')
    const stored = input.action === 'redraft' ? `REDRAFT: ${note.value}` : note.value
    const decisionId = await recordDecision(db, {
      range: 'rvltn',
      tenantId: input.tenantId,
      businessId: draft.businessId,
      botSlug: await coordinatorSlug(db, input.tenantId),
      kind: 'approve_rvltn_text',
      entityType: 'text_draft',
      entityId: draft.id,
      payload: {
        type: 'approve_rvltn_text',
        draft_id: draft.draftKey,
        thread_ref: draft.threadRef,
        recipient_mode: draft.recipientMode,
        decision: 'hold',
        redraft: input.action === 'redraft',
        note: stored,
        decided_at: now.toISOString(),
        ...(draft.recipientMode === 'group'
          ? { client_ids: await recipientIds(db, draft.id) }
          : { client_id: draft.clientId }),
      },
    })
    await db.update(textDrafts).set({ status: 'held', redraft: input.action === 'redraft', decisionNote: stored, decidedAt: now, updatedAt: now }).where(eq(textDrafts.id, draft.id))
    await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.hold', entityType: 'text_draft', entityId: draft.id, meta: { decision_id: decisionId } })
    return { ok: true, recorded: true, undo_until: null, send_state: null, decision_id: decisionId, calendar: null }
  }
  if (input.action !== 'approve' && input.action !== 'edit') return fail('bad_action')
  if (draft.expiresAt && draft.expiresAt.getTime() <= now.getTime() && !input.confirm) return fail('stale')
  let finalText = draft.draftText
  if (input.action === 'edit') {
    const text = input.text ?? ''
    if (!text.trim() || text.length > 1600 || containsContact(text)) return fail('bad_text')
    finalText = text
  }
  const finalHash = sha256Hex(finalText)
  if (input.action === 'approve' && finalHash !== draft.draftHash) return fail('hash_mismatch')
  const releaseAt = addMs(now, undoMs)
  if (draft.recipientMode === 'group') {
    const decisionId = await recordDecision(db, {
      range: 'rvltn',
      tenantId: input.tenantId,
      businessId: draft.businessId,
      botSlug: await coordinatorSlug(db, input.tenantId),
      kind: 'approve_rvltn_text',
      entityType: 'text_draft',
      entityId: draft.id,
      payload: {
        type: 'approve_rvltn_text',
        draft_id: draft.draftKey,
        client_ids: await recipientIds(db, draft.id),
        thread_ref: draft.threadRef,
        recipient_mode: 'group',
        decision: input.action,
        redraft: false,
        draft_text: finalText,
        draft_hash: finalHash,
        note: note.value,
        decided_at: now.toISOString(),
      },
    })
    await db.update(textDrafts).set({ status: 'approved', finalText, finalHash, sendState: null, decidedAt: now, decisionNote: note.value, updatedAt: now }).where(eq(textDrafts.id, draft.id))
    await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.record', entityType: 'text_draft', entityId: draft.id, meta: { decision_id: decisionId, hash: finalHash, mode: 'group' } })
    return { ok: true, recorded: true, undo_until: undoMs > 0 ? releaseAt.toISOString() : null, send_state: null, decision_id: decisionId, calendar: null }
  }
  await db.update(textDrafts).set({
    status: 'approved',
    finalText,
    finalHash,
    sendState: 'pending_release',
    releaseAt,
    forceSend: false,
    decidedAt: now,
    decisionNote: note.value,
    updatedAt: now,
  }).where(and(eq(textDrafts.id, draft.id), eq(textDrafts.status, 'pending')))
  await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.record', entityType: 'text_draft', entityId: draft.id, meta: { hash: finalHash, mode: 'single' } })
  return { ok: true, recorded: true, undo_until: undoMs > 0 ? releaseAt.toISOString() : null, send_state: 'pending_release', decision_id: null, calendar: null }
}

async function recipientIds(db: Db, draftId: string): Promise<string[]> {
  const rows = await db.select().from(draftRecipients).where(eq(draftRecipients.draftId, draftId))
  return rows.sort((a, b) => a.sortOrder - b.sortOrder).map((row) => row.clientId)
}

async function decideAppointment(db: Db, input: DecideInput, now: Date): Promise<DecideResult> {
  const rows = await db.select().from(appointmentProposals).where(and(eq(appointmentProposals.id, input.id), eq(appointmentProposals.tenantId, input.tenantId)))
  const proposal = rows[0]
  if (!proposal || proposal.testMode) return fail('not_found')
  if (proposal.status !== 'pending') return fail('already_decided')
  if (input.seen && input.seen !== proposal.startKey) return fail('stale')
  const note = cleanNote(input.note)
  if (note.error) return fail(note.error)
  const botSlug = await coordinatorSlug(db, input.tenantId)
  if (input.action === 'reject') {
    await db.update(appointmentProposals).set({ status: 'rejected', decidedAt: now, decisionNote: note.value }).where(eq(appointmentProposals.id, proposal.id))
    await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.reject', entityType: 'appointment', entityId: proposal.id, meta: null })
    return { ok: true, recorded: true, undo_until: null, send_state: null, decision_id: null, calendar: null }
  }
  if (input.action === 'hold' || input.action === 'redraft') {
    if (input.action === 'redraft' && !note.value) return fail('note_required')
    const stored = input.action === 'redraft' ? `REDRAFT: ${note.value}` : note.value
    const decisionId = await recordDecision(db, {
      range: 'rvltn', tenantId: input.tenantId, businessId: proposal.businessId, botSlug,
      kind: 'approve_rvltn_appointment', entityType: 'appointment', entityId: proposal.id,
      payload: { type: 'approve_rvltn_appointment', proposal_id: proposal.proposalKey, client_id: proposal.clientId, decision: 'hold', applied: false, note: stored, decided_at: now.toISOString() },
    })
    await db.update(appointmentProposals).set({ status: 'held', decidedAt: now, decisionNote: stored }).where(eq(appointmentProposals.id, proposal.id))
    await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.hold', entityType: 'appointment', entityId: proposal.id, meta: { decision_id: decisionId } })
    return { ok: true, recorded: true, undo_until: null, send_state: null, decision_id: decisionId, calendar: null }
  }
  if (input.action !== 'approve' && input.action !== 'edit') return fail('bad_action')
  const clientRows = await db.select().from(clients).where(and(eq(clients.id, proposal.clientId), eq(clients.tenantId, input.tenantId)))
  const client = clientRows[0]
  if (!client) return fail('not_found')
  let start = proposal.startAt
  let end = proposal.endAt
  let location = proposal.location
  let locationSource: 'proposal' | 'edited' | 'client_address_on_file' | 'none' = proposal.location ? 'proposal' : 'none'
  if (input.action === 'edit') {
    if (!input.start || !hasExplicitOffset(input.start)) return fail('bad_start')
    const parsed = DateTime.fromISO(input.start, { setZone: true })
    if (!parsed.isValid) return fail('bad_start')
    start = parsed.toUTC().toJSDate()
    if (input.end) {
      if (!hasExplicitOffset(input.end)) return fail('bad_end')
      const parsedEnd = DateTime.fromISO(input.end, { setZone: true })
      if (!parsedEnd.isValid || parsedEnd.toMillis() <= start.getTime()) return fail('bad_end')
      end = parsedEnd.toUTC().toJSDate()
    } else end = null
    if (input.location != null) {
      if (input.location.length > 200 || containsContact(input.location)) return fail('bad_location')
      location = input.location.trim() || null
      locationSource = location ? 'edited' : 'none'
    }
  }
  if (end && (end.getTime() <= start.getTime() || end.getTime() - start.getTime() > 8 * 60 * 60 * 1000)) return fail('bad_end')
  if (start.getTime() < now.getTime()) return fail('past_start')
  const sessionEnd = end ?? new Date(start.getTime() + 60 * 60 * 1000)
  const sessionType = input.type || proposal.sessionType || (client.clientType === 'training' || client.clientType === 'recovery' ? client.clientType : null)
  if (sessionType !== 'training' && sessionType !== 'recovery') return fail('type_required')
  if (!location && sessionType === 'recovery' && client.address) {
    location = client.address
    locationSource = 'client_address_on_file'
  }
  const sessionId = id()
  await db.insert(practiceSessions).values({
    id: sessionId,
    tenantId: input.tenantId,
    businessId: proposal.businessId,
    clientId: client.id,
    proposalId: proposal.id,
    startsAt: start,
    endsAt: sessionEnd,
    location,
    sessionType,
    status: 'scheduled',
  })
  const decisionId = await recordDecision(db, {
    range: 'rvltn', tenantId: input.tenantId, businessId: proposal.businessId, botSlug,
    kind: 'approve_rvltn_appointment', entityType: 'appointment', entityId: proposal.id,
    payload: {
      type: 'approve_rvltn_appointment',
      proposal_id: proposal.proposalKey,
      client_id: client.id,
      decision: input.action === 'edit' ? 'edit' : 'approve',
      applied: true,
      start: start.toISOString(),
      end: sessionEnd.toISOString(),
      session_type: sessionType,
      location_source: locationSource,
      note: note.value,
      decided_at: now.toISOString(),
    },
  })
  await db.update(appointmentProposals).set({
    status: 'approved', startAt: start, endAt: sessionEnd, location, sessionType, decidedAt: now, decisionNote: note.value, appliedSessionId: sessionId,
  }).where(eq(appointmentProposals.id, proposal.id))
  await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.record', entityType: 'appointment', entityId: proposal.id, meta: { decision_id: decisionId, session_id: sessionId } })
  return {
    ok: true, recorded: true, undo_until: null, send_state: null, decision_id: decisionId,
    calendar: { sessionId, proposalId: proposal.id, clientId: client.id, clientName: client.name, start: start.toISOString(), end: sessionEnd.toISOString(), sessionType, location },
  }
}

async function decideSocial(db: Db, input: DecideInput, now: Date): Promise<DecideResult> {
  const rows = await db.select().from(socialBatches).where(and(eq(socialBatches.id, input.id), eq(socialBatches.tenantId, input.tenantId)))
  const batch = rows[0]
  if (!batch || batch.testMode) return fail('not_found')
  if (batch.status !== 'pending' && batch.status !== 'partial') return fail('already_decided')
  const note = cleanNote(input.note)
  if (note.error) return fail(note.error)
  const botSlug = await botForBusiness(db, input.tenantId, batch.businessId)
  if (input.action === 'reject' || input.action === 'hold' || input.action === 'redraft') {
    if (input.action === 'redraft' && !note.value) return fail('note_required')
    const stored = input.action === 'redraft' ? `REDRAFT: ${note.value}` : note.value
    const status = input.action === 'reject' ? 'rejected' : input.action === 'redraft' ? 'redraft' : 'held'
    await db.update(socialBatches).set({ status, note: stored, decidedAt: now }).where(eq(socialBatches.id, batch.id))
    const decisionId = await recordDecision(db, {
      range: 'social', tenantId: input.tenantId, businessId: batch.businessId, botSlug, kind: 'social_decision', entityType: 'social_batch', entityId: batch.id,
      payload: { batch_id: batch.batchKey, decision: input.action, items: [], note: stored, decided_at: now.toISOString() },
    })
    await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: input.action === 'reject' ? 'approval.reject' : 'approval.hold', entityType: 'social_batch', entityId: batch.id, meta: { decision_id: decisionId } })
    return { ok: true, recorded: true, undo_until: null, send_state: null, decision_id: decisionId, calendar: null }
  }
  if (input.action !== 'approve') return fail('bad_action')
  if (batch.expiresAt && batch.expiresAt.getTime() <= now.getTime()) return fail('expired')
  const items = await db.select().from(socialItems).where(eq(socialItems.batchId, batch.id))
  const skipped: { id: string; reason: string }[] = []
  const approved: Record<string, unknown>[] = []
  const edits = new Map((input.items ?? []).map((item) => [item.item_no, item]))
  for (const item of items) {
    if (item.decision === 'include' || item.decision === 'edit') continue
    const seen = input.seenMap?.[String(item.itemNo)]
    if (seen && item.draftHash && seen !== item.draftHash) {
      skipped.push({ id: String(item.itemNo), reason: 'changed' })
      continue
    }
    const choice = edits.get(item.itemNo)
    if (choice?.decision === 'skip') {
      await db.update(socialItems).set({ decision: 'skip', resultStatus: 'skipped' }).where(eq(socialItems.id, item.id))
      continue
    }
    let finalText = item.draftText ?? ''
    if (choice?.decision === 'edit') {
      const text = choice.text ?? ''
      if (!text.trim() || containsContact(text)) return fail('bad_text')
      finalText = text
    }
    if (item.action !== 'like' && item.action !== 'follow' && !finalText.trim()) return fail('bad_text')
    const finalHash = sha256Hex(finalText)
    await db.update(socialItems).set({
      decision: finalText !== (item.draftText ?? '') ? 'edit' : 'include',
      finalText,
      finalHash,
    }).where(eq(socialItems.id, item.id))
    approved.push({ item_no: item.itemNo, decision: finalText !== (item.draftText ?? '') ? 'edit' : 'include', draft_text: finalText, draft_hash: finalHash })
  }
  await db.update(socialBatches).set({ status: skipped.length ? 'partial' : 'approved', decidedAt: now, note: note.value }).where(eq(socialBatches.id, batch.id))
  const decisionId = approved.length ? await recordDecision(db, {
    range: 'social', tenantId: input.tenantId, businessId: batch.businessId, botSlug, kind: 'social_decision', entityType: 'social_batch', entityId: batch.id,
    payload: { batch_id: batch.batchKey, decision: 'approve', items: approved, note: note.value, decided_at: now.toISOString() },
  }) : null
  await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.record', entityType: 'social_batch', entityId: batch.id, meta: { decision_id: decisionId, approved: approved.length } })
  return { ok: true, recorded: true, undo_until: null, send_state: null, decision_id: decisionId, skipped, new_unreviewed: skipped.length, calendar: null }
}

async function decideOutreach(db: Db, input: DecideInput, now: Date): Promise<DecideResult> {
  const rows = await db.select().from(outreachBatches).where(and(eq(outreachBatches.id, input.id), eq(outreachBatches.tenantId, input.tenantId)))
  const batch = rows[0]
  if (!batch || batch.testMode) return fail('not_found')
  if (!['pending', 'partial', 'needs_reapproval'].includes(batch.status)) return fail('already_decided')
  const note = cleanNote(input.note, 280)
  if (note.error) return fail(note.error)
  const botSlug = await botForBusiness(db, input.tenantId, batch.businessId)
  if (input.action === 'reject') {
    await db.update(outreachBatches).set({ status: 'rejected', decidedAt: now, decisionNote: note.value }).where(eq(outreachBatches.id, batch.id))
    await clearCampaignLeadFlags(db, batch.id, now)
    const decisionId = await recordDecision(db, {
      range: 'outreach', tenantId: input.tenantId, businessId: batch.businessId, botSlug, kind: 'outreach_batch', entityType: 'outreach_batch', entityId: batch.id,
      payload: { batch_id: batch.batchKey, decision: 'reject', drafts: [], note: note.value, decided_at: now.toISOString() },
    })
    await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.reject', entityType: 'outreach_batch', entityId: batch.id, meta: { decision_id: decisionId } })
    return { ok: true, recorded: true, undo_until: null, send_state: null, decision_id: decisionId, calendar: null }
  }
  if (input.action !== 'approve') return fail('bad_action')
  const drafts = await db.select().from(outreachDrafts).where(eq(outreachDrafts.batchId, batch.id))
  const skipped: { id: string; reason: string }[] = []
  const approved: { draft: typeof outreachDrafts.$inferSelect; lead: typeof leads.$inferSelect }[] = []
  for (const draft of drafts) {
    if (draft.status !== 'pending' && draft.status !== 'needs_reapproval') continue
    const seen = input.seenMap?.[draft.id] ?? input.seenMap?.[draft.draftKey]
    if (!seen || seen !== draft.draftHash) {
      skipped.push({ id: draft.draftKey, reason: !seen ? 'unseen' : 'changed' })
      continue
    }
    const leadRows = await db.select().from(leads).where(eq(leads.id, draft.leadId))
    const lead = leadRows[0]
    if (!lead) {
      skipped.push({ id: draft.draftKey, reason: 'unknown_lead' })
      continue
    }
    await db.update(outreachDrafts).set({ status: 'approved', approvedHash: draft.draftHash, failureReason: null }).where(eq(outreachDrafts.id, draft.id))
    approved.push({ draft: { ...draft, status: 'approved', approvedHash: draft.draftHash }, lead })
  }
  await db.update(outreachBatches).set({
    status: skipped.length ? 'partial' : approved.length ? 'approved' : batch.status,
    decidedAt: now,
    decisionNote: note.value,
  }).where(eq(outreachBatches.id, batch.id))
  await clearCampaignLeadFlags(db, batch.id, now)
  let decisionId: number | null = null
  for (const item of approved) {
    const recorded = await recordClinicSendDecision(db, {
      tenantId: input.tenantId, businessId: batch.businessId, botSlug, draft: item.draft, lead: item.lead, batch, note: note.value, now,
    })
    if (decisionId == null) decisionId = recorded
  }
  await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.record', entityType: 'outreach_batch', entityId: batch.id, meta: { decision_id: decisionId, approved: approved.length } })
  return { ok: true, recorded: true, undo_until: null, send_state: null, decision_id: decisionId, skipped, new_unreviewed: skipped.length, calendar: null }
}

async function clearCampaignLeadFlags(db: Db, batchId: string, now: Date) {
  const drafts = await db.select({ leadId: outreachDrafts.leadId }).from(outreachDrafts).where(eq(outreachDrafts.batchId, batchId))
  const leadIds = [...new Set(drafts.map((draft) => draft.leadId))]
  if (!leadIds.length) return
  await db.update(leads).set({ needsDecision: false, updatedAt: now }).where(inArray(leads.id, leadIds))
}

async function decideAction(db: Db, input: DecideInput, now: Date): Promise<DecideResult> {
  const rows = await db.select().from(actionItems).where(and(eq(actionItems.id, input.id), eq(actionItems.tenantId, input.tenantId)))
  const item = rows[0]
  if (!item) return fail('not_found')
  if (item.decision) return fail('already_decided')
  const comment = cleanNote(input.comment ?? input.note)
  if (comment.error) return fail(comment.error)
  if (input.action === 'other' && !comment.value) return fail('comment_required')
  if (input.action === 'option' && !input.optionId) return fail('option_required')
  if (!['approve', 'changes', 'dismiss', 'other', 'option'].includes(input.action)) return fail('bad_action')
  const decision = input.action === 'option' ? `option:${input.optionId}` : input.action
  await db.update(actionItems).set({ decision, comment: comment.value, decidedAt: now, status: 'in_progress' }).where(eq(actionItems.id, item.id))
  const decisionId = await recordDecision(db, {
    range: 'weekly', tenantId: input.tenantId, businessId: item.businessId, botSlug: item.sourceBot, kind: 'weekly_decision', entityType: 'action_item', entityId: item.id,
    payload: { source: item.sourceBot, week_of: item.weekOf, item_id: item.itemKey, decision, comment: comment.value, decided_at: now.toISOString() },
  })
  await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.record', entityType: 'action_item', entityId: item.id, meta: { decision_id: decisionId } })
  return { ok: true, recorded: true, undo_until: null, send_state: null, decision_id: decisionId, calendar: null }
}

async function decideDelivery(db: Db, input: DecideInput, undoMs: number, now: Date): Promise<DecideResult> {
  const rows = await db.select().from(textDrafts).where(and(eq(textDrafts.id, input.id), eq(textDrafts.tenantId, input.tenantId)))
  const draft = rows[0]
  if (!draft) return fail('not_found')
  if (input.action === 'dismiss') {
    await db.update(smsLedger).set({ dismissedAt: now, updatedAt: now }).where(eq(smsLedger.draftId, draft.id))
    await db.update(textDrafts).set({ sendState: 'dismissed', updatedAt: now }).where(eq(textDrafts.id, draft.id))
    await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'sms.dismiss', entityType: 'text_draft', entityId: draft.id, meta: null })
    return { ok: true, recorded: true, undo_until: null, send_state: 'dismissed', decision_id: null, calendar: null }
  }
  if (input.action !== 'retry' && input.action !== 'send_now') return fail('bad_action')
  if (draft.sendState === 'sending') return fail('in_flight')
  if ((draft.sendError ?? '').startsWith('unknown_outcome') && !input.confirm) return fail('confirm_required')
  const releaseAt = addMs(now, undoMs)
  await db.update(textDrafts).set({
    status: 'approved',
    sendState: 'pending_release',
    sendError: null,
    releaseAt,
    forceSend: input.action === 'send_now' || draft.forceSend,
    attempt: draft.attempt + 1,
    updatedAt: now,
  }).where(eq(textDrafts.id, draft.id))
  await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.record', entityType: 'text_draft', entityId: draft.id, meta: { retry: true } })
  return { ok: true, recorded: true, undo_until: undoMs > 0 ? releaseAt.toISOString() : null, send_state: 'pending_release', decision_id: null, calendar: null }
}

async function decideLead(db: Db, input: DecideInput, now: Date): Promise<DecideResult> {
  const rows = await db.select().from(leads).where(and(eq(leads.id, input.id), eq(leads.tenantId, input.tenantId)))
  const lead = rows[0]
  if (!lead || lead.testMode) return fail('not_found')
  const note = cleanNote(input.note, 280)
  if (note.error) return fail(note.error)
  const statusFor: Record<string, string | null> = {
    hold: null,
    skip: null,
    mark_won: 'won',
    mark_lost: 'lost',
    do_not_contact: 'do_not_contact',
    mark_call_ready: 'call_ready',
  }
  if (!(input.action in statusFor)) return fail('bad_action')
  await db.update(leads).set({
    status: statusFor[input.action] ?? lead.status,
    needsDecision: false,
    updatedAt: now,
  }).where(eq(leads.id, lead.id))
  await db.insert(leadEvents).values({
    id: id(), tenantId: input.tenantId, leadId: lead.id, eventType: 'decision',
    summary: input.action, note: note.value, source: 'operator', createdAt: now,
  })
  const decisionId = await recordDecision(db, {
    range: 'outreach', tenantId: input.tenantId, businessId: lead.businessId, botSlug: await botForBusiness(db, input.tenantId, lead.businessId),
    kind: 'lead_decision', entityType: 'lead', entityId: lead.id,
    payload: { lead_external_id: lead.externalId, decision: input.action, note: note.value, decided_at: now.toISOString() },
  })
  await audit(db, { tenantId: input.tenantId, actorType: 'user', actorId: input.userId, action: 'approval.record', entityType: 'lead', entityId: lead.id, meta: { decision_id: decisionId } })
  return { ok: true, recorded: true, undo_until: null, send_state: null, decision_id: decisionId, calendar: null }
}

export async function undoApproval(db: Db, tenantId: string, userId: string, family: string, entityId: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  if (family !== 'text') return { ok: false, error: 'undo_closed' }
  const rows = await db.select().from(textDrafts).where(and(eq(textDrafts.id, entityId), eq(textDrafts.tenantId, tenantId)))
  const draft = rows[0]
  if (!draft) return { ok: false, error: 'not_found' }
  if (draft.recipientMode === 'single') {
    if (draft.sendState !== 'pending_release' || (draft.releaseAt && draft.releaseAt.getTime() <= now.getTime())) return { ok: false, error: 'already_sent' }
    const updated = await db.update(textDrafts).set({
      status: 'pending', sendState: null, finalText: null, finalHash: null, releaseAt: null, forceSend: false, decidedAt: null, decisionNote: null, updatedAt: now,
    }).where(and(eq(textDrafts.id, draft.id), eq(textDrafts.sendState, 'pending_release'))).returning()
    if (!updated.length) return { ok: false, error: 'already_sent' }
  } else {
    const open = await db.select().from(decisions).where(and(eq(decisions.entityId, draft.id), eq(decisions.kind, 'approve_rvltn_text'), eq(decisions.status, 'open')))
    if (!open[0] || open[0].pickedUpAt) return { ok: false, error: 'already_sent' }
    await db.delete(decisions).where(eq(decisions.id, open[0].id))
    await db.update(textDrafts).set({ status: 'pending', finalText: null, finalHash: null, decidedAt: null, decisionNote: null, updatedAt: now }).where(eq(textDrafts.id, draft.id))
  }
  await audit(db, { tenantId, actorType: 'user', actorId: userId, action: 'approval.undo', entityType: 'text_draft', entityId: draft.id, meta: null })
  return { ok: true }
}
