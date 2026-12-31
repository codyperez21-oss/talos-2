import { FormEvent, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api, money, when } from '../lib/api'
import { dayLabel, prettyPhone } from '../lib/present'
import { leftCount, packageStatus, progressPct, remainingLabel, sessionBalance } from '../lib/sessions'
import { Drawer } from '../components/Drawer'
import { DocumentList } from '../components/DocumentList'
import { DirectionsLink } from '../components/DirectionsLink'
import { SessionNotes } from '../components/SessionNotes'

type Pack = { id: string; sessionType: string; sessionsPurchased: number; sessionsUsed: number; left: number; priceCents: number | null; travelFeeCents?: number; renewalStatus: string; notes: string | null; purchasedOn: string | null }
type Session = { id: string; startsAt: string; sessionType: string; status: string; location: string | null; nonclinicalNote: string | null; packageId: string | null; travelFeeCents: number; notesSubmittedAt?: string | null; notesFocusTag?: string | null; notesDelivery?: string | null }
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
  if (status === 'completed') return 'Completed'
  if (status === 'scheduled') return 'Scheduled'
  return status
}

function dollars(value: FormDataEntryValue | null): number {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount <= 0) return 0
  return Math.round(amount * 100)
}

function packageAmountCents(value: FormDataEntryValue | null): number | null {
  if (value == null) return null
  const raw = String(value).trim()
  if (!raw) return null
  const amount = Number(raw)
  if (!Number.isFinite(amount) || amount < 0) return null
  return Math.round(amount * 100)
}

function chipDate(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { month: '2-digit', day: '2-digit', year: '2-digit' }).format(new Date(iso))
}

function sessionsForPackage(pack: Pack, sessions: Session[], activeId: string | undefined): Session[] {
  const linked = sessions.filter((row) => row.packageId === pack.id)
  if (linked.length) return linked
  if (pack.id === activeId) return sessions.filter((row) => !row.packageId)
  return []
}

function lastCompleted(sessions: Session[]): Session | undefined {
  return sessions.filter((row) => row.status === 'completed').sort((a, b) => b.startsAt.localeCompare(a.startsAt))[0]
}

