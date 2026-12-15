import { FormEvent, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api, money, when } from '../lib/api'

type Detail = {
  client: { id: string; name: string; phone: string | null; email: string | null; address: string | null; status: string; clientType: string; statusSummary: string | null }
  rates: { initial_cents?: number; initial_minutes?: number; session_cents?: number; session_minutes?: number }
  notes: { id: string; body: string; createdAt: string }[]
  packages: { id: string; sessionType: string; sessionsPurchased: number; sessionsUsed: number; left: number; priceCents: number | null; renewalStatus: string }[]
  sessions: { id: string; startsAt: string; sessionType: string; status: string; location: string | null; nonclinicalNote: string | null }[]
  payments: { id: string; label: string; amountCents: number; paidCents: number; owedCents: number }[]
}

export function ClientPage() {
  const { id } = useParams()
  const [data, setData] = useState<Detail | null>(null)
  const [note, setNote] = useState('')
  const load = () => api<Detail>(`/api/ui/clients/${id}`).then(setData)
  useEffect(() => { load() }, [id])
  async function addNote(event: FormEvent) {
    event.preventDefault()
    await api(`/api/ui/clients/${id}/notes`, { method: 'POST', body: JSON.stringify({ body: note }) })
    setNote('')
    load()
  }
  if (!data) return <section className="page"><p className="kicker">Client</p></section>
  return (
    <section className="page">
      <p className="kicker">{data.client.clientType} · {data.client.status}</p>
      <h2 className="display">{data.client.name}</h2>
      <p className="muted">{[data.client.phone, data.client.email, data.client.address].filter(Boolean).join(' · ')}</p>
      {data.client.statusSummary ? <p>{data.client.statusSummary}</p> : null}
      <p className="muted">Rates on file: {money(data.rates.initial_cents ?? 0)} / {data.rates.initial_minutes ?? 0} min, then {money(data.rates.session_cents ?? 0)} / {data.rates.session_minutes ?? 0} min.</p>
      <div className="meander" />
      <div className="split">
        <div>
          <h3>Notes</h3>
          {data.notes.map((item) => <article className="card" key={item.id}><p>{item.body}</p><p className="muted">{when(item.createdAt)}</p></article>)}
          <form onSubmit={addNote} className="grid">
            <textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Non-clinical note" />
            <button className="solid" type="submit">Add note</button>
          </form>
        </div>
        <div>
          <h3>Packages</h3>
          {data.packages.map((item) => <p key={item.id}>{item.sessionType}: {item.sessionsUsed}/{item.sessionsPurchased} · {item.left} left · {item.renewalStatus}</p>)}
          <h3>Sessions</h3>
          {data.sessions.map((item) => <p key={item.id}>{when(item.startsAt)} · {item.sessionType} · {item.status}{item.location ? ` · ${item.location}` : ''}</p>)}
          <h3>Open balances</h3>
          {data.payments.filter((item) => item.owedCents > 0).map((item) => <p key={item.id}>{item.label}: {money(item.owedCents)}</p>)}
          {data.payments.every((item) => item.owedCents <= 0) ? <p className="muted">Nothing owed.</p> : null}
        </div>
      </div>
    </section>
  )
}
