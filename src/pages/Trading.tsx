import { useEffect, useState } from 'react'
import { api, money } from '../lib/api'
import { Mark } from '../components/Mark'

type Plan = { name: string; cash?: number; dayPnl?: number; benchmark?: string; positions?: { symbol: string; side: string; qty: number; note: string }[] }
type Payload = { paper: boolean; stale: boolean; updatedAt: string | null; business?: { name: string; glyph: string }; plans?: Plan[] }

export function Trading() {
  const [data, setData] = useState<Payload | null>(null)
  useEffect(() => { api<Payload>('/api/ui/trading').then(setData) }, [])
  if (!data) return <section className="page"><p className="kicker">Paper</p></section>
  return (
    <section className="page">
      <div className="queue-top">
        {data.business?.glyph ? <Mark glyph={data.business.glyph} /> : null}
        <div>
          <p className="kicker">{data.business?.name} · paper only</p>
          <h2 className="display">Fortune, unread as an order</h2>
        </div>
      </div>
      <p className="lede">This page displays what the trading bot posts. It cannot place a trade.</p>
      {data.stale ? <p className="pill hold">The snapshot is older than half an hour while the market is open.</p> : null}
      <p className="muted">{data.updatedAt ? `Updated ${new Date(data.updatedAt).toLocaleString()}` : 'No snapshot yet.'}</p>
      {(data.plans ?? []).map((plan) => (
        <article className="card" key={plan.name}>
          <h3>{plan.name}</h3>
          <p>{plan.cash != null ? money(plan.cash * 100) : ''} {plan.dayPnl != null ? `· day ${money(plan.dayPnl * 100)}` : ''}</p>
          <p className="muted">{plan.benchmark}</p>
          <table><tbody>{(plan.positions ?? []).map((position) => <tr key={position.symbol}><td>{position.symbol}</td><td>{position.side}</td><td>{position.qty}</td><td>{position.note}</td></tr>)}</tbody></table>
        </article>
      ))}
    </section>
  )
}
