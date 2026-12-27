import { FormEvent, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api, money, when } from '../lib/api'
import { prettyPhone } from '../lib/present'
import { Drawer } from '../components/Drawer'
import { DocumentList } from '../components/DocumentList'

type Pack = { id: string; sessionType: string; sessionsPurchased: number; sessionsUsed: number; left: number; priceCents: number | null; renewalStatus: string; notes: string | null; purchasedOn: string | null }
type Session = { id: string; startsAt: string; sessionType: string; status: string; location: string | null; nonclinicalNote: string | null; packageId: string | null; travelFeeCents: number }
type Payment = { id: string; label: string; amountCents: number; paidCents: number; owedCents: number; method: string | null; paidOn: string | null; note: string | null }
type Detail = {
  client: { id: string; name: string; phone: string | null; email: string | null; address: string | null; status: string; clientType: string; billingMode: string; statusSummary: string | null }
  rates: { initial_cents?: number; initial_minutes?: number; session_cents?: number; session_minutes?: number }
  notes: { id: string; body: string; createdAt: string }[]
  packages: Pack[]
  sessions: Session[]
  payments: Payment[]
}

type DrawerName = 'edit' | 'package' | 'session' | 'payment' | 'draft' | null

function labelStatus(status: string): string {
  if (status === 'no_show') return 'No-show'
  if (status === 'canceled' || status === 'cancelled') return 'Canceled'
  if (status === 'confirmed') return 'Confirmed'
  return status
}

function dollars(value: FormDataEntryValue | null): number {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount <= 0) return 0
  return Math.round(amount * 100)
}

