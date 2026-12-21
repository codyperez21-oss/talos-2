import { describe, expect, it } from 'vitest'
import { ingest } from '../server/domain/ingest'
import { channelStory, socialStory } from '../server/domain/numbers-story'
import { numbersPayload } from '../server/domain/read'
import { id } from '../server/lib'
import { businesses, weeklyReports } from '../server/schema'
import { makeWorld } from './helpers'

describe('numbers stories', () => {
  it('reads YouTube gates and the five follower counts from weekly metrics', () => {
    const channel = channelStory({ slug: 'biz-docket', kind: 'channel' }, {
      subscribers: 640,
      watch_hours_365d: 2100,
      Views: 2400,
      next_moves: ['Pin the explainer.'],
    })
    expect(channel?.views).toBe(2400)
    expect(channel?.monetization).toMatchObject({ subscribers: 640, subscriberGoal: 1000, watchHours365d: 2100, watchHourGoal: 4000, shortsViews90d: null })
    expect(channel?.nextMoves).toEqual(['Pin the explainer.'])

    const shorts = channelStory({ slug: 'docket', kind: 'channel' }, { monetization: { subscribers: 100, shorts_views_90d: 50 } })
    expect(shorts?.monetization?.shortsViews90d).toBe(50)
    expect(shorts?.monetization?.watchHours365d).toBeNull()

    const social = socialStory({ slug: 'biz-rvltn', kind: 'social' }, {
      instagram_followers: 10,
      linkedin: 20,
      tiktok_followers: 30,
      threads: 40,
      x_followers: 50,
      next_moves: ['Post the clip.'],
    })
    expect(social?.platforms.map((row) => [row.platform, row.followers])).toEqual([
      ['Instagram', 10], ['LinkedIn', 20], ['TikTok', 30], ['Threads', 40], ['X', 50],
    ])
    expect(social?.nextMoves).toEqual(['Post the clip.'])
    expect(channelStory({ slug: 'practice', kind: 'practice' }, { Views: 10 })).toBeNull()
    expect(channelStory({ slug: 'social', kind: 'social' }, { Posts: 1, next_moves: ['Post the clip.'] })).toBeNull()
  })

  it('puts the docket and social stories on the numbers payload', async () => {
    const world = await makeWorld()
    try {
      const channelId = id()
      await world.db.insert(businesses).values({
        id: channelId, tenantId: world.tenantId, slug: 'docket', name: 'White Collar Docket', kind: 'channel', deityName: 'Channel', glyph: 'E', hue: 18, sortOrder: 6,
      })
      await world.db.insert(weeklyReports).values([
        {
          id: id(), tenantId: world.tenantId, businessId: channelId, botSlug: 'endeavour', weekOf: '2026-12-14',
          title: 'Channel', summary: 'Up',
          metrics: { Views: 2400, Subscribers: 640, WatchHours: 180, PublicVideos: 42, watch_hours_365d: 2100, next_moves: ['Pin the explainer.'] },
          prevMetrics: { Views: 2100 },
        },
        {
          id: id(), tenantId: world.tenantId, businessId: world.socialId, botSlug: 'pheme', weekOf: '2026-12-14',
          title: 'Social', summary: 'Up',
          metrics: {
            Posts: 8,
            platforms: [
              { platform: 'Instagram', handle: '@rvltn', followers: 1840, delta: 36 },
              { platform: 'X', handle: '@rvltn', followers: 980 },
            ],
            next_moves: ['Reply today.'],
          },
          prevMetrics: { Posts: 6 },
        },
      ])
      const payload = await numbersPayload(world.db, world.tenantId, new Date('2026-12-21T15:00:00.000Z'))
      const docket = payload.businesses.find((row) => row.slug === 'docket')
      expect(docket?.channel).toMatchObject({ views: 2400, subscribers: 640, watchHours: 180, publicVideos: 42 })
      expect(docket?.channel?.monetization?.watchHours365d).toBe(2100)
      expect(docket?.channel?.nextMoves).toEqual(['Pin the explainer.'])
      expect(docket?.metrics.some((metric) => metric.label === 'next_moves')).toBe(false)
      expect(docket?.metrics.some((metric) => metric.label === 'watch_hours_365d')).toBe(false)
      expect(docket?.metrics.map((metric) => metric.label)).toContain('Views')
      const social = payload.businesses.find((row) => row.slug === 'social')
      expect(social?.social?.platforms.map((row) => row.platform)).toEqual(['Instagram', 'LinkedIn', 'TikTok', 'Threads', 'X'])
      expect(social?.social?.platforms[0]).toMatchObject({ followers: 1840, delta: 36, handle: '@rvltn' })
      expect(social?.social?.nextMoves).toEqual(['Reply today.'])
      expect(social?.metrics.map((metric) => metric.label)).toContain('Posts')

      const rejected = await ingest(world.db, world.hermes, {
        request_id: 'week-bad',
        events: [{ type: 'weekly_report', bot: 'pheme', week_of: '2026-12-21', metrics: { Posts: 1, junk: { nope: true } } }],
      })
      expect('rejected' in rejected && rejected.rejected[0]?.error).toBe('bad_metrics')
      const accepted = await ingest(world.db, world.hermes, {
        request_id: 'week-ok',
        events: [{
          type: 'weekly_report', bot: 'pheme', week_of: '2026-12-21', summary: 'Followers',
          metrics: { Posts: 3, platforms: [{ platform: 'TikTok', followers: 10, handle: '@rvltn' }], next_moves: ['Post the clip.'] },
        }],
      })
      expect(accepted).toMatchObject({ accepted: 1, rejected: [] })
    } finally {
      await world.close()
    }
  })
})
