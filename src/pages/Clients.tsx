import { FormEvent, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, money } from '../lib/api'
import { prettyPhone } from '../lib/present'
import { remainingLabel, sessionBalance } from '../lib/sessions'
import { Mark } from '../components/Mark'
import { Drawer } from '../components/Drawer'
import { DocumentList } from '../components/DocumentList'

type ClientRow = { id: string; name: string; status: string; clientType: string; billingMode: string; phone: string | null; package: { left: number; purchased: number; used?: number } | null; lastSession: string | null; owedCents: number }
type Payload = { business: { name: string; glyph: string; hue?: number; rates: { initial_cents?: number; session_cents?: number } }; clients: ClientRow[] }

function byName(a: ClientRow, b: ClientRow): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
}

function Person({ row }: { row: ClientRow }) {
  const perSession = row.billingMode === 'per_session'
  const balance = row.package ? sessionBalance(row.package.purchased, row.package.used ?? (row.package.purchased - row.package.left)) : null
  const renew = !perSession && !!balance && balance.remaining <= 1
  const ratio = balance && balance.purchased > 0 ? Math.max(0, Math.min(1, Math.min(balance.used, balance.purchased) / balance.purchased)) : 0
  const billing = perSession
    ? 'Per session'
    : row.package && balance
      ? remainingLabel(row.package.purchased, row.package.used ?? (row.package.purchased - row.package.left))
      : 'Package · none on file'
  return (
    <Link to={`/clients/${row.id}`} className="card person">
      <span className="avatar" aria-hidden="true">{row.name.slice(0, 1)}</span>
      <span style={{ flex: 1 }}>
        <span className="who-line"><strong>{row.name}</strong><span className={`chip ${row.status}`}>{row.status}</span>{renew ? <span className="chip renew">Renewal</span> : null}</span>
        <p className="muted">{row.clientType}{row.phone ? ` · ${prettyPhone(row.phone)}` : ''}</p>
        <p className="muted">{billing}{row.owedCents ? ` · ${money(row.owedCents)} open` : ''}</p>
        {!perSession && row.package ? <div className="meter" aria-hidden="true"><span style={{ width: `${ratio * 100}%` }} /></div> : null}
      </span>
    </Link>
  )
}

function Group({ title, tone, rows }: { title: string; tone: string; rows: ClientRow[] }) {
  return (
    <section className={`roster-block ${tone}`}>
      <div className="roster-head">
        <h3>{title}</h3>
        <span className="roster-count">{rows.length}</span>
      </div>
      {rows.length ? <div className="people">{rows.map((row) => <Person key={row.id} row={row} />)}</div> : <p className="muted roster-empty">No one in this group.</p>}
    </section>
  )
}

export function Clients() {
  const [data, setData] = useState<Payload | null>(null)
  const [q, setQ] = useState('')
  const [inactiveOpen, setInactiveOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const load = () => api<Payload>('/api/ui/clients').then(setData)
  useEffect(() => { load() }, [])
  async function createClient(event: FormEvent) {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    await api('/api/ui/clients', {
      method: 'POST',
      body: JSON.stringify({
        name: form.get('name'),
        phone: form.get('phone'),
        email: form.get('email'),
        address: form.get('address'),
        clientType: form.get('clientType'),
        billingMode: form.get('billingMode'),
        note: form.get('note'),
      }),
    })
    setCreating(false)
    load()
  }
  const query = q.toLowerCase()
  const rows = data?.clients.filter((row) => row.name.toLowerCase().includes(query)) ?? []
  const training = rows.filter((row) => row.status !== 'inactive' && row.clientType === 'training').sort(byName)
  const recovery = rows.filter((row) => row.status !== 'inactive' && row.clientType !== 'training').sort(byName)
  const inactive = rows.filter((row) => row.status === 'inactive').sort(byName)
  useEffect(() => {
    if (!q.trim()) {
      setInactiveOpen(false)
      return
    }
    if (inactive.length > 0) setInactiveOpen(true)
  }, [q, inactive.length])
  if (!data) return <section className="page"><p className="kicker">Clients</p></section>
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
      <div className="action-row">
        <button type="button" className="solid" onClick={() => setCreating(true)}>+ New Client</button>
      </div>
      <input className="field" placeholder="Find a person" value={q} onChange={(event) => setQ(event.target.value)} aria-label="Find a person" />
      <div className="roster">
        <Group title="Personal Training" tone="roster-training" rows={training} />
        <Group title="Recovery" tone="roster-recovery" rows={recovery} />
        <section className="roster-block roster-inactive">
          <button type="button" className="roster-toggle" aria-expanded={inactiveOpen} aria-controls="inactive-clients" onClick={() => setInactiveOpen((open) => !open)}>
            <h3>Inactive ({inactive.length})</h3>
            <span className="roster-caret" aria-hidden="true" />
          </button>
          {inactiveOpen ? (
            <div id="inactive-clients" className="roster-panel">
              {inactive.length ? <div className="people">{inactive.map((row) => <Person key={row.id} row={row} />)}</div> : <p className="muted roster-empty">No one in this group.</p>}
            </div>
          ) : null}
        </section>
      </div>
      <DocumentList bucket="philosophy" category="training" title="Training philosophy" />
      <DocumentList bucket="philosophy" category="recovery" title="Recovery philosophy" />
      {creating ? (
        <Drawer title="New client" onClose={() => setCreating(false)}>
          <form className="grid" onSubmit={createClient}>
            <label>Name<input className="field" name="name" required /></label>
            <label>Phone<input className="field" name="phone" /></label>
            <label>Email<input className="field" name="email" type="email" /></label>
            <label>Address<input className="field" name="address" /></label>
            <label>Practice<select className="field" name="clientType" defaultValue="recovery"><option value="recovery">Recovery</option><option value="training">Personal training</option></select></label>
            <label>Billing<select className="field" name="billingMode" defaultValue="package"><option value="package">Package</option><option value="per_session">Per session</option></select></label>
            <label>Note<textarea className="field" name="note" placeholder="Optional, non-clinical" /></label>
            <button className="solid" type="submit">Save client</button>
          </form>
        </Drawer>
      ) : null}
    </section>
  )
}
