import { DateTime } from 'luxon'

export type PushNote = { tenantId: string; title: string; body: string; tag: string; url: string }

export type Outcome = { kind: 'accepted' | 'duplicate' | 'skipped' | 'rejected'; error?: string; id?: string; alerts?: string[] }

export function textField(value: unknown, max: number): string | null {
  if (typeof value !== 'string' || value.length > max) return null
  return value
}

export function parseFuture(value: unknown, now: Date, maxDays: number): Date | 'bad' | 'missing' {
  if (value == null || value === '') return 'missing'
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value.trim())) return 'bad'
  const parsed = DateTime.fromISO(value, { setZone: true })
  if (!parsed.isValid || parsed.toMillis() <= now.getTime()) return 'bad'
  if (parsed.toMillis() > now.getTime() + maxDays * 24 * 60 * 60 * 1000) return 'bad'
  return parsed.toUTC().toJSDate()
}