export function ClientPage() {
  const { id } = useParams()
  const [data, setData] = useState<Detail | null>(null)
  const [note, setNote] = useState('')
  const [notesOpen, setNotesOpen] = useState(false)
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [openArchive, setOpenArchive] = useState<string | null>(null)
  const [filter, setFilter] = useState('all')
  const [drawer, setDrawer] = useState<DrawerName>(null)
  const [notesFor, setNotesFor] = useState<{ id: string; first: string } | null>(null)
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
  const primary = active[0]
  const primaryBalance = primary ? sessionBalance(primary.sessionsPurchased, primary.sessionsUsed) : null
  async function save(path: string, body: Record<string, unknown>, next?: DrawerName) {
    const result = await api<{ id?: string }>(path, { method: path.includes('/notes') || path.endsWith('/draft') || path === '/api/ui/packages' || path === '/api/ui/sessions' || path === '/api/ui/payments' ? 'POST' : 'PATCH', body: JSON.stringify(body) })
    setDrawer(next ?? null)
    if (path === '/api/ui/sessions' && body.status === 'completed' && result.id) setNotesFor({ id: result.id, first: data?.client.name.split(' ')[0] ?? 'them' })
    load()
  }
  return (
    <section className="page client-page">
      <p className="kicker">{data.client.clientType} · {data.client.status}</p>
      <h2 className="display">{data.client.name}</h2>
      <p className="who-line">
        <span className={`chip ${perSession ? 'hold' : 'active'}`}>{perSession ? 'Per session' : 'Package'}</span>
        {data.client.status === 'inactive' ? <span className="chip inactive">Inactive</span> : null}
      </p>
      <p className="muted">{[data.client.phone ? prettyPhone(data.client.phone) : null, data.client.email].filter(Boolean).join(' · ')}{data.client.address ? <>{data.client.phone || data.client.email ? ' · ' : ''}<DirectionsLink location={data.client.address} /></> : null}</p>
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

      {perSession ? (
        <article className="card package-card">
          <div className="session-pills">
            <div className="session-pill used"><span className="pill-num">{data.sessions.filter((row) => row.status === 'completed').length}</span><span className="pill-label">Sessions</span></div>
          </div>
          <p className="kicker">Single sessions</p>
          <DateChips sessions={data.sessions.filter((row) => row.status === 'completed')} empty="No sessions logged yet" />
        </article>
      ) : primary && primaryBalance ? (
        <article className="card package-card">
          <div className="session-pills" aria-label="Package sessions">
            <div className="session-pill"><span className="pill-num">{primaryBalance.purchased}</span><span className="pill-label">Purchased</span></div>
            <div className="pill-divider" />
            <div className="session-pill used"><span className="pill-num">{primaryBalance.used}</span><span className="pill-label">Used</span></div>
            <div className="pill-divider" />
            <div className={`session-pill remaining${primaryBalance.remaining <= 1 ? ' low' : ''}${primaryBalance.over ? ' over' : ''}`}>
              <span className="pill-num">{primaryBalance.remaining}</span>
              <span className="pill-label">Left</span>
            </div>
          </div>
          {primaryBalance.over > 0 ? <p className="overage">{remainingLabel(primary.sessionsPurchased, primary.sessionsUsed)}</p> : null}
          <p className="kicker">{primary.purchasedOn ? `Active package · ${primaryBalance.used} of ${primaryBalance.purchased} sessions used` : 'Awaiting new package'}</p>
          <DateChips sessions={sessionsForPackage(primary, data.sessions, primary.id).filter((row) => row.status === 'completed')} empty="No sessions logged yet" />
          {primary.purchasedOn ? (
            <div className="progress-wrap">
              <div className="meter" aria-hidden="true"><span style={{ width: `${progressPct(primary.sessionsPurchased, primary.sessionsUsed)}%` }} /></div>
              <div className="progress-label"><span>Progress</span><span>{progressPct(primary.sessionsPurchased, primary.sessionsUsed)}%</span></div>
            </div>
          ) : null}
          <div className="package-row">
            <div className="pkg-item"><div className="pkg-val">{dayLabel(primary.purchasedOn)}</div><div className="pkg-key">Package date</div></div>
            <div className="pkg-item"><div className="pkg-val">{lastCompleted(sessionsForPackage(primary, data.sessions, primary.id)) ? chipDate(lastCompleted(sessionsForPackage(primary, data.sessions, primary.id))!.startsAt) : '—'}</div><div className="pkg-key">Last session</div></div>
            <div className="pkg-item"><div className="pkg-val">{packageStatus(primary.sessionsPurchased, primary.sessionsUsed, !primary.purchasedOn)}</div><div className="pkg-key">Status</div></div>
            {primary.priceCents != null ? <div className="pkg-item"><div className="pkg-val">{money(primary.priceCents)}</div><div className="pkg-key">Price</div></div> : null}
            {primary.travelFeeCents ? <div className="pkg-item"><div className="pkg-val">{money(primary.travelFeeCents)}</div><div className="pkg-key">Travel fee</div></div> : null}
          </div>
          {primary.notes ? <p className="muted">{primary.notes}</p> : null}
          <button type="button" className="quiet" onClick={() => save(`/api/ui/packages/${primary.id}`, { renewalStatus: 'archived' })}>Archive</button>
        </article>
      ) : (
        <p className="muted">No active package.</p>
      )}

      {active.slice(1).map((item) => {
        const balance = sessionBalance(item.sessionsPurchased, item.sessionsUsed)
        return (
          <article className="card package-card" key={item.id}>
            <div className="session-pills">
              <div className="session-pill"><span className="pill-num">{balance.purchased}</span><span className="pill-label">Purchased</span></div>
              <div className="pill-divider" />
              <div className="session-pill used"><span className="pill-num">{balance.used}</span><span className="pill-label">Used</span></div>
              <div className="pill-divider" />
              <div className={`session-pill remaining${balance.over ? ' over' : ''}`}><span className="pill-num">{balance.remaining}</span><span className="pill-label">Left</span></div>
            </div>
            {balance.over > 0 ? <p className="overage">{remainingLabel(item.sessionsPurchased, item.sessionsUsed)}</p> : null}
            <p className="muted">{item.sessionType} · {dayLabel(item.purchasedOn)}</p>
            <button type="button" className="quiet" onClick={() => save(`/api/ui/packages/${item.id}`, { renewalStatus: 'archived' })}>Archive</button>
          </article>
        )
      })}

      <button type="button" className="quiet" aria-expanded={archivedOpen} onClick={() => setArchivedOpen((open) => !open)}>Completed packages ({archived.length})</button>
      {archivedOpen ? archived.map((item, index) => {
        const rows = sessionsForPackage(item, data.sessions, undefined)
        const dates = rows.filter((row) => row.status === 'completed')
        const first = dates[dates.length - 1]
        const last = dates[0]
        return (
          <article className="archive-pkg" key={item.id}>
            <button type="button" className="archive-header" onClick={() => setOpenArchive((current) => current === item.id ? null : item.id)}>
              <span>
                <strong>Package {archived.length - index}</strong>
                <span className="muted"> · {first ? chipDate(first.startsAt) : dayLabel(item.purchasedOn)} – {last ? chipDate(last.startsAt) : '—'}</span>
                <p className="muted">{dates.length} sessions · {item.sessionsPurchased} purchased{item.notes ? ` · ${item.notes}` : ''}</p>
              </span>
              <span aria-hidden="true">{openArchive === item.id ? '▴' : '▾'}</span>
            </button>
            {openArchive === item.id ? <DateChips sessions={dates} empty="No sessions on this package" /> : null}
          </article>
        )
      }) : null}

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
          <div className="session-list">
            {visible.map((item) => (
              <article className="session-row" key={item.id}>
                <div>
                  <strong>{when(item.startsAt)}</strong>
                  <p className="muted">{item.sessionType}{item.location ? <> · <DirectionsLink location={item.location} /></> : null}{item.notesFocusTag ? ` · ${item.notesFocusTag}` : ''}{item.notesSubmittedAt ? ' · notes submitted' : item.notesDelivery === 'failed' ? ' · notes not delivered' : ''}{item.nonclinicalNote ? ` · ${item.nonclinicalNote}` : ''}</p>
                </div>
                <div className="session-row-meta">
                  <span className={`chip ${item.status === 'completed' ? 'active' : item.status === 'canceled' || item.status === 'cancelled' || item.status === 'no_show' ? 'inactive' : 'hold'}`}>{labelStatus(item.status)}</span>
                  {item.status !== 'completed' ? <button type="button" className="quiet" onClick={() => api(`/api/ui/sessions/${item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) }).then(() => { setNotesFor({ id: item.id, first: data.client.name.split(' ')[0] }); load() })}>Complete</button> : null}
                  {item.status === 'completed' && !item.notesSubmittedAt ? <button type="button" className="quiet" onClick={() => setNotesFor({ id: item.id, first: data.client.name.split(' ')[0] })}>Add notes</button> : null}
                  {item.travelFeeCents ? <span className="muted">Travel {money(item.travelFeeCents)}</span> : null}
                </div>
              </article>
            ))}
          </div>
          {visible.length === 0 ? <p className="muted">No sessions in this view.</p> : null}
          <h3>Cancellations / no-shows</h3>
          {missed.length ? missed.map((item) => <p key={item.id}>{when(item.startsAt)} · {labelStatus(item.status)}{item.nonclinicalNote ? ` · ${item.nonclinicalNote}` : ''}</p>) : <p className="muted">None on file.</p>}
          <h3>Payments</h3>
          {data.payments.length ? data.payments.map((item) => (
            <p key={item.id}>{dayLabel(item.paidOn)} · {item.method ?? item.label} · {money(item.paidCents)}{item.owedCents > 0 ? ` · ${money(item.owedCents)} open` : ''}{item.note ? ` · ${item.note}` : ''}</p>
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
              priceCents: packageAmountCents(form.get('amount')), purchasedOn: form.get('start'), notes: form.get('notes'),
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
              sessionType: data.client.clientType === 'training' ? 'training' : 'recovery',
            })
          }}>
            <label>When<input className="field" name="when" type="datetime-local" required /></label>
            <label>Status<select className="field" name="status" defaultValue="completed"><option value="completed">Completed</option><option value="scheduled">Scheduled</option><option value="confirmed">Confirmed</option><option value="canceled">Canceled</option><option value="no_show">No-show</option></select></label>
            <label>Location<input className="field" name="location" defaultValue={data.client.address ?? ''} /></label>
            <label>Travel fee $<input className="field" name="travel" type="number" min="0" step="1" /></label>
            <label>Package<select className="field" name="packageId" defaultValue=""><option value="">None</option>{active.map((item) => <option key={item.id} value={item.id}>{item.sessionType} · {leftCount(item.sessionsPurchased, item.sessionsUsed)} left</option>)}</select></label>
            {perSession ? <label>Per-session rate $<input className="field" name="rate" type="number" min="0" step="1" defaultValue={(data.rates.session_cents ?? 0) / 100} /></label> : null}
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
      {notesFor ? <SessionNotes sessionId={notesFor.id} firstName={notesFor.first} onClose={() => setNotesFor(null)} onSaved={() => { setNotesFor(null); load() }} /> : null}
    </section>
  )
}

function DateChips({ sessions, empty }: { sessions: Session[]; empty: string }) {
  if (!sessions.length) return <p className="muted">{empty}</p>
  return (
    <div className="dates-grid">
      {sessions.slice().sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map((row) => (
        <span className="date-chip" key={row.id} title={[labelStatus(row.status), row.travelFeeCents ? `Travel ${money(row.travelFeeCents)}` : null].filter(Boolean).join(' · ')}>
          {chipDate(row.startsAt)}
          {row.travelFeeCents ? <small> · travel {money(row.travelFeeCents)}</small> : null}
        </span>
      ))}
    </div>
  )
}
