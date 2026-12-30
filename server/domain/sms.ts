import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { addMs, hexToBytes, hmacHex, id, logInfo, sha256Hex, timingSafeEqualBytes, toE164 } from '../lib.ts'
import { clients, decisions, smsLedger, tenants, textDrafts } from '../schema.ts'
import { audit, recordDecision } from './records.ts'
import { GATEWAY_NOT_CONNECTED, gatewayFailure, type SmsGateway } from './gateway.ts'
import { coordinatorSlug } from './access.ts'

const TEN_SECONDS = 10_000
const MINUTE = 60_000
const RECIPIENT_GAP = 30_000
const MAX_REQUEUE = 5
export const GATEWAY_TEST_TEXT = 'Talos gateway test. No client message was sent.'

type Draft = typeof textDrafts.$inferSelect

async function tenantOf(db: Db, tenantId: string) {
  const rows = await db.select().from(tenants).where(eq(tenants.id, tenantId))
  return rows[0]
}

async function rateHold(db: Db, tenantId: string, phone: string, now: Date): Promise<boolean> {
  const recent = await db.select().from(smsLedger).where(and(
    eq(smsLedger.tenantId, tenantId),
    gte(smsLedger.createdAt, new Date(now.getTime() - MINUTE)),
    inArray(smsLedger.status, ['queued', 'sent', 'delivered']),
  ))
  const last10 = recent.filter((row) => row.createdAt.getTime() >= now.getTime() - TEN_SECONDS)
  const same = recent.filter((row) => row.toPhone === phone && row.createdAt.getTime() >= now.getTime() - RECIPIENT_GAP)
  return last10.length >= 3 || recent.length >= 10 || same.length >= 1
}

async function emitResult(db: Db, draft: Draft, result: 'handed_to_gateway' | 'not_sent', error: string | null, now: Date): Promise<void> {
  const botSlug = await coordinatorSlug(db, draft.tenantId)
  await recordDecision(db, {
    range: 'rvltn',
    tenantId: draft.tenantId,
    businessId: draft.businessId,
    botSlug,
    kind: 'rvltn_text_result',
    entityType: 'text_draft',
    entityId: draft.id,
    payload: {
      type: 'rvltn_text_result',
      draft_id: draft.draftKey,
      result,
      error,
      sent_by: 'talos',
      sent_at: result === 'handed_to_gateway' ? now.toISOString() : null,
      decided_at: (draft.decidedAt ?? now).toISOString(),
      delivery_state: null,
    },
    testMode: draft.testMode,
  })
}

async function failDraft(db: Db, draft: Draft, phone: string, error: string, now: Date): Promise<void> {
  const ledgerId = id()
  await db.insert(smsLedger).values({
    id: ledgerId,
    tenantId: draft.tenantId,
    businessId: draft.businessId,
    draftId: draft.id,
    clientId: draft.clientId,
    purpose: 'client_text',
    toPhone: phone || 'unknown',
    bodyText: draft.finalText ?? '',
    bodyHash: draft.finalHash ?? sha256Hex(draft.finalText ?? ''),
    status: 'failed',
    error,
    idempotencyKey: `${draft.id}:${draft.attempt}:fail:${ledgerId}`,
    attempt: draft.attempt,
    gatewayMessageId: null,
  })
  await db.update(textDrafts).set({ sendState: 'failed', sendError: error, updatedAt: now }).where(eq(textDrafts.id, draft.id))
  await emitResult(db, draft, 'not_sent', error, now)
  await audit(db, {
    tenantId: draft.tenantId,
    actorType: 'system',
    action: 'sms.failed',
    entityType: 'text_draft',
    entityId: draft.id,
    meta: { error, attempt: draft.attempt },
  })
  logInfo('sms.failed', { draftId: draft.id, error })
}

