import { and, eq } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from '../db.ts'
import { containsContact, containsFullName, evaluateQuietHours, id, sha256Hex } from '../lib.ts'
import { businesses, clients, practiceSessions, tenants, textDrafts, users } from '../schema.ts'
import { decide } from './approvals.ts'
import { dispatchPushes } from './push.ts'

const OPEN = new Set(['scheduled', 'confirmed'])
const ZONE_FALLBACK = 'America/New_York'

type Practice = typeof businesses.$inferSelect
type Client = typeof clients.$inferSelect
type Session = typeof practiceSessions.$inferSelect

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || 'there'
}

export function etDate(value: Date, zone: string): string {
  return DateTime.fromJSDate(value, { zone }).toISODate() ?? ''
}

async function tenantZone(db: Db, tenantId: string): Promise<{ zone: string; quietStart: number; quietEnd: number }> {
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]
  return {
    zone: tenant?.timezone || ZONE_FALLBACK,
    quietStart: tenant?.quietStart ?? 8,
    quietEnd: tenant?.quietEnd ?? 21,
  }
}

async function mergeConfig(db: Db, business: Practice, patch: Record<string, unknown>) {
  const next = { ...(business.config ?? {}), ...patch }
  await db.update(businesses).set({ config: next }).where(eq(businesses.id, business.id))
  business.config = next
}

function cleanDraft(text: string, client: Client): boolean {
  return Boolean(text) && !containsContact(text) && !containsFullName(text, client.name)
}

async function existingDraft(db: Db, tenantId: string, draftKey: string) {
  return (await db.select().from(textDrafts).where(and(eq(textDrafts.tenantId, tenantId), eq(textDrafts.draftKey, draftKey))))[0] ?? null
}

async function insertDraft(db: Db, input: {
  tenantId: string
  businessId: string
  draftKey: string
  clientId: string
  purpose: string
  threadRef: string
  text: string
  expiresAt: Date
  now: Date
}): Promise<boolean> {
  const hash = sha256Hex(input.text)
  const inserted = await db.insert(textDrafts).values({
    id: id(), tenantId: input.tenantId, businessId: input.businessId, draftKey: input.draftKey, clientId: input.clientId,
    recipientMode: 'single', purpose: input.purpose, threadRef: input.threadRef,
    draftText: input.text, draftHash: hash, status: 'pending',
    expiresAt: input.expiresAt, createdAt: input.now, updatedAt: input.now,
  }).onConflictDoNothing().returning({ id: textDrafts.id })
  return inserted.length > 0
}

export function autoSendDayBefore(business: Practice): boolean {
  return business.config?.auto_send_day_before !== false
}

async function maybeAutoSend(db: Db, business: Practice, draftKey: string, now: Date) {
  if (!autoSendDayBefore(business)) return
  const { zone, quietStart, quietEnd } = await tenantZone(db, business.tenantId)
  if (!evaluateQuietHours(now, zone, quietStart, quietEnd).open) return
  const draft = await existingDraft(db, business.tenantId, draftKey)
  if (!draft || draft.status !== 'pending') return
  const owner = (await db.select().from(users).where(and(eq(users.tenantId, business.tenantId), eq(users.role, 'owner'))))[0]
  if (!owner) return
  await decide(db, {
    tenantId: business.tenantId, userId: owner.id, family: 'text', id: draft.id, action: 'approve', seen: draft.draftHash,
  }, now)
}

function dayAfterText(session: Session, client: Client, business: Practice, completedCount: number): string {
  const first = firstName(client.name)
  let text = session.checkinDraft && cleanDraft(session.checkinDraft, client)
    ? session.checkinDraft
    : (business.config?.checkin_template && cleanDraft(business.config.checkin_template, client)
      ? business.config.checkin_template.replaceAll('{first}', first)
      : `Good morning ${first}. How are you feeling after yesterday's session?`)
  if (!text.toLowerCase().includes(first.toLowerCase()) && text.length + first.length + 16 < 160) {
    text = `Good morning ${first}. ${text}`
  }
  if (completedCount <= 1 && business.config?.review_line && !text.includes(business.config.review_line)) {
    text = `${text}\n\n${business.config.review_line}`
  }
  return text
}

function confirmationText(session: Session, client: Client, zone: string, whenWord: 'tomorrow' | 'today'): string {
  const first = firstName(client.name)
  const start = DateTime.fromJSDate(session.startsAt, { zone })
  const location = (session.location || client.address || '').trim()
  const when = `${start.toFormat('cccc LLL d')} at ${start.toFormat('h:mm a')}`
  const place = location ? `, at ${location}` : ''
  return `Hi ${first}, confirming your session ${whenWord}, ${when}${place}.`
}

