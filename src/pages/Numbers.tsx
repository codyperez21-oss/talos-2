import { useEffect, useState } from 'react'
import { api, money } from '../lib/api'

type Metric = { label: string; value: number; unit?: string; prev?: number; points?: { date: string; value: number }[] }
type Card = { id: string; name: string; glyph: string; hue: number; kind: string; metrics: Metric[] }

export function Numbers() {
  const [data, setData] = useState<{ businesses: Card[] } | null>(null)
  useEffect(() => { api<{ businesses: Card[] }>('/api/ui/numbers').then(setData) }, [])
  if (!data) return <section className="page"><p className="kicker">Numbers</p></section>
  return (
    <section className="page">
      <p className="kicker">Pulse</p>
      <h2 className="display">Numbers</h2>
      <div className="grid cards">
        {data.businesses.map((business) => (
          <article className="card" key={business.id}>
            <div className="glyph" style={{ ['--hue' as string]: business.hue }}>{business.glyph}</div>
            <h3>{business.name}</h3>
            {business.metrics.map((metric) => (
              <p key={metric.label}><span className="metric">{metric.unit === 'usd' ? money(metric.value * 100) : metric.value}</span><br />{metric.label}{metric.prev != null ? <span className="muted"> · prior {metric.prev}</span> : null}</p>
            ))}
          </article>
        ))}
      </div>
    </section>
  )
}
