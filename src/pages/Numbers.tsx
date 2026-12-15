import { useEffect, useState } from 'react'
import { api, money } from '../lib/api'
import { formatNum, humanLabel, useCount } from '../lib/present'
import { Area } from '../components/Area'
import { Mark } from '../components/Mark'
import { SharesView, type Shares } from '../components/Shares'

type Metric = { label: string; value: number; unit?: string; prev?: number; points?: { date: string; value: number }[] }
type Card = { id: string; name: string; glyph: string; hue: number; kind: string; metrics: Metric[] }

export function Numbers() {
  const [period, setPeriod] = useState<string | null>(null)
  const [data, setData] = useState<{ businesses: Card[]; shares: Shares | null } | null>(null)
  const load = (next = period) => api<{ businesses: Card[]; shares: Shares | null }>(`/api/ui/numbers${next ? `?period=${encodeURIComponent(next)}` : ''}`).then(setData)
  useEffect(() => { load() }, [])
  if (!data) return <section className="page"><p className="kicker">Numbers</p></section>
  return (
    <section className="page">
      <p className="kicker">Pulse</p>
      <h2 className="display">Numbers</h2>
      <div className="meander" />
      {data.shares ? <SharesView shares={data.shares} onPeriod={(next) => { setPeriod(next); load(next) }} /> : null}
      <div className="numbers">
        {data.businesses.map((business) => (
          <article className="card" key={business.id}>
            <div className="queue-top">
              <Mark glyph={business.glyph} hue={business.hue} />
              <h3>{business.name}</h3>
            </div>
            <div className="stat-row">
              {business.metrics.map((metric) => (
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