export async function sendDraft(db: Db, gateway: SmsGateway, original: Draft, now: Date): Promise<boolean> {
  if (original.recipientMode !== 'single' || original.testMode || original.status !== 'approved') return false
  const tenant = await tenantOf(db, original.tenantId)
  if (!tenant) return false
  if (!original.forceSend) {
    const { evaluateQuietHours } = await import('../lib.ts')
    const quiet = evaluateQuietHours(now, tenant.timezone, tenant.quietStart, tenant.quietEnd)
    if (!quiet.open) {
      await db.update(textDrafts).set({
        sendState: 'queued',
        sendAfter: quiet.sendAfter,
        releaseAt: quiet.sendAfter,
        updatedAt: now,
      }).where(and(eq(textDrafts.id, original.id), inArray(textDrafts.sendState, ['pending_release', 'queued'])))
      await audit(db, {
        tenantId: original.tenantId,
        actorType: 'system',
        action: 'sms.quiet_hold',
        entityType: 'text_draft',
        entityId: original.id,
        meta: { send_after: quiet.sendAfter?.toISOString() ?? null },
      })
      return false
    }
  }

  const clientRows = original.clientId
    ? await db.select().from(clients).where(and(eq(clients.id, original.clientId), eq(clients.tenantId, original.tenantId)))
    : []
  const phone = toE164(clientRows[0]?.phone)
  if (phone && await rateHold(db, original.tenantId, phone, now)) {
    const requeues = original.rateLimited + 1
    if (requeues > MAX_REQUEUE) {
      const claimed = await claim(db, original.id, now)
      if (claimed) await failDraft(db, claimed, phone, 'not_sent:rate_limited', now)
      return false
    }
    const later = addMs(now, MINUTE)
    await db.update(textDrafts).set({
      sendState: 'queued',
      sendAfter: later,
      releaseAt: later,
      rateLimited: requeues,
      updatedAt: now,
    }).where(and(eq(textDrafts.id, original.id), inArray(textDrafts.sendState, ['pending_release', 'queued'])))
    return false
  }

  const draft = await claim(db, original.id, now)
  if (!draft) return false
  const text = draft.finalText ?? ''
  const hash = sha256Hex(text)
  if (!text || hash !== draft.finalHash) {
    await failDraft(db, draft, phone ?? '', 'not_sent:hash_mismatch', now)
    return false
  }
  if (!phone) {
    await failDraft(db, draft, '', 'not_sent:no_phone', now)
    return false
  }

  const ledgerId = id()
  await db.insert(smsLedger).values({
    id: ledgerId,
    tenantId: draft.tenantId,
    businessId: draft.businessId,
    draftId: draft.id,
    clientId: draft.clientId,
    purpose: 'client_text',
    toPhone: phone,
    bodyText: text,
    bodyHash: hash,
    status: 'queued',
    idempotencyKey: `${draft.id}:${draft.attempt}`,
    attempt: draft.attempt,
    gatewayMessageId: ledgerId,
  })
  await audit(db, {
    tenantId: draft.tenantId,
    actorType: 'system',
    action: 'sms.queued',
    entityType: 'sms_ledger',
    entityId: ledgerId,
    meta: { draft_id: draft.id, attempt: draft.attempt, hash },
  })

  try {
    const result = await gateway.send({ id: ledgerId, to: phone, text })
    await db.update(smsLedger).set({
      status: 'sent',
      gatewayMessageId: result.id || ledgerId,
      updatedAt: now,
    }).where(eq(smsLedger.id, ledgerId))
    await db.update(textDrafts).set({
      sendState: 'sent',
      sendError: null,
      gatewayMessageId: result.id || ledgerId,
      updatedAt: now,
    }).where(eq(textDrafts.id, draft.id))
    await emitResult(db, draft, 'handed_to_gateway', null, now)
    await audit(db, {
      tenantId: draft.tenantId,
      actorType: 'system',
      action: 'sms.sent',
      entityType: 'sms_ledger',
      entityId: ledgerId,
      meta: { draft_id: draft.id, hash },
    })
    logInfo('sms.sent', { draftId: draft.id, ledgerId })
    return true
  } catch (error) {
    const kind = gatewayFailure(error)
    if (kind === 'not_configured') {
      await db.update(smsLedger).set({ status: 'failed', error: GATEWAY_NOT_CONNECTED, updatedAt: now }).where(eq(smsLedger.id, ledgerId))
      await db.update(textDrafts).set({ sendState: 'failed', sendError: GATEWAY_NOT_CONNECTED, updatedAt: now }).where(eq(textDrafts.id, draft.id))
      await emitResult(db, draft, 'not_sent', GATEWAY_NOT_CONNECTED, now)
      await audit(db, {
        tenantId: draft.tenantId,
        actorType: 'system',
        action: 'sms.failed',
        entityType: 'text_draft',
        entityId: draft.id,
        meta: { error: 'not_configured' },
      })
      logInfo('sms.failed', { draftId: draft.id, error: 'not_configured' })
      return false
    }
    if (kind === 'rate') {
      const later = addMs(now, MINUTE)
      await db.update(smsLedger).set({ status: 'failed', error: 'not_sent:rate_limited', updatedAt: now }).where(eq(smsLedger.id, ledgerId))
      await db.update(textDrafts).set({
        sendState: 'queued',
        sendAfter: later,
        releaseAt: later,
        rateLimited: draft.rateLimited + 1,
        attempt: draft.attempt + 1,
        updatedAt: now,
      }).where(eq(textDrafts.id, draft.id))
      return false
    }
    const sendError = kind === 'rejected' ? 'not_sent:gateway_rejected' : 'unknown_outcome'
    await db.update(smsLedger).set({ status: 'failed', error: sendError, updatedAt: now }).where(eq(smsLedger.id, ledgerId))
    await db.update(textDrafts).set({ sendState: 'failed', sendError, updatedAt: now }).where(eq(textDrafts.id, draft.id))
    await emitResult(db, draft, 'not_sent', sendError, now)
    await audit(db, {
      tenantId: draft.tenantId,
      actorType: 'system',
      action: 'sms.failed',
      entityType: 'text_draft',
      entityId: draft.id,
      meta: { error: sendError },
    })
    logInfo('sms.failed', { draftId: draft.id, error: sendError })
    return false
  }
}

