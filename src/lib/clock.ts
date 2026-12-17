const ZONE = 'America/New_York'

/** Wall clock for the tenant, always Eastern, never the browser zone. */
export function formatEt(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '00'
  return `${read('hour')}:${read('minute')}:${read('second')} ET`
}
