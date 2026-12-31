import { and, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { civilDate, id } from '../lib.ts'
import { deskStates, smsLedger, tenants, textDrafts } from '../schema.ts'
import type { SmsGateway } from './gateway.ts'
import { releaseDue } from './sms.ts'
import { generateDayAfter, generateDayBeforeConfirmations } from './session-texts.ts'
import { dispatchPushes } from './push.ts'

export { generateDayAfter, generateDayBeforeConfirmations } from './session-texts.ts'

export async function runTick(db: Db, gateway: SmsGateway, now = new Date()): Promise<void> {
  await releaseDue(db, gateway, now)
  await generateDayAfter(db, now)
  await generateDayBeforeConfirmations(db, now)
  await releaseDue(db, gateway, now)
  await pushDeliveryProblems(db, now)
}

async function pushDeliveryProblems(db: Db, now: Date): Promise<void> {
  const tenantsRows = await db.select().from(tenants)
  for (const tenant of tenantsRows) {
    const drafts = await db.select().from(textDrafts).where(and(eq(textDrafts.tenantId, tenant.id), eq(textDrafts.testMode, false)))
    for (const draft of drafts) {
      const failed = draft.sendState === 'failed'
      const undelivered = draft.sendState === 'sent' && draft.updatedAt.getTime() < now.getTime() - 5 * 60 * 1000
      if (!failed && !undelivered) continue
      if (undelivered) {
        const ledger = await db.select().from(smsLedger).where(eq(smsLedger.draftId, draft.id))
        if (ledger.some((row) => row.status === 'delivered' || row.dismissedAt)) continue
      }
      const itemKey = `push-delivery:${draft.id}`
      const existing = (await db.select().from(deskStates).where(and(eq(deskStates.tenantId, tenant.id), eq(deskStates.itemKey, itemKey))))[0]
      if (existing) continue
      await db.insert(deskStates).values({ id: id(), tenantId: tenant.id, itemKey, state: 'done', snoozeUntil: null, updatedAt: now })
      await dispatchPushes(db, [{
        tenantId: tenant.id,
        title: failed ? 'Text not sent' : 'Text not delivered',
        body: failed ? 'A client text was not sent.' : 'A client text is still not delivered.',
        tag: itemKey,
        url: '/approvals',
      }])
    }
  }
}

export function todayLabel(now: Date, timeZone: string): string {
  return civilDate(now, timeZone)
}
