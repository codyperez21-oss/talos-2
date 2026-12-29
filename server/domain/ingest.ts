import { and, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { REQUEST_ID, asRecord, id } from '../lib.ts'
import { ingestReceipts } from '../schema.ts'
import type { Principal } from './access.ts'
import { handleIngestEvent, type Outcome, type PushNote } from './ingest-events.ts'
import { normalizeLegacyEvent } from './ingest-legacy.ts'

export type { PushNote } from './ingest-events.ts'

export type IngestResponse = {
  accepted: number
  duplicates: number
  skipped: number
  rejected: { index: number; type?: string; error: string; id?: string }[]
  alerts: { index: number; type?: string; message: string }[]
  request_id: string
}

class DryRunStop extends Error {
  response: IngestResponse
  constructor(response: IngestResponse) {
    super('dry_run')
    this.name = 'DryRunStop'
    this.response = response
  }
}

function readEvents(entries: unknown[]): Record<string, unknown>[] | { error: string } {
  if (entries.length > 100) return { error: 'too_many_events' }
  const events: Record<string, unknown>[] = []
  for (const entry of entries) {
    const item = asRecord(entry)
    if (!item) return { error: 'bad_body' }
    events.push(item)
  }
  return events
}

export function parseIngestBody(body: unknown): { requestId: string | null; dryRun: boolean; test: boolean; source: string | null; events: Record<string, unknown>[] } | { error: string } {
  if (Array.isArray(body)) {
    const events = readEvents(body)
    if ('error' in events) return events
    return { requestId: null, dryRun: false, test: false, source: null, events: events.map((event) => normalizeLegacyEvent(event, null)) }
  }
  const record = asRecord(body)
  if (!record) return { error: 'bad_body' }
  const requestId = typeof record.request_id === 'string' ? record.request_id : null
  if (requestId && !REQUEST_ID.test(requestId)) return { error: 'bad_request_id' }
  const dryRun = record.dry_run === true
  const test = record.test === true
  const source = typeof record.source === 'string' ? record.source : null
  const batch = Array.isArray(record.events) ? record.events : Array.isArray(record.items) ? record.items : null
  if (batch) {
    const events = readEvents(batch)
    if ('error' in events) return events
    return { requestId, dryRun, test, source, events: events.map((event) => normalizeLegacyEvent(event, source)) }
  }
  if (typeof record.type === 'string') return { requestId, dryRun, test, source, events: [normalizeLegacyEvent(record, source)] }
  return { error: 'bad_body' }
}

export async function ingest(db: Db, principal: Principal, body: unknown, now = new Date()): Promise<IngestResponse | { error: string }> {
  const parsed = parseIngestBody(body)
  if ('error' in parsed) return parsed
  let requestId = parsed.requestId
  const generated = !requestId
  if (!requestId) requestId = `gen_${id()}`
  if (!parsed.dryRun && parsed.requestId) {
    const existing = await db.select().from(ingestReceipts).where(and(
      eq(ingestReceipts.tenantId, principal.tenantId),
      eq(ingestReceipts.requestId, parsed.requestId),
    ))
    if (existing[0]) return existing[0].response as IngestResponse
  }
  const types = parsed.events.map((event) => String(event.type ?? ''))
  const withdrawals = types.filter((type) => type === 'card_withdrawn' || type === 'rvltn_text_draft_withdrawn')
  if (withdrawals.length && withdrawals.length !== types.length) {
    return {
      accepted: 0, duplicates: 0, skipped: 0, request_id: requestId, alerts: [],
      rejected: parsed.events.map((event, index) => ({ index, type: String(event.type ?? ''), error: 'withdrawal_must_be_alone' })),
    }
  }
  const pushes: PushNote[] = []
  try {
    const response = await db.transaction(async (tx) => {
      const database = tx as unknown as Db
      const outcome = await applyEvents(database, principal, parsed.events, parsed.test, now, pushes)
      if (generated) outcome.alerts.unshift({ index: -1, type: 'request', message: 'request_id_generated' })
      outcome.request_id = requestId
      if (parsed.dryRun) throw new DryRunStop(outcome)
      await database.insert(ingestReceipts).values({
        id: id(), tenantId: principal.tenantId, requestId, response: outcome,
      })
      return outcome
    })
    if (!parsed.test) {
      const { dispatchPushes } = await import('./push.ts')
      await dispatchPushes(db, pushes)
    }
    return response
  } catch (error) {
    if (error instanceof DryRunStop) return error.response
    const message = error instanceof Error ? error.message : ''
    if (parsed.requestId && /duplicate key|unique/i.test(message)) {
      const existing = await db.select().from(ingestReceipts).where(and(
        eq(ingestReceipts.tenantId, principal.tenantId),
        eq(ingestReceipts.requestId, parsed.requestId),
      ))
      if (existing[0]) return existing[0].response as IngestResponse
    }
    throw error
  }
}

async function applyEvents(db: Db, principal: Principal, events: Record<string, unknown>[], testMode: boolean, now: Date, pushes: PushNote[]): Promise<IngestResponse> {
  const response: IngestResponse = { accepted: 0, duplicates: 0, skipped: 0, rejected: [], alerts: [], request_id: '' }
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]
    const type = typeof event.type === 'string' ? event.type : ''
    let outcome: Outcome
    try {
      outcome = await handleIngestEvent(db, principal, event, testMode, now, pushes)
    } catch (error) {
      outcome = { kind: 'rejected', error: error instanceof Error ? error.message : 'failed' }
    }
    if (outcome.kind === 'accepted') response.accepted += 1
    else if (outcome.kind === 'duplicate') response.duplicates += 1
    else if (outcome.kind === 'skipped') response.skipped += 1
    else response.rejected.push({ index, type, error: outcome.error ?? 'rejected', id: outcome.id })
    for (const message of outcome.alerts ?? []) response.alerts.push({ index, type, message })
  }
  return response
}
