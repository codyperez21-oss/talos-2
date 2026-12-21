import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, money } from '../lib/api'
import { Area } from '../components/Area'

type ShareGroup = { id: string; name: string; partnerLabel: string; partnerPercent: number }
type Detail = {
  clinic: {
    id: string
    name: string
    contactName: string | null
    phone: string | null
    email: string | null
    address: string | null
    cadenceDays: number
    status: string
    relationshipSummary: string | null
  }
  shareGroup: ShareGroup | null
  summary: {
    grossCents: number
    earnedCents: number
    partnerCents: number
    mineCents: number
    orderCount: number
    avgOrderCents: number
    daysSinceLastOrder: number | null
    lastOrderDate: string | null
  }
  orders: {
    id: string
    orderNumber: string
    orderDate: string | null
    source: string
    orderStatus: string | null
    commissionStatus: string | null
    orderTotalCents: number
    earnedCents: number
    partnerCents: number
    mineCents: number
    items: { product: string; sku: string | null; qty: number; unitPriceCents: number; lineTotalCents: number }[]
  }[]
  movers: { product: string; sku: string | null; totalQty: number; spendCents: number; orderCount: number; lastOrdered: string | null }[]
  trends: { period: string; grossCents: number; orderCount: number; commissionCents: number }[]
  averageDaysBetween: number | null
  insights: { id: string; tone: 'alert' | 'idea'; title: string; text: string }[]
}

export function ClinicPage() {
  const { id } = useParams()
  const [data, setData] = useState<Detail | null>(null)
  const [saving, setSaving] = useState(false)
  const load = () => api<Detail>(`/api/ui/clinics/${id}`).then(setData)
  useEffect(() => { setData(null); load() }, [id])
  async function toggleSplit(enabled: boolean) {
    setSaving(true)
    try {
      const next = await api<Detail>(`/api/ui/clinics/${id}`, { method: 'PATCH', body: JSON.stringify({ split50: enabled }) })
      setData(next)
    } finally {
      setSaving(false)
    }
  }
  if (!data) return <section className="page"><p className="kicker">Clinic</p></section>
  const splitOn = data.shareGroup?.partnerPercent === 50
  return (
    <section className="page">
      <p className="kicker"><Link to="/clinics">Clinics</Link> · {data.clinic.status}</p>
      <div className="row">
        <h2 className="display">{data.clinic.name}</h2>
        {data.shareGroup ? <span className="chip split-badge">{data.shareGroup.partnerPercent}% Partner Split</span> : null}
      </div>
      <p className="muted">{[data.clinic.contactName, data.clinic.phone, data.clinic.email, data.clinic.address].filter(Boolean).join(' · ')}</p>
      {data.clinic.relationshipSummary ? <p>{data.clinic.relationshipSummary}</p> : null}
      <div className="row">
        {splitOn ? (
          <button type="button" className="quiet" disabled={saving} onClick={() => toggleSplit(false)}>Remove 50% partner split</button>
        ) : (
          <button type="button" className="solid" disabled={saving} onClick={() => toggleSplit(true)}>Mark 50% partner split</button>
        )}
        {data.shareGroup && !splitOn ? (
          <button type="button" className="quiet" disabled={saving} onClick={() => toggleSplit(false)}>Remove partner split</button>
        ) : null}
      </div>
      <div className="stat-row">
        <Stat label="Gross sales" value={money(data.summary.grossCents)} />
        <Stat label="Commission earned" value={money(data.summary.earnedCents)} />
        <Stat label={data.shareGroup ? `Partner share ${data.shareGroup.partnerPercent}%` : 'Partner share'} value={money(data.summary.partnerCents)} />
        <Stat label="Your net" value={money(data.summary.mineCents)} />
        <Stat label="Orders" value={String(data.summary.orderCount)} />
      </div>
      <p className="muted">
        Average order {money(data.summary.avgOrderCents)}
        {data.summary.daysSinceLastOrder != null ? ` · ${data.summary.daysSinceLastOrder} days since the last order` : ''}
        {data.averageDaysBetween != null ? ` · about ${data.averageDaysBetween} days between orders` : ''}
      </p>
      <div className="meander" />
      <div className="split">
        <section className="card">
          <h3>Insights and suggestions</h3>
          {data.insights.map((note) => (
            <article key={note.id}>
              <p><span className={note.tone === 'alert' ? 'pill hold' : 'pill good'}>{note.title}</span></p>
              <p>{note.text}</p>
            </article>
          ))}
        </section>
        <section className="card">
          <h3>Biggest movers</h3>
          {data.movers.length ? data.movers.map((row) => (
            <div className="platform-row" key={`${row.product}:${row.sku ?? ''}`}>
              <div>
                <strong>{row.product}</strong>
                <p className="muted">{row.sku ?? 'No SKU'} · {row.orderCount} orders{row.lastOrdered ? ` · last ${row.lastOrdered}` : ''}</p>
              </div>
              <div>
                <p>{row.totalQty} units</p>
                <p className="muted">{money(row.spendCents)}</p>
              </div>
            </div>
          )) : <p className="muted">No line items yet.</p>}
        </section>
      </div>
      <section className="card">
        <h3>Ordering trends</h3>
        {data.trends.length >= 2 ? <Area points={data.trends.map((point) => ({ date: point.period, value: point.grossCents }))} /> : null}
        {data.trends.length ? data.trends.map((point) => (
          <div className="platform-row" key={point.period}>
            <strong>{point.period}</strong>
            <span>{money(point.grossCents)} · {point.orderCount} orders · commission {money(point.commissionCents)}</span>
          </div>
        )) : <p className="muted">No dated orders yet.</p>}
      </section>
      <section>
        <h3>Order history</h3>
        {data.orders.map((order) => (
          <article className="card order-block" key={order.id}>
            <div className="row">
              <h3>{order.orderNumber}</h3>
              <span className="chip">{sourceLabel(order.source)}</span>
              {order.orderStatus ? <span className="chip">{order.orderStatus}</span> : null}
              {order.commissionStatus ? <span className={order.commissionStatus === 'pending' ? 'chip hold' : 'chip active'}>{order.commissionStatus}</span> : null}
            </div>
            <p className="muted">{order.orderDate ?? 'No date'}</p>
            <p>Gross {money(order.orderTotalCents)} · commission {money(order.earnedCents)} · partner {money(order.partnerCents)} · yours {money(order.mineCents)}</p>
            {order.items.length ? (
              <ul className="order-lines">
                {order.items.map((item) => (
                  <li key={`${order.id}:${item.product}:${item.sku ?? ''}`}>
                    <span>{item.product}{item.sku ? ` · ${item.sku}` : ''} · {item.qty} × {money(item.unitPriceCents)}</span>
                    <span>{money(item.lineTotalCents)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">No line items on this order.</p>}
          </article>
        ))}
        {data.orders.length ? null : <p className="muted">No orders yet.</p>}
      </section>
    </section>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="stat"><span className="metric">{value}</span><p>{label}</p></div>
}

function sourceLabel(source: string): string {
  if (source === 'path') return 'Path'
  if (source === 'everest') return 'Everest'
  return source
}
