import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, money } from '../lib/api'
import { dayLabel, formatNum, humanLabel, monthLabel, useCount } from '../lib/present'
import { Area } from '../components/Area'
import { Mark } from '../components/Mark'
import { PartnerPayoutCard, type PartnerPayouts } from '../components/ClinicMoney'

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
type NumbersPayload = {
  businesses: Card[]
}
type Period = 'this' | 'last' | 'ytd'
type RevenuePayload = {
  period: Period
  currentPeriod: string
  previousPeriod: string
  year: string
  rvltn: {
    name: string
    salesCents: number
    packageSalesCents: number
    sessionSalesCents: number
    travelCents: number
    collectedCents: number
    unknownPriceCount: number
    priceNeededCount: number
    packageCount: number
    completedSessions: number
    trend: { period: string; value: number }[]
    packages: { id: string; clientId: string; client: string; sessionType: string; priceCents: number | null; travelFeeCents: number; purchasedOn: string | null }[]
    payments: { id: string; client: string; label: string; paidCents: number; paidOn: string | null; method: string | null }[]
    travel: { id: string; client: string; travelFeeCents: number; on: string | null; kind: 'package' | 'session' }[]
    byClient: {
      clientId: string
      name: string
      serviceType: string
      billingMode: string
      count: number
      countLabel: 'packages' | 'sessions'
      serviceCents: number
      travelCents: number
      salesCents: number
      packages: number
      sessions: number
      priceNeededCount: number
      lines: { id: string; on: string | null; kind: 'package' | 'session' | 'travel' | 'price_needed'; label: string; amountCents: number | null }[]
    }[]
  } | null
  replete: {
    name: string
    grossCents: number
    commissionCents: number
    partnerCents: number
    mineCents: number
    paidCents: number
    pendingCents: number
    orderCount: number
    partnerOwedCents: number
    trend: { period: string; value: number }[]
    orders: { id: string; clinicId: string | null; clinic: string; orderNumber: string; orderDate: string | null; source: string; commissionStatus: string | null; orderTotalCents: number; earnedCents: number; partnerCents: number; mineCents: number; partnerPercent: number }[]
    groups: { id: string; name: string; partnerLabel: string; partnerPercent: number; commissionCents: number; partnerCents: number; mineCents: number }[]
    ungrouped: { commissionCents: number; mineCents: number }
    partnerPayouts: PartnerPayouts
  } | null
}

const PERIODS: { id: Period; label: string }[] = [
  { id: 'this', label: 'This month' },
  { id: 'last', label: 'Last month' },
  { id: 'ytd', label: 'YTD' },
]

