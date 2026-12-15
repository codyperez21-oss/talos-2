import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, money } from '../lib/api'
import { prettyPhone } from '../lib/present'
import { Mark } from '../components/Mark'

type ClientRow = { id: string; name: string; status: string; clientType: string; phone: string | null; package: { left: number; purchased: number } | null; lastSession: string | null; owedCents: number }
type Payload = { business: { name: string; glyph: string; hue?: number; rates: { initial_cents?: number; session_cents?: number } }; clients: ClientRow[] }

export function Clients() {
  const [data, setData] = useState<Payload | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => { api<Payload>('/api/ui/clients').then(setData) }, [])
  if (!data) return <section className="page"><p className="kicker">Clients</p></section>
  const rows = data.clients.filter((row) => row.name.toLowerCase().includes(q.toLowerCase()))
  return (
    <section className="page">
      <div className="queue-top">
        <Mark glyph={data.business.glyph} hue={data.business.hue ?? 32} />
        <div>
          <p className="kicker">{data.business.name}</p>
          <h2 className="display">People</h2>
        </div>
      </div>
      <p className="lede">Initial {money(data.business.rates.initial_cents ?? 0)} · session {money(data.business.rates.session_cents ?? 0)}. Notes here stay non-clinical.</p>
      <input className="field" placeholder="Find a person" value={q} onChange={(event) => setQ(event.target.value)} aria-label="Find a person" />
      <div className="people" style={{ marginTop: 14 }}>
        {rows.map((row) => {
          const ratio = row.package && row.package.purchased > 0 ? Math.max(0, Math.min(1, row.package.left / row.package.purchased)) : 0
          return (
            <Link key={row.id} to={`/clients/${row.id}`} className="card person">
              <span className="avatar" aria-hidden="true">{row.name.slice(0, 1)}</span>
              <span style={{ flex: 1 }}>
                <span className="who-line"><strong>{row.name}</strong><span className={`chip ${row.status}`}>{row.status}</span></span>
                <p className="muted">{row.clientType}{row.phone ? ` · ${prettyPhone(row.phone)}` : ''}</p>
                <p className="muted">{row.package ? `${row.package.left} of ${row.package.purchased} sessions left` : 'No package'}{row.owedCents ? ` · ${money(row.owedCents)} open` : ''}</p>
                {row.package ? <div className="meter" aria-hidden="true"><span style={{ width: `${ratio * 100}%` }} /></div> : null}
              </span>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