export async function generateDayAfter(db: Db, now: Date): Promise<number> {
  const practices = await db.select().from(businesses).where(eq(businesses.kind, 'practice'))
  let created = 0
  for (const business of practices) {
    const { zone } = await tenantZone(db, business.tenantId)
    const local = DateTime.fromJSDate(now, { zone })
    if (local.hour < 9) continue
    const today = local.toISODate() ?? ''
    const yesterday = local.minus({ days: 1 }).toISODate() ?? ''
    const tenantClients = await db.select().from(clients).where(and(eq(clients.tenantId, business.tenantId), eq(clients.businessId, business.id)))
    const byId = new Map(tenantClients.map((row) => [row.id, row]))
    const sessions = await db.select().from(practiceSessions).where(and(eq(practiceSessions.tenantId, business.tenantId), eq(practiceSessions.businessId, business.id)))
    const completed = sessions.filter((row) => row.status === 'completed')
    let made = 0
    for (const session of completed) {
      if (etDate(session.startsAt, zone) !== yesterday) continue
      const client = byId.get(session.clientId)
      if (!client) continue
      if (!client.phone) continue
      const draftKey = `dayafter-${session.id}`
      if (await existingDraft(db, business.tenantId, draftKey)) continue
      const botFiled = (await db.select().from(textDrafts).where(and(
        eq(textDrafts.tenantId, business.tenantId),
        eq(textDrafts.clientId, client.id),
        eq(textDrafts.purpose, 'day_after_checkin'),
      ))).some((draft) => etDate(draft.createdAt, zone) === today && draft.draftKey !== draftKey && !draft.draftKey.startsWith('dayafter-') && draft.threadRef !== `session:${session.id}`)
      if (botFiled) continue
      const completedCount = completed.filter((row) => row.clientId === client.id).length
      const text = dayAfterText(session, client, business, completedCount)
      if (containsContact(text) || containsFullName(text, client.name)) continue
      const ok = await insertDraft(db, {
        tenantId: business.tenantId, businessId: business.id, draftKey, clientId: client.id,
        purpose: 'day_after_checkin', threadRef: `session:${session.id}`, text,
        expiresAt: new Date(now.getTime() + 36 * 60 * 60 * 1000), now,
      })
      if (ok) {
        made += 1
        created += 1
      }
    }
    if (business.config?.last_day_after_run !== today) await mergeConfig(db, business, { last_day_after_run: today })
    if (made > 0) {
      await dispatchPushes(db, [{
        tenantId: business.tenantId,
        title: 'Check-in texts',
        body: `${made} check-in text${made === 1 ? '' : 's'} waiting for your approval`,
        tag: `dayafter-${today}`,
        url: '/approvals',
      }])
    }
  }
  return created
}

async function draftConfirmation(db: Db, business: Practice, session: Session, client: Client, zone: string, now: Date, whenWord: 'tomorrow' | 'today'): Promise<boolean> {
  if (!client.phone) return false
  if (!OPEN.has(session.status)) return false
  const draftKey = `confirm-${session.id}`
  if (await existingDraft(db, business.tenantId, draftKey)) return false
  const text = confirmationText(session, client, zone, whenWord)
  if (!cleanDraft(text, client)) return false
  const ok = await insertDraft(db, {
    tenantId: business.tenantId, businessId: business.id, draftKey, clientId: client.id,
    purpose: 'session_confirmation', threadRef: `session:${session.id}`, text,
    expiresAt: session.startsAt, now,
  })
  if (ok) await maybeAutoSend(db, business, draftKey, now)
  return ok
}

export async function generateDayBeforeConfirmations(db: Db, now: Date): Promise<number> {
  const practices = await db.select().from(businesses).where(eq(businesses.kind, 'practice'))
  let created = 0
  for (const business of practices) {
    const { zone, quietStart, quietEnd } = await tenantZone(db, business.tenantId)
    const local = DateTime.fromJSDate(now, { zone })
    const quiet = evaluateQuietHours(now, zone, quietStart, quietEnd)
    if (!quiet.open) continue
    if (local.hour < 18) {
      created += await draftLateConfirmations(db, business, now)
      continue
    }
    const today = local.toISODate() ?? ''
    const tomorrow = local.plus({ days: 1 }).toISODate() ?? ''
    const tenantClients = await db.select().from(clients).where(and(eq(clients.tenantId, business.tenantId), eq(clients.businessId, business.id)))
    const byId = new Map(tenantClients.map((row) => [row.id, row]))
    const sessions = await db.select().from(practiceSessions).where(and(eq(practiceSessions.tenantId, business.tenantId), eq(practiceSessions.businessId, business.id)))
    let made = 0
    for (const session of sessions) {
      if (!OPEN.has(session.status)) continue
      if (etDate(session.startsAt, zone) !== tomorrow) continue
      const client = byId.get(session.clientId)
      if (!client) continue
      if (await draftConfirmation(db, business, session, client, zone, now, 'tomorrow')) {
        made += 1
        created += 1
      }
    }
    if (business.config?.last_day_before_run !== today) await mergeConfig(db, business, { last_day_before_run: today })
    if (made > 0 && !autoSendDayBefore(business)) {
      await dispatchPushes(db, [{
        tenantId: business.tenantId,
        title: 'Confirmation texts',
        body: `${made} confirmation text${made === 1 ? '' : 's'} for tomorrow waiting for your approval`,
        tag: `confirm-${today}`,
        url: '/approvals',
      }])
    }
    created += await draftLateConfirmations(db, business, now)
  }
  return created
}