export function Numbers() {
  const [period, setPeriod] = useState<Period>('ytd')
  const [openClientId, setOpenClientId] = useState<string | null>(null)
  const [numbers, setNumbers] = useState<NumbersPayload | null>(null)
  const [revenue, setRevenue] = useState<RevenuePayload | null>(null)
  useEffect(() => { api<NumbersPayload>('/api/ui/numbers').then(setNumbers) }, [])
  useEffect(() => { setOpenClientId(null); api<RevenuePayload>(`/api/ui/revenue?period=${period}`).then(setRevenue) }, [period])
  if (!numbers || !revenue) return <section className="page"><p className="kicker">Numbers</p></section>
  const others = numbers.businesses.filter((business) => business.kind !== 'practice' && business.kind !== 'outreach')
  const practiceCard = numbers.businesses.find((business) => business.kind === 'practice')
  const outreachCard = numbers.businesses.find((business) => business.kind === 'outreach')
  const periodLabel = period === 'ytd' ? `${revenue.year} YTD` : period === 'last' ? monthLabel(revenue.previousPeriod) : monthLabel(revenue.currentPeriod)
  return (
    <section className="page revenue-page">
      <p className="kicker">Pulse</p>
      <h2 className="display">Numbers</h2>
      <div className="period-switch" role="tablist" aria-label="Revenue period">
        {PERIODS.map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={period === item.id} className={period === item.id ? 'solid' : 'quiet'} onClick={() => setPeriod(item.id)}>
            {item.label}
          </button>
        ))}
      </div>
      <p className="muted">Showing {periodLabel}. RVLTN and Replete RX stay in separate sections.</p>
      <div className="meander" />

      {revenue.rvltn ? (
        <section className="revenue-section">
          <p className="kicker">Practice</p>
          <h3>{revenue.rvltn.name}</h3>
          <p className="muted">Sales count package prices and per-session charges in the period. Travel fees stay in their own total. Clients are ranked by total revenue, with $0 clients at the bottom. RVLTN totals are never mixed with Replete RX.</p>
          {revenue.rvltn.unknownPriceCount ? <p className="muted">{revenue.rvltn.unknownPriceCount === 1 ? '1 package in this period has an unknown price and is not included in sales.' : `${revenue.rvltn.unknownPriceCount} packages in this period have an unknown price and are not included in sales.`}</p> : null}
          {revenue.rvltn.priceNeededCount ? <p className="muted">{revenue.rvltn.priceNeededCount === 1 ? '1 completed session still needs a price.' : `${revenue.rvltn.priceNeededCount} completed sessions still need a price.`}</p> : null}
          <div className="stat-row">
            <Stat label="Sales" value={money(revenue.rvltn.salesCents)} />
            <Stat label="Packages" value={money(revenue.rvltn.packageSalesCents)} />
            <Stat label="Sessions" value={money(revenue.rvltn.sessionSalesCents)} />
            <Stat label="Travel fees" value={money(revenue.rvltn.travelCents)} />
            <Stat label="Collected" value={money(revenue.rvltn.collectedCents)} />
            <Stat label="Completed sessions" value={String(revenue.rvltn.completedSessions)} />
            {practiceCard?.metrics.filter((metric) => metric.label === 'Active clients').map((metric) => (
              <Stat key={metric.label} label="Active clients" value={String(metric.value)} />
            ))}
          </div>
          {revenue.rvltn.trend.length >= 2 ? (
            <div className="chart-block">
              <p className="kicker">Monthly sales</p>
              <Area points={revenue.rvltn.trend.map((point) => ({ date: point.period, value: point.value }))} />
            </div>
          ) : null}
          <h4>Clients by revenue</h4>
          <p className="muted">Every RVLTN client for {periodLabel}, ranked from most to least total. Total is service plus travel.</p>
          <div className="table-wrap desktop-table">
            <table className="money-table client-revenue-table">
              <thead><tr><th>Rank</th><th>Client</th><th>Type</th><th className="num">Count</th><th className="num">Service</th><th className="num">Travel</th><th className="num">Total</th></tr></thead>
              <tbody>
                {revenue.rvltn.byClient.length ? revenue.rvltn.byClient.map((row, index) => (
                  <ClientRevenueRows key={row.clientId} row={row} rank={index + 1} open={openClientId === row.clientId} onToggle={() => setOpenClientId(openClientId === row.clientId ? null : row.clientId)} />
                )) : <tr><td colSpan={7} className="muted">No RVLTN clients yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="client-stack">
            {revenue.rvltn.byClient.length ? revenue.rvltn.byClient.map((row, index) => (
              <article className="client-revenue-card" key={row.clientId}>
                <button type="button" className="client-revenue-hit" onClick={() => setOpenClientId(openClientId === row.clientId ? null : row.clientId)}>
                  <span className="client-rank">{index + 1}</span>
                  <span>
                    <strong>{row.name}</strong>
                    <p className="muted">{row.serviceType} · {countLabel(row)}</p>
                  </span>
                  <span className="num">{money(row.salesCents)}</span>
                </button>
                <p className="muted">Service {money(row.serviceCents)} · travel {money(row.travelCents)}</p>
                {row.priceNeededCount ? <p className="muted">{row.priceNeededCount === 1 ? '1 session needs a price' : `${row.priceNeededCount} sessions need a price`}</p> : null}
                {openClientId === row.clientId ? <ClientLines lines={row.lines} clientId={row.clientId} /> : null}
              </article>
            )) : <p className="muted">No RVLTN clients yet.</p>}
          </div>
          <h4>Package purchases</h4>
          <div className="table-wrap">
            <table className="money-table">
              <thead><tr><th>Date</th><th>Client</th><th>Type</th><th className="num">Price</th><th className="num">Travel</th></tr></thead>
              <tbody>
                {revenue.rvltn.packages.length ? revenue.rvltn.packages.map((row) => (
                  <tr key={row.id}>
                    <td>{dayLabel(row.purchasedOn)}</td>
                    <td><Link to={`/clients/${row.clientId}`}>{row.client}</Link></td>
                    <td>{row.sessionType}</td>
                    <td className="num">{row.priceCents == null ? 'unknown' : money(row.priceCents)}</td>
                    <td className="num">{row.travelFeeCents ? money(row.travelFeeCents) : '—'}</td>
                  </tr>
                )) : <tr><td colSpan={5} className="muted">No packages purchased in this period.</td></tr>}
              </tbody>
            </table>
          </div>
          <h4>Payments collected</h4>
          <div className="table-wrap">
            <table className="money-table">
              <thead><tr><th>Date</th><th>Client</th><th>Label</th><th className="num">Paid</th></tr></thead>
              <tbody>
                {revenue.rvltn.payments.length ? revenue.rvltn.payments.map((row) => (
                  <tr key={row.id}><td>{dayLabel(row.paidOn)}</td><td>{row.client}</td><td>{row.method ?? row.label}</td><td className="num">{money(row.paidCents)}</td></tr>
                )) : <tr><td colSpan={4} className="muted">No payments in this period.</td></tr>}
              </tbody>
            </table>
          </div>
          {revenue.rvltn.travel.length ? (
            <>
              <h4>Travel fees</h4>
              <div className="table-wrap">
                <table className="money-table">
                  <thead><tr><th>Date</th><th>Client</th><th>Kind</th><th className="num">Fee</th></tr></thead>
                  <tbody>
                    {revenue.rvltn.travel.map((row) => (
                      <tr key={row.id}><td>{dayLabel(row.on)}</td><td>{row.client}</td><td>{row.kind}</td><td className="num">{money(row.travelFeeCents)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {revenue.replete ? (
        <section className="revenue-section">
          <p className="kicker">Outreach</p>
          <h3>{revenue.replete.name}</h3>
          <p className="muted">Commission from clinic orders in the selected period. These figures stay separate from RVLTN.</p>
          <div className="stat-row">
            <Stat label="Commission" value={money(revenue.replete.commissionCents)} />
            <Stat label="Gross sales" value={money(revenue.replete.grossCents)} />
            <Stat label="Partner share" value={money(revenue.replete.partnerCents)} />
            <Stat label="Your net" value={money(revenue.replete.mineCents)} />
            <Stat label="Orders" value={String(revenue.replete.orderCount)} />
            <Stat label="Partner owed" value={money(revenue.replete.partnerOwedCents)} />
            {outreachCard?.metrics.filter((metric) => metric.label === 'Leads' || metric.label === 'Relationship clinics').map((metric) => (
              <Stat key={metric.label} label={metric.label} value={String(metric.value)} />
            ))}
          </div>
          <p className="muted">Paid {money(revenue.replete.paidCents)} · pending {money(revenue.replete.pendingCents)}</p>
          {revenue.replete.trend.length >= 2 ? (
            <div className="chart-block">
              <p className="kicker">Monthly commission</p>
              <Area points={revenue.replete.trend.map((point) => ({ date: point.period, value: point.value }))} />
            </div>
          ) : null}
          <div className="share-grid">
            {revenue.replete.groups.map((group) => (
              <article key={group.id}>
                <h4>{group.name}</h4>
                <p>{group.partnerLabel} · {group.partnerPercent}%</p>
                <p>Commission {money(group.commissionCents)}</p>
                <p>Mine {money(group.mineCents)} · partner {money(group.partnerCents)}</p>
              </article>
            ))}
            <article>
              <h4>Ungrouped</h4>
              <p>No partner on these clinics.</p>
              <p>Commission {money(revenue.replete.ungrouped.commissionCents)}</p>
              <p>Mine {money(revenue.replete.ungrouped.mineCents)}</p>
            </article>
          </div>
          <h4>Orders</h4>
          <div className="table-wrap">
            <table className="money-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Clinic</th>
                  <th>Order</th>
                  <th>Status</th>
                  <th className="num">Gross</th>
                  <th className="num">Commission</th>
                  <th className="num">Yours</th>
                </tr>
              </thead>
              <tbody>
                {revenue.replete.orders.length ? revenue.replete.orders.map((row) => (
                  <tr key={row.id}>
                    <td>{dayLabel(row.orderDate)}</td>
                    <td>{row.clinicId ? <Link to={`/clinics/${row.clinicId}`}>{row.clinic}</Link> : row.clinic}</td>
                    <td>{row.orderNumber}</td>
                    <td>{row.commissionStatus ?? '—'}</td>
                    <td className="num">{money(row.orderTotalCents)}</td>
                    <td className="num">{money(row.earnedCents)}</td>
                    <td className="num">{money(row.mineCents)}</td>
                  </tr>
                )) : <tr><td colSpan={7} className="muted">No orders in this period.</td></tr>}
              </tbody>
            </table>
          </div>
          <PartnerPayoutCard payouts={revenue.replete.partnerPayouts} />
        </section>
      ) : null}

      {others.length ? (
        <section className="revenue-section">
          <p className="kicker">Other businesses</p>
          <div className="numbers">
            {others.map((business) => (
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
      ) : null}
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

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="stat"><span className="metric">{value}</span><p>{label}</p></div>
}

type ClientRevenueRow = NonNullable<RevenuePayload['rvltn']>['byClient'][number]

function countLabel(row: ClientRevenueRow): string {
  const noun = row.count === 1 ? row.countLabel.slice(0, -1) : row.countLabel
  return `${row.count} ${noun}`
}

function ClientLines({ lines, clientId }: { lines: ClientRevenueRow['lines']; clientId: string }) {
  if (!lines.length) return <p className="muted">No charges in this period. <Link to={`/clients/${clientId}`}>Open client</Link></p>
  return (
    <ul className="client-lines">
      {lines.map((line) => (
        <li key={line.id}>
          <span>{dayLabel(line.on)} · {line.label}</span>
          <span>{line.kind === 'price_needed' || line.amountCents == null ? 'price needed' : money(line.amountCents)}</span>
        </li>
      ))}
      <li><Link to={`/clients/${clientId}`}>Open client</Link></li>
    </ul>
  )
}

function ClientRevenueRows({ row, rank, open, onToggle }: { row: ClientRevenueRow; rank: number; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="client-revenue-row" onClick={onToggle}>
        <td>{rank}</td>
        <td><Link to={`/clients/${row.clientId}`} onClick={(event) => event.stopPropagation()}>{row.name}</Link></td>
        <td>{row.serviceType}</td>
        <td className="num">{countLabel(row)}</td>
        <td className="num">{money(row.serviceCents)}</td>
        <td className="num">{row.travelCents ? money(row.travelCents) : '—'}</td>
        <td className="num">{money(row.salesCents)}</td>
      </tr>
      {open ? (
        <tr className="line-row">
          <td colSpan={7}><ClientLines lines={row.lines} clientId={row.clientId} /></td>
        </tr>
      ) : null}
    </>
  )
}
