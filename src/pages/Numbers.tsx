import { useEffect, useState } from 'react'
import { api, money } from '../lib/api'
import { formatNum, humanLabel, useCount } from '../lib/present'
import { Area } from '../components/Area'
import { Mark } from '../components/Mark'
import { SharesView, type Shares } from '../components/Shares'
import { ClinicOverview, type Overview, type PartnerPayouts } from '../components/ClinicMoney'

type Metric = { label: string; value: number; unit?: string; prev?: number; points?: { date: string; value: number }[] }
type ChannelStory = {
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
type SocialStory = {
  platforms: { platform: string; handle: string | null; followers: number | null; delta: number | null; note: string | null }[]
  nextMoves: string[]
}
type Card = {
  id: string
  name: string
  glyph: string
  hue: number
  kind: string
  metrics: Metric[]
  channel: ChannelStory | null
  social: SocialStory | null
}
type Payload = {
  businesses: Card[]
  shares: Shares | null
  clinicTotals: { overview: Overview; partnerPayouts: PartnerPayouts } | null
}

export function Numbers() {
  const [period, setPeriod] = useState<string | null>(null)
  const [data, setData] = useState<Payload | null>(null)
  const load = (next = period) => api<Payload>(`/api/ui/numbers${next ? `?period=${encodeURIComponent(next)}` : ''}`).then(setData)
  useEffect(() => { load() }, [])
  if (!data) return <section className="page"><p className="kicker">Numbers</p></section>
  return (
    <section className="page">
      <p className="kicker">Pulse</p>
      <h2 className="display">Numbers</h2>
      <div className="meander" />
      {data.clinicTotals ? <ClinicOverview overview={data.clinicTotals.overview} /> : null}
      {data.shares ? <SharesView shares={data.shares} onPeriod={(next) => { setPeriod(next); load(next) }} /> : null}
      <div className="numbers">
        {data.businesses.map((business) => (
          <article className="card" key={business.id}>
            <div className="queue-top">
              <Mark glyph={business.glyph} hue={business.hue} />
              <h3>{business.name}</h3>
            </div>
            {business.channel ? <ChannelBlock story={business.channel} /> : null}
            {business.social ? <SocialBlock story={business.social} /> : null}
            <div className="stat-row">
              {statMetrics(business).map((metric) => (
                <div className="stat" key={metric.label}>
                  <Count value={metric.value} unit={metric.unit} />
                  <p>{humanLabel(metric.label)}</p>
                  <Delta value={metric.value} prev={metric.prev} />
                </div>
              ))}
            </div>
            {business.metrics.filter((metric) => (metric.points?.length ?? 0) > 1).map((metric) => (
              <div className="chart-block" key={metric.label}>
                <p className="kicker">{humanLabel(metric.label)}</p>
                <Area points={metric.points ?? []} />
              </div>
            ))}
          </article>
        ))}
      </div>
    </section>
  )
}

function ChannelBlock({ story }: { story: ChannelStory }) {
  return (
    <div className="story-block">
      <p className="kicker">YouTube</p>
      <div className="stat-row">
        <Mini label="Views" value={story.views} />
        <Mini label="Subscribers" value={story.subscribers} />
        <Mini label="Watch hours" value={story.watchHours} />
        <Mini label="Public videos" value={story.publicVideos} />
      </div>
      {story.monetization ? <Monetization story={story.monetization} /> : null}
      <Moves title="What to try next" moves={story.nextMoves} />
    </div>
  )
}

function Monetization({ story }: { story: NonNullable<ChannelStory['monetization']> }) {
  return (
    <div className="meter-block">
      <p className="kicker">YouTube monetization</p>
      <Meter label="Subscribers" value={story.subscribers} goal={story.subscriberGoal} />
      {story.watchHours365d != null ? <Meter label="Valid watch hours, 365d" value={story.watchHours365d} goal={story.watchHourGoal} /> : null}
      {story.shortsViews90d != null ? <Meter label="Valid Shorts views, 90d" value={story.shortsViews90d} goal={story.shortsGoal} goalLabel="10M" /> : null}
      <p className="muted fan-note">Fan funding opens at 500 subscribers and 3,000 watch hours.</p>
    </div>
  )
}

function SocialBlock({ story }: { story: SocialStory }) {
  return (
    <div className="story-block">
      <p className="kicker">RVLTN follower counts</p>
      {story.platforms.map((row) => (
        <div className="platform-row" key={row.platform}>
          <div>
            <strong>{row.platform}</strong>
            {row.handle ? <p className="muted">{row.handle}</p> : null}
            {row.note ? <p className="muted">{row.note}</p> : null}
          </div>
          <div>
            <p>{row.followers == null ? '—' : formatNum(row.followers)}</p>
            {row.delta == null ? null : <p className={row.delta > 0 ? 'delta up' : row.delta < 0 ? 'delta down' : 'delta flat'}>{row.delta > 0 ? '↑' : row.delta < 0 ? '↓' : '→'} {formatNum(Math.abs(row.delta))}</p>}
          </div>
        </div>
      ))}
      <Moves title="What to try next" moves={story.nextMoves} />
    </div>
  )
}

function Moves({ title, moves }: { title: string; moves: string[] }) {
  if (!moves.length) return null
  return (
    <div>
      <p className="kicker">{title}</p>
      <ol className="next-moves">
        {moves.map((move) => <li key={move}>{move}</li>)}
      </ol>
    </div>
  )
}

function Mini({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="stat">
      <span className="metric">{value == null ? '—' : formatNum(value)}</span>
      <p>{label}</p>
    </div>
  )
}

function Meter({ label, value, goal, goalLabel }: { label: string; value: number; goal: number; goalLabel?: string }) {
  const pct = goal > 0 ? Math.max(0, Math.min(100, (value / goal) * 100)) : 0
  return (
    <div className="meter">
      <div className="row">
        <span>{label}</span>
        <span className="muted">{formatNum(value)} / {goalLabel ?? formatNum(goal)}</span>
      </div>
      <div className="meter-track" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={goal} aria-label={label}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function statMetrics(business: Card): Metric[] {
  const hidden = new Set<string>()
  if (business.channel) {
    for (const label of ['views', 'subscribers', 'watchhours', 'publicvideos', 'videos', 'watch_hours_365d', 'shorts_views_90d']) hidden.add(label)
  }
  if (business.social?.platforms.length) {
    for (const label of ['instagram', 'instagram_followers', 'linkedin', 'linkedin_followers', 'tiktok', 'tiktok_followers', 'threads', 'threads_followers', 'x', 'x_followers', 'twitter', 'twitter_followers']) hidden.add(label)
  }
  return business.metrics.filter((metric) => !hidden.has(metric.label.toLowerCase()))
}

function Count({ value, unit }: { value: number; unit?: string }) {
  const shown = useCount(value)
  const rounded = Number.isInteger(value) ? Math.round(shown) : shown
  return <span className="metric">{unit === 'usd' ? money(rounded * 100) : formatNum(rounded)}</span>
}

function Delta({ value, prev }: { value: number; prev?: number }) {
  if (prev == null) return null
  const diff = value - prev
  if (diff === 0) return <p className="delta flat">→ same</p>
  const up = diff > 0
  return <p className={up ? 'delta up' : 'delta down'}>{up ? '↑' : '↓'} {formatNum(Math.abs(diff))}</p>
}
