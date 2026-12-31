import { and, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { id } from '../lib.ts'
import { briefs } from '../schema.ts'
import type { Principal } from './access.ts'
import type { Outcome } from './ingest-types.ts'
import { textField } from './ingest-types.ts'
import { recordNotesSubmitted } from './session-notes.ts'

export async function morningBrief(db: Db, principal: Principal, event: Record<string, unknown>, now: Date): Promise<Outcome> {
  const date = typeof event.date === 'string' ? event.date : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { kind: 'rejected', error: 'bad_date' }
  const body = textField(event.body, 4000)
  if (!body) return { kind: 'rejected', error: 'bad_text' }
  const existing = (await db.select().from(briefs).where(and(eq(briefs.tenantId, principal.tenantId), eq(briefs.kind, 'morning'), eq(briefs.briefDate, date))))[0]
  if (existing) {
    if (existing.body === body) return { kind: 'duplicate', id: existing.id }
    await db.update(briefs).set({ body }).where(eq(briefs.id, existing.id))
    return { kind: 'accepted', id: existing.id, alerts: ['brief_updated'] }
  }
  const briefId = id()
  await db.insert(briefs).values({ id: briefId, tenantId: principal.tenantId, kind: 'morning', briefDate: date, body, createdAt: now })
  return { kind: 'accepted', id: briefId }
}

export async function sessionNotesSubmitted(db: Db, principal: Principal, event: Record<string, unknown>, now: Date): Promise<Outcome> {
  if (!principal.coordinator) return { kind: 'rejected', error: 'coordinator_required' }
  const sessionId = typeof event.session_id === 'string' ? event.session_id : ''
  if (!sessionId) return { kind: 'rejected', error: 'bad_session' }
  const result = await recordNotesSubmitted(db, principal.tenantId, sessionId, event.focus_tag, now)
  if (!result.ok) return { kind: 'rejected', error: result.error, id: sessionId }
  return { kind: 'accepted', id: sessionId }
}
