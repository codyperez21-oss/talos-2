import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, money } from '../lib/api'

type ClientRow = { id: string; name: string; status: string; clientType: string; phone: string | null; package: { left: number; purchased: number } | null; lastSession: string | null; owedCents: number }
type Payload = { business: { name: string; glyph: string; rates: { initial_cents?: number; session_cents?: number } }; clients: ClientRow[] }

export function Clients() {
  const [data, setData] = useState<Payload | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => { api<Payload>('/api/ui/clients').then(setData) }, [])
  if (!data) return <section className="page"><p className="kicker">Clients</p></section>
  const rows = data.clients.filter((row) => row.name.toLowerCase().includes(q.toLowerCase()))
  return (
    <section className="page">
      <p className="kicker">{data.business.glyph} {data.business.name}</p>
      <h2 className="display">People</h2>
      <p className="muted">Initial {money(data.business.rates.initial_cents ?? 0)} · session {money(data.business.rates.session_cents ?? 0)}. Notes here stay non-clinical.</p>
      <input className="field" placeholder="Find a person" value={q} onChange={(event) => setQ(event.target.value)} />
      <div className="list" style={{ marginTop: 12 }}>
        {rows.map((row) => (
          <Link key={row.id} to={`/clients/${row.id}`} className="card person">
            <span><strong>{row.name}</strong><p className="muted">{row.clientType} · {row.status}{row.phone ? ` · ${row.phone}` : ''}</p></span>
            <span className="muted">{row.package ? `${row.package.left} left` : 'No package'}{row.owedCents ? ` · ${money(row.owedCents)} open` : ''}</span>
          </Link>
        ))}
      </div>
    </section>
  )
}
