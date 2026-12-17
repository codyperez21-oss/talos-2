import { and, eq, gte } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { civilDate, containsContact, id, sha256Hex } from '../lib.ts'
import { businesses, clients, practiceSessions, textDrafts } from '../schema.ts'
import { DateTime } from 'luxon'
import type { SmsGateway } from './gateway.ts'
import { releaseDue } from './sms.ts'

export async function runTick(db: Db, gateway: SmsGateway, now = new Date()): Promise<void> {
  await releaseDue(db, gateway, now)
  await generateDayAfter(db, now)
}

export async function generateDayAfter(db: Db, now: Date): Promise<number> {
  const practices = await db.select().from(businesses).where(eq(businesses.kind, 'practice'))
  let created = 0
  for (const business of practices) {
    const template = business.config?.checkin_template
    if (!template || containsContact(template)) continue
    const tenantClients = await db.select().from(clients).where(and(eq(clients.tenantId, business.tenantId), eq(clients.businessId, business.id)))
    for (const client of tenantClients) {
      if (!client.phone) continue
      const sessions = await db.select().from(practiceSessions).where(and(eq(practiceSessions.clientId, client.id), eq(practiceSessions.status, 'completed')))
      const recent = sessions.filter((session) => {
        const day = DateTime.fromJSDate(session.startsAt, { zone: 'utc' })
        const today = DateTime.fromJSDate(now, { zone: 'utc' }).startOf('day')
        const age = today.diff(day.startOf('day'), 'days').days
        return session.sessionType === 'recovery' && age >= 1 && age <= 2
      })
      if (!recent.length) continue
      const existing = await db.select().from(textDrafts).where(and(
        eq(textDrafts.tenantId, business.tenantId),
        eq(textDrafts.clientId, client.id),
        eq(textDrafts.purpose, 'day_after_checkin'),
        gte(textDrafts.createdAt, new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)),
      ))
      if (existing.length) continue
      const session = recent[0]
      let text = session.checkinDraft && !containsContact(session.checkinDraft) && !session.checkinDraft.toLowerCase().includes(client.name.toLowerCase())
        ? session.checkinDraft
        : template
      const completedCount = sessions.length
      if (completedCount <= 1 && business.config?.review_line && !text.includes(business.config.review_line)) {
        text = `${text}\n\n${business.config.review_line}`
      }
      const draftKey = `dayafter-${session.id}`
      const hash = sha256Hex(text)
      await db.insert(textDrafts).values({
        id: id(), tenantId: business.tenantId, businessId: business.id, draftKey, clientId: client.id,
        recipientMode: 'single', purpose: 'day_after_checkin', threadRef: `session:${session.id}`,
        draftText: text, draftHash: hash, status: 'pending',
        expiresAt: new Date(now.getTime() + 36 * 60 * 60 * 1000), createdAt: now, updatedAt: now,
      }).onConflictDoNothing()
      created += 1
    }
  }
  return created
}

export function todayLabel(now: Date, timeZone: string): string {
  return civilDate(now, timeZone)
}
