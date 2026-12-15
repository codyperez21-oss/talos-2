const TONE_LABELS: Record<string, string> = {
  calm: 'A moment of calm',
  motivate: "Today's push",
  focus: 'Stay the course',
}

export function toneLabel(tone: string | null | undefined): string {
  if (!tone) return 'A thought for today'
  return TONE_LABELS[tone] ?? 'A thought for today'
}

/** One active quote for the calendar day. The same key always picks the same row. */
export function quoteForDay<T>(rows: T[], dayKey: string): T | null {
  if (rows.length === 0) return null
  let hash = 2166136261
  for (let i = 0; i < dayKey.length; i += 1) hash = Math.imul(hash ^ dayKey.charCodeAt(i), 16777619)
  return rows[(hash >>> 0) % rows.length]
}
