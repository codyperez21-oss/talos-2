import { and, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { hmacHex, isDemoBuild } from '../lib.ts'
import { clients, practiceSessions, tenants } from '../schema.ts'
import { getSecret } from './records.ts'
import { DateTime } from 'luxon'

export const FOCUS_TAGS = ['Mobility', 'Strength', 'Recovery', 'Assessment', 'Follow-up'] as const
export type FocusTag = typeof FOCUS_TAGS[number]

export function isFocusTag(value: unknown): value is FocusTag {
  return typeof value === 'string' && (FOCUS_TAGS as readonly string[]).includes(value)
}

export async function markNotesPending(db: Db, sessionId: string) {
  const session = (await db.select().from(practiceSessions).where(eq(practiceSessions.id, sessionId)))[0]
  if (!session || session.status !== 'completed' || session.notesSubmittedAt) return
  if (session.notesDelivery === 'delivered') return
  await db.update(practiceSessions).set({ notesDelivery: session.notesDelivery === 'failed' ? 'failed' : 'pending' }).where(eq(practiceSessions.id, sessionId))
}

export async function skipSessionNotes(db: Db, tenantId: string, sessionId: string) {
  const session = (await db.select().from(practiceSessions).where(and(eq(practiceSessions.id, sessionId), eq(practiceSessions.tenantId, tenantId))))[0]
  if (!session) return { ok: false as const, error: 'not_found' }
  if (session.status !== 'completed') return { ok: false as const, error: 'not_completed' }
  if (session.notesSubmittedAt) return { ok: true as const }
  await db.update(practiceSessions).set({ notesDelivery: 'pending' }).where(eq(practiceSessions.id, session.id))
  return { ok: true as const }
}

export async function submitSessionNotes(db: Db, input: {
  tenantId: string
  sessionId: string
  note: string
  focusTag?: string | null
  fetchImpl?: typeof fetch
}, now = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  const note = input.note.trim()
  if (!note || note.length > 4000) return { ok: false, error: 'bad_note' }
  const focusTag = input.focusTag ? (isFocusTag(input.focusTag) ? input.focusTag : null) : null
  if (input.focusTag && !focusTag) return { ok: false, error: 'bad_tag' }
  const session = (await db.select().from(practiceSessions).where(and(eq(practiceSessions.id, input.sessionId), eq(practiceSessions.tenantId, input.tenantId))))[0]
  if (!session) return { ok: false, error: 'not_found' }
  if (session.status !== 'completed') return { ok: false, error: 'not_completed' }
  const client = (await db.select().from(clients).where(and(eq(clients.id, session.clientId), eq(clients.tenantId, input.tenantId))))[0]
  if (!client) return { ok: false, error: 'not_found' }
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, input.tenantId)))[0]
  const zone = tenant?.timezone || 'America/New_York'
  const sessionDate = DateTime.fromJSDate(session.startsAt, { zone }).toISODate() ?? ''
  const url = await getSecret(db, input.tenantId, 'hermes_webhook_url')
  const secret = await getSecret(db, input.tenantId, 'hermes_webhook_secret')
  if (isDemoBuild()) {
    await db.update(practiceSessions).set({
      notesSubmittedAt: now, notesFocusTag: focusTag, notesDelivery: 'delivered',
    }).where(eq(practiceSessions.id, session.id))
    return { ok: true }
  }
  if (!url || !secret) {
    await db.update(practiceSessions).set({ notesDelivery: 'failed', notesFocusTag: focusTag }).where(eq(practiceSessions.id, session.id))
    return { ok: false, error: 'webhook_unconfigured' }
  }
  const payload = {
    type: 'session_note',
    event: 'session_note.submitted',
    session_id: session.id,
    client_id: client.id,
    client_name: client.name,
    session_date: sessionDate,
    session_type: session.sessionType,
    focus_tag: focusTag,
    note,
    submitted_at: now.toISOString(),
  }
  const body = JSON.stringify(payload)
  const signature = `sha256=${hmacHex(secret, body)}`
  let delivered = false
  try {
    const response = await (input.fetchImpl ?? fetch)(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Talos-Signature': signature,
        'X-Hub-Signature-256': signature,
      },
      body,
      signal: AbortSignal.timeout(5000),
    })
    delivered = response.ok
  } catch {
    delivered = false
  }
  if (!delivered) {
    await db.update(practiceSessions).set({ notesDelivery: 'failed', notesFocusTag: focusTag }).where(eq(practiceSessions.id, session.id))
    return { ok: false, error: 'delivery_failed' }
  }
  await db.update(practiceSessions).set({
    notesSubmittedAt: now, notesFocusTag: focusTag, notesDelivery: 'delivered',
  }).where(eq(practiceSessions.id, session.id))
  return { ok: true }
}

export async function recordNotesSubmitted(db: Db, tenantId: string, sessionId: string, focusTag: unknown, now = new Date()) {
  const tag = focusTag == null || focusTag === '' ? null : (isFocusTag(focusTag) ? focusTag : null)
  if (focusTag && !tag) return { ok: false as const, error: 'bad_tag' }
  const session = (await db.select().from(practiceSessions).where(and(eq(practiceSessions.id, sessionId), eq(practiceSessions.tenantId, tenantId))))[0]
  if (!session) return { ok: false as const, error: 'not_found' }
  if (session.status !== 'completed') return { ok: false as const, error: 'not_completed' }
  await db.update(practiceSessions).set({
    notesSubmittedAt: now, notesFocusTag: tag, notesDelivery: 'delivered',
  }).where(eq(practiceSessions.id, session.id))
  return { ok: true as const }
}