export function ClientPage() {
  const { id } = useParams()
  const [data, setData] = useState<Detail | null>(null)
  const [note, setNote] = useState('')
  const [notesOpen, setNotesOpen] = useState(false)
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [filter, setFilter] = useState('all')
  const [drawer, setDrawer] = useState<DrawerName>(null)
  const [message, setMessage] = useState('')
  const load = () => api<Detail>(`/api/ui/clients/${id}`).then(setData)
  useEffect(() => { load() }, [id])
  async function addNote(event: FormEvent) {
    event.preventDefault()
    await api(`/api/ui/clients/${id}/notes`, { method: 'POST', body: JSON.stringify({ body: note }) })
    setNote('')
    setNotesOpen(true)
    load()
  }
  if (!data) return <section className="page"><p className="kicker">Client</p></section>
  const active = data.packages.filter((item) => item.renewalStatus === 'active')
  const archived = data.packages.filter((item) => item.renewalStatus !== 'active')
  const missed = data.sessions.filter((item) => item.status === 'canceled' || item.status === 'cancelled' || item.status === 'no_show')
  const visible = data.sessions.filter((item) => filter === 'all' || item.status === filter || (filter === 'canceled' && item.status === 'cancelled'))
  const perSession = data.client.billingMode === 'per_session'
  async function save(path: string, body: Record<string, unknown>, next?: DrawerName) {
    await api(path, { method: path.includes('/notes') || path.endsWith('/draft') || path === '/api/ui/packages' || path === '/api/ui/sessions' || path === '/api/ui/payments' ? 'POST' : 'PATCH', body: JSON.stringify(body) })
    setDrawer(next ?? null)
    load()
  }
  return (
    <section className="page">
      <p className="kicker">{data.client.clientType} · {data.client.status}</p>
      <h2 className="display">{data.client.name}</h2>
      <p className="who-line">
        <span className={`chip ${perSession ? 'hold' : 'active'}`}>{perSession ? 'Per session' : 'Package'}</span>
        {data.client.status === 'inactive' ? <span className="chip inactive">Inactive</span> : null}
      </p>
      <p className="muted">{[data.client.phone ? prettyPhone(data.client.phone) : null, data.client.email, data.client.address].filter(Boolean).join(' · ')}</p>
      {data.client.statusSummary ? <p>{data.client.statusSummary}</p> : null}
      <p className="muted">Rates on file: {money(data.rates.initial_cents ?? 0)} / {data.rates.initial_minutes ?? 0} min, then {money(data.rates.session_cents ?? 0)} / {data.rates.session_minutes ?? 0} min.</p>
      <div className="action-row">
        <button type="button" className="quiet" onClick={() => setDrawer('edit')}>Edit info</button>
        <button type="button" className="quiet" onClick={() => setDrawer('package')}>Add package</button>
        <button type="button" className="quiet" onClick={() => setDrawer('session')}>Log session</button>
        <button type="button" className="quiet" onClick={() => setDrawer('payment')}>Log payment</button>
        <button type="button" className="solid" onClick={() => setDrawer('draft')}>Draft a text</button>
      </div>
      {message ? <p className="muted">{message}</p> : null}
      <div className="meander" />
      <div className="split">
        <div>
          <h3>Notes</h3>
          <form onSubmit={addNote} className="grid">
            <textarea className="field" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Non-clinical note" />
            <button className="solid" type="submit">Add note</button>
          </form>
          {data.notes[0] ? <article className="card"><p>{data.notes[0].body}</p><p className="muted">{when(data.notes[0].createdAt)}</p></article> : <p className="muted">No notes yet.</p>}
          {data.notes.length > 1 ? (
            <button type="button" className="quiet" aria-expanded={notesOpen} onClick={() => setNotesOpen((open) => !open)}>
              Note history ({data.notes.length - 1})
            </button>
          ) : null}
          {notesOpen ? data.notes.slice(1).map((item) => <article className="card" key={item.id}><p>{item.body}</p><p className="muted">{when(item.createdAt)}</p></article>) : null}
          <DocumentList bucket="client-evaluations" ownerId={data.client.id} category="evaluation" title="Evaluations" />
        </div>
        <div>
          <h3>Packages</h3>
          {active.length ? active.map((item) => (
            <article className="card" key={item.id}>
              <p>{item.sessionType}: {item.sessionsUsed}/{item.sessionsPurchased} · {item.left} left{item.priceCents != null ? ` · ${money(item.priceCents)}` : ''}</p>
              {item.notes ? <p className="muted">{item.notes}</p> : null}
              <button type="button" className="quiet" onClick={() => save(`/api/ui/packages/${item.id}`, { renewalStatus: 'archived' })}>Archive</button>
            </article>
          )) : <p className="muted">No active package.</p>}
          <button type="button" className="quiet" aria-expanded={archivedOpen} onClick={() => setArchivedOpen((open) => !open)}>Archived packages ({archived.length})</button>
          {archivedOpen ? archived.map((item) => (
            <p key={item.id}>{item.purchasedOn ?? 'Undated'} · {item.sessionType} · {item.sessionsUsed}/{item.sessionsPurchased}{item.notes ? ` · ${item.notes}` : ''}</p>
          )) : null}
          <h3>Sessions</h3>
          <label>Show
            <select className="field" value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="all">All</option>
              <option value="completed">Completed</option>
              <option value="scheduled">Scheduled</option>
              <option value="confirmed">Confirmed</option>
              <option value="canceled">Canceled</option>
              <option value="no_show">No-show</option>
            </select>
          </label>
          {visible.map((item) => <p key={item.id}>{when(item.startsAt)} · {item.sessionType} · {labelStatus(item.status)}{item.location ? ` · ${item.location}` : ''}{item.travelFeeCents ? ` · travel ${money(item.travelFeeCents)}` : ''}{item.nonclinicalNote ? ` · ${item.nonclinicalNote}` : ''}</p>)}
          {visible.length === 0 ? <p className="muted">No sessions in this view.</p> : null}
          <h3>Cancellations / no-shows</h3>
          {missed.length ? missed.map((item) => <p key={item.id}>{when(item.startsAt)} · {labelStatus(item.status)}{item.nonclinicalNote ? ` · ${item.nonclinicalNote}` : ''}</p>) : <p className="muted">None on file.</p>}
          <h3>Payments</h3>
          {data.payments.length ? data.payments.map((item) => (
            <p key={item.id}>{item.paidOn ?? 'Undated'} · {item.method ?? item.label} · {money(item.paidCents)}{item.owedCents > 0 ? ` · ${money(item.owedCents)} open` : ''}{item.note ? ` · ${item.note}` : ''}</p>
          )) : <p className="muted">No payments yet.</p>}
        </div>
      </div>
      {drawer === 'edit' ? (
        <Drawer title="Edit info" onClose={() => setDrawer(null)}>
          <form className="grid" onSubmit={(event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            save(`/api/ui/clients/${id}`, {
              name: form.get('name'), phone: form.get('phone'), email: form.get('email'), address: form.get('address'),
              clientType: form.get('clientType'), billingMode: form.get('billingMode'), status: form.get('active') ? 'active' : 'inactive',
            })
          }}>
            <label>Name<input className="field" name="name" defaultValue={data.client.name} required /></label>
            <label>Phone<input className="field" name="phone" defaultValue={data.client.phone ?? ''} /></label>
            <label>Email<input className="field" name="email" defaultValue={data.client.email ?? ''} /></label>
            <label>Address<input className="field" name="address" defaultValue={data.client.address ?? ''} /></label>
            <label>Practice<select className="field" name="clientType" defaultValue={data.client.clientType === 'training' ? 'training' : 'recovery'}><option value="recovery">Recovery</option><option value="training">Personal training</option></select></label>
            <label>Billing<select className="field" name="billingMode" defaultValue={perSession ? 'per_session' : 'package'}><option value="package">Package</option><option value="per_session">Per session</option></select></label>
            <label className="check-row"><input name="active" type="checkbox" defaultChecked={data.client.status !== 'inactive'} /> Active</label>
            <button className="solid" type="submit">Save</button>
          </form>
        </Drawer>
      ) : null}
      {drawer === 'package' ? (
        <Drawer title="Add package" onClose={() => setDrawer(null)}>
          <form className="grid" onSubmit={(event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            save('/api/ui/packages', {
              clientId: id, name: form.get('name'), sessionType: form.get('sessionType'), sessionsPurchased: Number(form.get('sessions')),
              priceCents: dollars(form.get('amount')), purchasedOn: form.get('start'), notes: form.get('notes'),
            })
          }}>
            <label>Name<input className="field" name="name" placeholder="Spring block" /></label>
            <label>Type<select className="field" name="sessionType" defaultValue={data.client.clientType === 'training' ? 'training' : 'recovery'}><option value="recovery">Recovery</option><option value="training">Training</option></select></label>
            <label>Total sessions<input className="field" name="sessions" type="number" min="1" required /></label>
            <label>Amount paid $<input className="field" name="amount" type="number" min="0" step="1" /></label>
            <label>Start date<input className="field" name="start" type="date" /></label>
            <label>Notes<textarea className="field" name="notes" /></label>
            <button className="solid" type="submit">Add package</button>
          </form>
        </Drawer>
      ) : null}
      {drawer === 'session' ? (
        <Drawer title="Log session" onClose={() => setDrawer(null)}>
          <form className="grid" onSubmit={(event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const packageId = String(form.get('packageId') ?? '')
            save('/api/ui/sessions', {
              clientId: id,
              startsAt: new Date(String(form.get('when'))).toISOString(),
              status: form.get('status'),
              location: form.get('location'),
              travelFeeCents: dollars(form.get('travel')),
              packageId: packageId || undefined,
              rateCents: perSession ? dollars(form.get('rate')) : undefined,
              note: form.get('note'),
              sessionType: data.client.clientType === 'training' ? 'training' : 'recovery',
            })
          }}>
            <label>When<input className="field" name="when" type="datetime-local" required /></label>
            <label>Status<select className="field" name="status" defaultValue="completed"><option value="completed">Completed</option><option value="scheduled">Scheduled</option><option value="confirmed">Confirmed</option><option value="canceled">Canceled</option><option value="no_show">No-show</option></select></label>
            <label>Location<input className="field" name="location" defaultValue={data.client.address ?? ''} /></label>
            <label>Travel fee $<input className="field" name="travel" type="number" min="0" step="1" /></label>
            <label>Package<select className="field" name="packageId" defaultValue=""><option value="">None</option>{active.map((item) => <option key={item.id} value={item.id}>{item.sessionType} · {item.left} left</option>)}</select></label>
            {perSession ? <label>Per-session rate $<input className="field" name="rate" type="number" min="0" step="1" defaultValue={(data.rates.session_cents ?? 0) / 100} /></label> : null}
            <label>Notes<textarea className="field" name="note" /></label>
            <button className="solid" type="submit">Save session</button>
          </form>
        </Drawer>
      ) : null}
      {drawer === 'payment' ? (
        <Drawer title="Log payment" onClose={() => setDrawer(null)}>
          <form className="grid" onSubmit={(event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const amount = dollars(form.get('amount'))
            save('/api/ui/payments', {
              clientId: id, amountCents: amount, paidCents: amount, paidOn: form.get('date'), method: form.get('method'),
              packageId: String(form.get('packageId') ?? '') || undefined,
              sessionId: String(form.get('sessionId') ?? '') || undefined,
              note: form.get('note'),
            })
          }}>
            <label>Amount $<input className="field" name="amount" type="number" min="1" step="1" required /></label>
            <label>Date<input className="field" name="date" type="date" required /></label>
            <label>Method<select className="field" name="method" defaultValue="card"><option value="card">Card</option><option value="cash">Cash</option><option value="transfer">Transfer</option><option value="other">Other</option></select></label>
            <label>Package<select className="field" name="packageId" defaultValue=""><option value="">None</option>{data.packages.map((item) => <option key={item.id} value={item.id}>{item.sessionType} · {item.purchasedOn ?? 'undated'}</option>)}</select></label>
            <label>Session<select className="field" name="sessionId" defaultValue=""><option value="">None</option>{data.sessions.map((item) => <option key={item.id} value={item.id}>{when(item.startsAt)} · {labelStatus(item.status)}</option>)}</select></label>
            <label>Note<input className="field" name="note" /></label>
            <button className="solid" type="submit">Save payment</button>
          </form>
        </Drawer>
      ) : null}
      {drawer === 'draft' ? (
        <Drawer title="Draft a text" onClose={() => setDrawer(null)}>
          <form className="grid" onSubmit={(event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            api(`/api/ui/clients/${id}/draft`, { method: 'POST', body: JSON.stringify({ text: form.get('text') }) }).then(() => {
              setDrawer(null)
              setMessage('Draft is waiting in Approvals. Nothing is sent until you approve it.')
            })
          }}>
            <p className="muted">This queues a text for approval. It does not send.</p>
            <textarea className="field" name="text" required defaultValue={`Hi ${data.client.name.split(' ')[0]}, confirming our next session.`} />
            <button className="solid" type="submit">Queue draft</button>
          </form>
        </Drawer>
      ) : null}
    </section>
  )
}