async function claim(db: Db, draftId: string, now: Date): Promise<Draft | null> {
  const rows = await db.update(textDrafts).set({ sendState: 'sending', updatedAt: now }).where(and(
    eq(textDrafts.id, draftId),
    inArray(textDrafts.sendState, ['pending_release', 'queued']),
    eq(textDrafts.recipientMode, 'single'),
    eq(textDrafts.testMode, false),
  )).returning()
  return rows[0] ?? null
}

export async function releaseDue(db: Db, gateway: SmsGateway, now: Date): Promise<number> {
  const stuckBefore = new Date(now.getTime() - 10 * MINUTE)
  const stuck = await db.select().from(textDrafts).where(and(eq(textDrafts.sendState, 'sending'), lte(textDrafts.updatedAt, stuckBefore)))
  for (const draft of stuck) {
    await db.update(textDrafts).set({ sendState: 'failed', sendError: 'unknown_outcome', updatedAt: now }).where(and(eq(textDrafts.id, draft.id), eq(textDrafts.sendState, 'sending')))
    await audit(db, { tenantId: draft.tenantId, actorType: 'system', action: 'sms.failed', entityType: 'text_draft', entityId: draft.id, meta: { error: 'unknown_outcome' } })
  }

  const due = await db.select().from(textDrafts).where(and(
    eq(textDrafts.status, 'approved'),
    inArray(textDrafts.sendState, ['pending_release', 'queued']),
    lte(textDrafts.releaseAt, now),
    eq(textDrafts.recipientMode, 'single'),
    eq(textDrafts.testMode, false),
  ))
  let handed = 0
  for (const draft of due) {
    if (await sendDraft(db, gateway, draft, now)) handed += 1
  }
  return handed
}

export async function sendOperatorTest(db: Db, gateway: SmsGateway, tenantId: string, phoneRaw: string, now: Date): Promise<{ ok: true; ledger_id: string; status: string } | { ok: false; error: string }> {
  const phone = toE164(phoneRaw)
  if (!phone) return { ok: false, error: 'bad_phone' }
  if (await rateHold(db, tenantId, phone, now)) return { ok: false, error: 'rate_limited' }
  const ledgerId = id()
  const hash = sha256Hex(GATEWAY_TEST_TEXT)
  await db.insert(smsLedger).values({
    id: ledgerId,
    tenantId,
    purpose: 'gateway_test',
    toPhone: phone,
    bodyText: GATEWAY_TEST_TEXT,
    bodyHash: hash,
    status: 'queued',
    idempotencyKey: `test:${ledgerId}`,
    attempt: 1,
    gatewayMessageId: ledgerId,
  })
  try {
    const result = await gateway.send({ id: ledgerId, to: phone, text: GATEWAY_TEST_TEXT })
    await db.update(smsLedger).set({ status: 'sent', gatewayMessageId: result.id || ledgerId, updatedAt: now }).where(eq(smsLedger.id, ledgerId))
    await audit(db, { tenantId, actorType: 'user', action: 'sms.test', entityType: 'sms_ledger', entityId: ledgerId, meta: { hash } })
    return { ok: true, ledger_id: ledgerId, status: 'sent' }
  } catch (error) {
    const kind = gatewayFailure(error)
    const sendError = kind === 'not_configured' ? GATEWAY_NOT_CONNECTED : kind === 'rejected' ? 'not_sent:gateway_rejected' : kind === 'rate' ? 'not_sent:rate_limited' : 'unknown_outcome'
    await db.update(smsLedger).set({ status: 'failed', error: sendError, updatedAt: now }).where(eq(smsLedger.id, ledgerId))
    return { ok: false, error: sendError }
  }
}

