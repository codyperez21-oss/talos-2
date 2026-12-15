import { useEffect, useState } from 'react'
import { api, money } from '../lib/api'
import { SharesView, type Shares } from '../components/Shares'

type Clinic = {
  id: string
  name: string
  address: string | null
  cadenceDays: number
  ageDays: number | null
  overdue: boolean
  relationshipSummary: string | null
  contactName: string | null
  revenue: { grossCents: number; commissionCents: number; mineCents: number; partnerCents: number; groupName: string | null } | null
}
type Payload = {
  clinics: Clinic[]
  commissions: { earned: number; paid: number; pending: number; orders: number } | null
  shares: Shares | null
}

export function Clinics() {
  const [period, setPeriod] = useState<string | null>(null)
  const [data, setData] = useState<Payload | null>(null)
  const load = (next = period) => api<Payload>(`/api/ui/clinics${next ? `?period=${encodeURIComponent(next)}` : ''}`).then(setData)
  useEffect(() => { load() }, [])
  if (!data) return <section className="page"><p className="kicker">Relationships</p></section>
  return (
    <section className="page">
      <p className="kicker">Relationships</p>
      <h2 className="display">Clinics</h2>
      {data.commissions ? <p className="muted">Earned {money(data.commissions.earned)} · paid {money(data.commissions.paid)} · pending {money(data.commissions.pending)} · {data.commissions.orders} orders this year.</p> : null}
      {data.shares ? <SharesView shares={data.shares} onPeriod={(next) => { setPeriod(next); load(next) }} /> : null}
      <div className="list">
        {data.clinics.map((clinic) => (
          <article className="card" key={clinic.id}>
            <h3>{clinic.name} {clinic.overdue ? <span className="pill hold">Overdue</span> : null}</h3>
            <p className="muted">{clinic.contactName} · {clinic.address} · every {clinic.cadenceDays} days{clinic.ageDays != null ? ` · last touch ${clinic.ageDays}d` : ''}</p>
            <p>{clinic.relationshipSummary}</p>
            {clinic.revenue ? <p>Gross {money(clinic.revenue.grossCents)} · commission {money(clinic.revenue.commissionCents)} · mine {money(clinic.revenue.mineCents)}{clinic.revenue.partnerCents ? ` · partner ${money(clinic.revenue.partnerCents)}` : ''}{clinic.revenue.groupName ? ` · ${clinic.revenue.groupName}` : ''}</p> : null}
            <button className="quiet" onClick={() => api(`/api/ui/clinics/${clinic.id}/touch`, { method: 'POST', body: JSON.stringify({ notes: 'Touched base.' }) }).then(() => load())}>Log a touch</button>
          </article>
        ))}
      </div>
    </section>
  )
}