export async function draftLateConfirmations(db: Db, business: Practice, now: Date): Promise<number> {
  const { zone, quietStart, quietEnd } = await tenantZone(db, business.tenantId)
  const quiet = evaluateQuietHours(now, zone, quietStart, quietEnd)
  if (!quiet.open) return 0
  const local = DateTime.fromJSDate(now, { zone })
  const today = local.toISODate() ?? ''
  const tomorrow = local.plus({ days: 1 }).toISODate() ?? ''
  const ranToday = business.config?.last_day_before_run === today
  const tenantClients = await db.select().from(clients).where(and(eq(clients.tenantId, business.tenantId), eq(clients.businessId, business.id)))
  const byId = new Map(tenantClients.map((row) => [row.id, row]))
  const sessions = await db.select().from(practiceSessions).where(and(eq(practiceSessions.tenantId, business.tenantId), eq(practiceSessions.businessId, business.id)))
  let created = 0
  for (const session of sessions) {
    if (!OPEN.has(session.status)) continue
    const day = etDate(session.startsAt, zone)
    const client = byId.get(session.clientId)
    if (!client) continue
    if (day === tomorrow && (ranToday || local.hour >= 18)) {
      if (await draftConfirmation(db, business, session, client, zone, now, 'tomorrow')) created += 1
    } else if (day === today && local.hour >= 8 && session.startsAt.getTime() > now.getTime()) {
      const bookedDay = etDate(session.createdAt, zone)
      if (bookedDay === today) continue
      if (await draftConfirmation(db, business, session, client, zone, now, 'today')) created += 1
    }
  }
  return created
}

export async function maybeDraftForSession(db: Db, sessionId: string, now = new Date()): Promise<void> {
  const session = (await db.select().from(practiceSessions).where(eq(practiceSessions.id, sessionId)))[0]
  if (!session) return
  const business = (await db.select().from(businesses).where(eq(businesses.id, session.businessId)))[0]
  if (!business || business.kind !== 'practice') return
  await draftLateConfirmations(db, business, now)
}

export async function syncConfirmationDraft(db: Db, session: Session, previous: Session, now = new Date()): Promise<void> {
  const changed = session.status !== previous.status || session.startsAt.getTime() !== previous.startsAt.getTime()
  if (!changed) return
  const draft = await existingDraft(db, session.tenantId, `confirm-${session.id}`)
  if (!draft) {
    await maybeDraftForSession(db, session.id, now)
    return
  }
  const movedOrCanceled = session.status === 'canceled' || session.status === 'no_show' || session.startsAt.getTime() !== previous.startsAt.getTime()
  if (!movedOrCanceled) return
  if (draft.status === 'pending') {
    await db.update(textDrafts).set({
      status: 'withdrawn', withdrawnBy: 'talos', withdrawReason: 'session changed', updatedAt: now,
    }).where(eq(textDrafts.id, draft.id))
    await maybeDraftForSession(db, session.id, now)
    return
  }
}

export async function recordConfirmationReply(db: Db, tenantId: string, sessionId: string, reply: string, dates: string | null, now = new Date()) {
  if (reply !== 'yes' && reply !== 'no' && reply !== 'reschedule') return { ok: false as const, error: 'bad_reply' }
  const session = (await db.select().from(practiceSessions).where(and(eq(practiceSessions.id, sessionId), eq(practiceSessions.tenantId, tenantId))))[0]
  if (!session) return { ok: false as const, error: 'not_found' }
  if (reply === 'reschedule') {
    const note = (dates ?? '').trim()
    if (!note || note.length > 200 || containsContact(note)) return { ok: false as const, error: 'dates_required' }
    await db.update(practiceSessions).set({
      confirmationReply: 'reschedule', confirmationReplyAt: now, confirmationRescheduleNote: note,
    }).where(eq(practiceSessions.id, session.id))
    return { ok: true as const }
  }
  await db.update(practiceSessions).set({
    confirmationReply: reply, confirmationReplyAt: now, confirmationRescheduleNote: null,
    status: reply === 'yes' && session.status === 'scheduled' ? 'confirmed' : session.status,
  }).where(eq(practiceSessions.id, session.id))
  return { ok: true as const }
}
