import type { Db } from '../db.ts'
import { coordinatorSlug } from './access.ts'
import { recordDecision } from './records.ts'

export async function emitSessionEvent(db: Db, input: {
  tenantId: string
  businessId: string
  sessionId: string
  clientId: string
  clientName: string
  start: Date
  end: Date | null
  location: string | null
  sessionType: string
  status: string
  change: 'created' | 'moved' | 'completed' | 'canceled' | 'no_show' | 'updated'
}): Promise<void> {
  const color = input.sessionType === 'training' ? 'red' : 'green'
  await recordDecision(db, {
    range: 'rvltn',
    tenantId: input.tenantId,
    businessId: input.businessId,
    botSlug: await coordinatorSlug(db, input.tenantId),
    kind: 'rvltn_session_changed',
    entityType: 'practice_session',
    entityId: input.sessionId,
    payload: {
      type: 'rvltn_session_changed',
      session_id: input.sessionId,
      client_id: input.clientId,
      client_name: input.clientName,
      start: input.start.toISOString(),
      end: input.end?.toISOString() ?? null,
      location: input.location,
      session_type: input.sessionType,
      status: input.status,
      color,
      change: input.change,
    },
  })
}
