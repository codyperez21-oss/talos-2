import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'

const STAGES = ['cold', 'replied', 'hot_opportunity', 'call_ready', 'reopened', 'won']
type Lead = { id: string; practiceName: string; city: string | null; status: string; needsDecision: boolean }
type Payload = {
  business?: { id: string; name: string; glyph: string; deityName: string }
  leads: Lead[]
  batches: { id: string; label: string; status: string; drafts: { id: string; status: string; firstLine: string | null }[] }[]
  blocked: { id: string; email: string; reason: string | null }[]
}

export function Outreach() {
  const [data, setData] = useState<Payload | null>(null)
  const [email, setEmail] = useState('')
  useEffect(() => { api<Payload>('/api/ui/outreach').then(setData) }, [])
  if (!data) return <section className="page"><p className="kicker">Outreach</p></section>
  return (
    <section className="page">
      <p className="kicker">{[data.business?.deityName, data.business?.name].filter(Boolean).join(' · ')}</p>
      <h2 className="display">Clinics in motion</h2>
      {data.batches.filter((batch) => batch.status === 'pending' || batch.status === 'partial' || batch.status === 'needs_reapproval').map((batch) => (
        <article className="card" key={batch.id}>
          <strong>{batch.label}</strong> is waiting in Approvals. One approval covers the batch that is on screen now.
          <p><Link to="/approvals">Open the queue</Link></p>
        </article>
      ))}
      <div className="kanban">
        {STAGES.map((stage) => (
          <div key={stage} className="card">
            <p className="kicker">{stage.replaceAll('_', ' ')}</p>
            {data.leads.filter((lead) => lead.status === stage).map((lead) => (
              <p key={lead.id}><strong>{lead.practiceName}</strong><br /><span className="muted">{lead.city}{lead.needsDecision ? ' · needs you' : ''}</span></p>
            ))}
          </div>
        ))}
      </div>
      <h3>Blocked addresses</h3>
      {data.blocked.map((row) => <p key={row.id}>{row.email} · {row.reason}</p>)}
      <form className="row" onSubmit={(event) => { event.preventDefault(); api('/api/ui/blocked', { method: 'POST', body: JSON.stringify({ businessId: data.business?.id, email }) }).then(() => api<Payload>('/api/ui/outreach').then(setData)) }}>
        <input className="field" placeholder="address to block" value={email} onChange={(event) => setEmail(event.target.value)} />
        <button className="quiet" type="submit">Block</button>
      </form>
    </section>
  )
}