type WebhookBody = {
  event?: string
  payload?: { messageId?: string; reason?: string; health?: { status?: string } }
}

export async function applySmsWebhook(db: Db, tenantId: string, rawBody: string, signature: string | null, timestamp: string | null, signingKey: string | null, now: Date): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!signingKey) return { ok: false, error: 'webhook_not_configured' }
  if (!signature || !timestamp) return { ok: false, error: 'unsigned' }
  const seconds = Number(timestamp)
  if (!Number.isFinite(seconds) || Math.abs(now.getTime() / 1000 - seconds) > 300) return { ok: false, error: 'stale_signature' }
  const expected = hmacHex(signingKey, rawBody + timestamp)
  const presented = signature.replace(/^sha256=/, '')
  const left = hexToBytes(presented)
  const right = hexToBytes(expected)
  if (!left || !right || !timingSafeEqualBytes(left, right)) return { ok: false, error: 'bad_signature' }

  let body: WebhookBody
  try {
    body = JSON.parse(rawBody) as WebhookBody
  } catch {
    return { ok: false, error: 'bad_body' }
  }
  const event = body.event ?? ''
  if (event === 'system:ping') {
    const { gatewayStatus } = await import('../schema.ts')
    await db.insert(gatewayStatus).values({
      tenantId,
      mode: 'cloud',
      serverStatus: 'pass',
      deviceStatus: body.payload?.health?.status === 'fail' ? 'unknown' : 'online',
      lastSeen: now,
      detail: 'Phone ping received.',
      checkedAt: now,
    }).onConflictDoUpdate({
      target: gatewayStatus.tenantId,
      set: { deviceStatus: 'online', lastSeen: now, checkedAt: now, detail: 'Phone ping received.' },
    })
    return { ok: true }
  }

  const messageId = body.payload?.messageId
  if (!messageId) return { ok: true }
  const rows = await db.select().from(smsLedger).where(and(eq(smsLedger.tenantId, tenantId), eq(smsLedger.gatewayMessageId, messageId)))
  const ledger = rows[0] ?? (await db.select().from(smsLedger).where(and(eq(smsLedger.tenantId, tenantId), eq(smsLedger.id, messageId))))[0]
  if (!ledger) {
    logInfo('sms.webhook_unknown', { tenantId })
    return { ok: true }
  }
  if (event === 'sms:delivered') {
    await db.update(smsLedger).set({ status: 'delivered', updatedAt: now }).where(eq(smsLedger.id, ledger.id))
    if (ledger.draftId) {
      await db.update(textDrafts).set({ sendState: 'delivered', updatedAt: now }).where(eq(textDrafts.id, ledger.draftId))
      await markDelivery(db, ledger.draftId, 'Delivered')
    }
    await audit(db, { tenantId, actorType: 'system', action: 'sms.delivered', entityType: 'sms_ledger', entityId: ledger.id, meta: null })
  } else if (event === 'sms:sent') {
    if (ledger.status !== 'delivered') {
      await db.update(smsLedger).set({ status: 'sent', updatedAt: now }).where(eq(smsLedger.id, ledger.id))
      if (ledger.draftId) await markDelivery(db, ledger.draftId, 'Sent')
    }
  } else if (event === 'sms:failed') {
    const reason = safeReason(body.payload?.reason)
    await db.update(smsLedger).set({ status: 'failed', error: reason, updatedAt: now }).where(eq(smsLedger.id, ledger.id))
    if (ledger.draftId) {
      await db.update(textDrafts).set({ sendState: 'failed', sendError: reason, updatedAt: now }).where(eq(textDrafts.id, ledger.draftId))
      await markDelivery(db, ledger.draftId, 'Failed')
    }
    await audit(db, { tenantId, actorType: 'system', action: 'sms.failed', entityType: 'sms_ledger', entityId: ledger.id, meta: { error: 'delivery_failed' } })
  }
  return { ok: true }
}

function safeReason(reason: string | undefined): string {
  if (!reason) return 'delivery_failed'
  if (/[@+]|\d{3}/.test(reason)) return 'delivery_failed'
  return reason.slice(0, 180)
}

async function markDelivery(db: Db, draftId: string, state: string): Promise<void> {
  const rows = await db.select().from(decisions).where(and(eq(decisions.entityId, draftId), eq(decisions.kind, 'rvltn_text_result'), eq(decisions.status, 'open')))
  const row = rows[0]
  if (!row) return
  const payload = { ...(row.payload as Record<string, unknown>), delivery_state: state }
  await db.update(decisions).set({ payload }).where(eq(decisions.id, row.id))
}
