import { asRecord } from '../lib.ts'

const LEAD_EVENT_TYPES = new Set([
  'draft_ready',
  'email_sent',
  'status_change',
  'reply_received',
  'lead_reopen',
  'lead_reopened',
  'lead_created',
  'lead_updated',
  'lead_upsert',
])

export function leadExternalId(event: Record<string, unknown>): string {
  if (typeof event.lead_external_id === 'string' && event.lead_external_id.trim()) return event.lead_external_id.trim()
  if (typeof event.external_id === 'string' && event.external_id.trim()) return event.external_id.trim()
  return ''
}

export function normalizeLegacyEvent(event: Record<string, unknown>, envelopeSource: string | null): Record<string, unknown> {
  const next: Record<string, unknown> = { ...event }
  if (typeof next.type === 'string' && next.type === 'lead_event' && typeof next.event_type === 'string' && LEAD_EVENT_TYPES.has(next.event_type)) {
    next.type = next.event_type
  }
  if (next.type === 'lead_upsert') next.type = 'lead_updated'
  if (next.type === 'lead_reopen') next.type = 'lead_reopened'
  const externalId = leadExternalId(next)
  if (externalId) {
    if (typeof next.external_id !== 'string' || !next.external_id) next.external_id = externalId
    if (typeof next.lead_external_id !== 'string' || !next.lead_external_id) next.lead_external_id = externalId
  }
  if ((typeof next.draft_text !== 'string' || !next.draft_text) && typeof next.draft_text_untrusted === 'string') {
    next.draft_text = next.draft_text_untrusted
  }
  if ((typeof next.reply_text !== 'string' || !next.reply_text) && typeof next.reply_text_untrusted === 'string') {
    next.reply_text = next.reply_text_untrusted
  }
  if (next.type === 'decision_ack' && typeof next.status !== 'string' && typeof next.result === 'string') {
    next.status = next.result
  }
  if (next.type === 'bot_message_ack' && (typeof next.message_id !== 'string' || !next.message_id)) {
    if (typeof next.id === 'string' && next.id) next.message_id = next.id
    else if (typeof next.public_id === 'string' && next.public_id) next.message_id = next.public_id
  }
  if (envelopeSource && typeof next.source !== 'string') next.source = envelopeSource
  if (next.type === 'weekly_report' && typeof next.bot !== 'string' && typeof next.source === 'string') next.bot = next.source
  return next
}

export function parseAckBody(body: unknown): { requestId: string | null; events: Record<string, unknown>[] } | { error: string } {
  const record = asRecord(body)
  if (!record && !Array.isArray(body)) return { error: 'bad_body' }
  const source = Array.isArray(body) ? body : Array.isArray(record?.items) ? record.items : Array.isArray(record?.events) ? record.events : record ? [record] : null
  if (!source) return { error: 'bad_body' }
  if (source.length > 100) return { error: 'too_many_events' }
  const requestId = record && typeof record.request_id === 'string' ? record.request_id : null
  const events: Record<string, unknown>[] = []
  for (const entry of source) {
    const item = asRecord(entry)
    if (!item) return { error: 'bad_body' }
    const decisionId = item.decision_id
    const status = typeof item.result === 'string' ? item.result : typeof item.status === 'string' ? item.status : ''
    events.push({
      type: 'decision_ack',
      decision_id: decisionId,
      status,
      note: item.note,
    })
  }
  return { requestId, events }
}
