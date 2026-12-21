import type { WeeklyMetric } from '../schema.ts'

export type ChannelStory = {
  views: number | null
  subscribers: number | null
  watchHours: number | null
  publicVideos: number | null
  monetization: {
    subscribers: number
    subscriberGoal: number
    watchHours365d: number | null
    watchHourGoal: number
    shortsViews90d: number | null
    shortsGoal: number
  } | null
  nextMoves: string[]
}

export type SocialPlatform = {
  platform: string
  handle: string | null
  followers: number | null
  delta: number | null
  note: string | null
}

export type SocialStory = {
  platforms: SocialPlatform[]
  nextMoves: string[]
}

const CANONICAL = [
  { name: 'Instagram', keys: ['instagram', 'ig'] },
  { name: 'LinkedIn', keys: ['linkedin'] },
  { name: 'TikTok', keys: ['tiktok'] },
  { name: 'Threads', keys: ['threads'] },
  { name: 'X', keys: ['x', 'twitter'] },
] as const

export function numericMetrics(metrics: Record<string, WeeklyMetric> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  if (!metrics) return out
  for (const [key, value] of Object.entries(metrics)) {
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
  }
  return out
}

function bag(metrics: Record<string, WeeklyMetric>): Record<string, unknown> {
  return metrics
}

function pickNumber(metrics: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = metrics[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  const lowered = new Map(Object.entries(metrics).map(([key, value]) => [key.toLowerCase(), value]))
  for (const key of keys) {
    const value = lowered.get(key.toLowerCase())
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return null
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()).slice(0, 12)
}

function canonicalPlatform(name: string): string {
  const key = name.trim().toLowerCase()
  if (key === 'ig' || key === 'instagram') return 'Instagram'
  if (key === 'linkedin') return 'LinkedIn'
  if (key === 'tiktok') return 'TikTok'
  if (key === 'threads') return 'Threads'
  if (key === 'x' || key === 'twitter') return 'X'
  return name.trim()
}

export function isDocketBusiness(biz: { slug: string; kind: string }): boolean {
  return biz.kind === 'channel' || biz.slug === 'docket' || biz.slug === 'biz-docket'
}

export function isSocialBusiness(biz: { slug: string; kind: string }): boolean {
  return biz.kind === 'social' || biz.slug === 'social' || biz.slug === 'biz-social' || biz.slug === 'biz-rvltn'
}

export function channelStory(biz: { slug: string; kind: string }, metrics: Record<string, WeeklyMetric> | null | undefined): ChannelStory | null {
  if (!metrics) return null
  const raw = bag(metrics)
  const monetization = raw.monetization && typeof raw.monetization === 'object' && !Array.isArray(raw.monetization)
    ? raw.monetization as Record<string, unknown>
    : null
  const views = pickNumber(raw, ['Views', 'views', 'view_count'])
  const subscribers = pickNumber(raw, ['Subscribers', 'subscribers']) ?? pickNumber(monetization ?? {}, ['subscribers', 'Subscribers'])
  const watchHours = pickNumber(raw, ['WatchHours', 'watch_hours', 'watchHours'])
  const publicVideos = pickNumber(raw, ['PublicVideos', 'public_videos', 'publicVideos', 'Videos'])
  const watch365 = pickNumber(monetization ?? {}, ['watch_hours_365d', 'watchHours365d']) ?? pickNumber(raw, ['watch_hours_365d', 'watchHours365d'])
  const shorts = pickNumber(monetization ?? {}, ['shorts_views_90d', 'shortsViews90d']) ?? pickNumber(raw, ['shorts_views_90d', 'shortsViews90d'])
  const moves = stringList(raw.next_moves ?? raw.nextMoves)
  const tracker = Boolean(monetization || watch365 != null || shorts != null || pickNumber(raw, ['subscribers', 'Subscribers']) != null)
  const headline = views != null || subscribers != null || watchHours != null || publicVideos != null
  if (!isDocketBusiness(biz) && !tracker) return null
  if (!headline && !tracker && !moves.length) return null
  return {
    views,
    subscribers,
    watchHours,
    publicVideos,
    monetization: tracker ? {
      subscribers: subscribers ?? 0,
      subscriberGoal: 1000,
      watchHours365d: watch365,
      watchHourGoal: 4000,
      shortsViews90d: shorts,
      shortsGoal: 10_000_000,
    } : null,
    nextMoves: moves,
  }
}

export function socialStory(biz: { slug: string; kind: string }, metrics: Record<string, WeeklyMetric> | null | undefined): SocialStory | null {
  if (!metrics) return null
  const raw = bag(metrics)
  const fromList = readPlatformList(raw.platforms)
  const fromFlat = readFlatPlatforms(raw)
  const merged = mergePlatforms(fromList.length ? fromList : fromFlat)
  const moves = stringList(raw.next_moves ?? raw.nextMoves)
  const hasFollowers = merged.some((row) => row.followers != null)
  if (!hasFollowers && !moves.length) return null
  if (!isSocialBusiness(biz) && !hasFollowers) return null
  return { platforms: hasFollowers ? merged : [], nextMoves: moves }
}

function readPlatformList(value: unknown): SocialPlatform[] {
  if (!Array.isArray(value)) return []
  const rows: SocialPlatform[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.platform !== 'string' || !row.platform.trim()) continue
    const followers = typeof row.followers === 'number' && Number.isFinite(row.followers) ? row.followers : null
    rows.push({
      platform: canonicalPlatform(row.platform),
      handle: typeof row.handle === 'string' && row.handle.trim() ? row.handle.trim() : null,
      followers,
      delta: typeof row.delta === 'number' && Number.isFinite(row.delta) ? row.delta : null,
      note: typeof row.note === 'string' && row.note.trim() ? row.note.trim() : null,
    })
  }
  return rows
}

function readFlatPlatforms(metrics: Record<string, unknown>): SocialPlatform[] {
  const entries = Object.entries(metrics)
  const rows: SocialPlatform[] = []
  for (const spec of CANONICAL) {
    const match = entries.find(([key, value]) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return false
      const normalized = key.toLowerCase().replace(/[\s-]+/g, '_')
      return spec.keys.some((name) => normalized === name || normalized === `${name}_followers`)
    })
    if (!match) continue
    const deltaKey = entries.find(([key, value]) => {
      if (typeof value !== 'number') return false
      const normalized = key.toLowerCase().replace(/[\s-]+/g, '_')
      return spec.keys.some((name) => normalized === `${name}_delta`)
    })
    rows.push({
      platform: spec.name,
      handle: null,
      followers: match[1] as number,
      delta: deltaKey ? deltaKey[1] as number : null,
      note: null,
    })
  }
  return rows
}

function mergePlatforms(rows: SocialPlatform[]): SocialPlatform[] {
  const byName = new Map<string, SocialPlatform>()
  const extras: SocialPlatform[] = []
  for (const row of rows) {
    const known = CANONICAL.some((spec) => spec.name === row.platform)
    if (!known) {
      extras.push(row)
      continue
    }
    const current = byName.get(row.platform)
    if (!current || (current.followers == null && row.followers != null)) byName.set(row.platform, row)
  }
  const ordered = CANONICAL.map((spec) => byName.get(spec.name) ?? {
    platform: spec.name, handle: null, followers: null, delta: null, note: null,
  })
  return [...ordered, ...extras]
}
