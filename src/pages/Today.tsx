import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, money } from '../lib/api'
import { remainingLabel } from '../lib/sessions'
import { Mark } from '../components/Mark'
import { QuoteLine } from '../components/QuoteLine'
import { HoloCore, type CoreRing } from '../components/HoloCore'
import { CommandWheel } from '../components/CommandWheel'
import { EtClock } from '../components/EtClock'
import { Drawer } from '../components/Drawer'
import { DirectionsLink } from '../components/DirectionsLink'
import { SessionNotes } from '../components/SessionNotes'

type TodayData = {
  greeting: string
  displayName: string
  dateLabel: string
  quote: { text: string; tone?: string | null; attribution: string | null } | null
  brief: { id: string; body: string } | null
  badge: number
  preview: { id: string; family: string; title: string; subtitle: string; glyph: string; hue: number; businessName: string }[]
  timeline: { id: string; time: string; name: string; type: string; status: string; location: string | null }[]
  pulse: { name: string; glyph: string; hue: number; primary: string; primaryLabel: string; secondary: string }[]
  gateway: { mode: string; server: string; device: string; detail: string }
}

type SessionRow = { id: string; clientId: string; name: string; startsAt: string; when: string; sessionType: string; status: string; location?: string | null; confirmationReply?: string | null; confirmationRescheduleNote?: string | null; title?: string }
type Desk = {
  practiceName: string
  confirmations: SessionRow[]
  completions: SessionRow[]
  focus: { key: string; title: string; detail: string; href: string; kind: string; sessionId?: string; clientId?: string; packageId?: string; clientName?: string }[]
  cards: { revenueCents: number; travelCents: number; sessions: number; renewals: number }
  revenue: {
    practiceName: string
    salesCents: number
    paidCents: number
    packageSalesCents: number
    travelCents: number
    unknownPriceCount: number
    completedSessions: number
    payments: { id: string; client: string; label: string; paidCents: number; paidOn: string | null }[]
    packages: { id: string; client: string; sessionType: string; priceCents: number | null; purchasedOn: string | null }[]
  }
  replete: { name: string; commissionCents: number; monthCommissionCents: number } | null
  travel: {
    totalCents: number
    packages: { id: string; client: string; travelFeeCents: number; sessionType: string }[]
    sessions: { id: string; client: string; travelFeeCents: number; startsAt: string }[]
  }
  sessions: { upcoming: SessionRow[]; recent: SessionRow[] }
  renewals: { packageId: string; clientId: string; name: string; left: number; purchased: number; sessionType: string }[]
  renewalDue: { packageId: string; clientId: string; name: string; left: number; purchased: number; sessionType: string }[]
}

type Modal = 'revenue' | 'travel' | 'sessions' | 'renewals' | null

export function Today({ name }: { name: string }) {
  const [data, setData] = useState<TodayData | null>(null)
  const [desk, setDesk] = useState<Desk | null>(null)
  const [focus, setFocus] = useState('queue')
  const [modal, setModal] = useState<Modal>(null)
  const [reschedule, setReschedule] = useState<Record<string, string>>({})
  const [replyDates, setReplyDates] = useState<Record<string, string>>({})
  const [notesFor, setNotesFor] = useState<{ id: string; first: string } | null>(null)
  const [briefOpen, setBriefOpen] = useState(true)
  const [renewForm, setRenewForm] = useState<Record<string, { sessions: string; price: string; travel: string }>>({})
  const load = () => {
    api<TodayData>('/api/ui/today').then(setData).catch(() => undefined)
    api<Desk>('/api/ui/today/desk').then(setDesk).catch(() => undefined)
  }
  useEffect(() => {
    load()
    const onVis = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])
  async function patchSession(id: string, body: Record<string, string>, first?: string) {
    await api(`/api/ui/sessions/${id}`, { method: 'PATCH', body: JSON.stringify(body) })
    if (body.status === 'completed') setNotesFor({ id, first: first || 'them' })
    load()
  }
  async function reply(id: string, value: string) {
    await api(`/api/ui/sessions/${id}/reply`, { method: 'POST', body: JSON.stringify({ reply: value, dates: replyDates[id] }) })
    load()
  }
  async function mark(key: string, action: string) {
    await api('/api/ui/desk-state', { method: 'POST', body: JSON.stringify({ key, action }) })
    load()
  }
  if (!data) {
    return (
      <section className="page">
        <p className="kicker">Today</p>
        <h2 className="display">Syncing the day</h2>
        <div className="skeleton-grid" aria-hidden="true"><span /><span /><span /></div>
      </section>
    )
  }
  const tone = data.gateway.device === 'online' || data.gateway.device === 'demo' ? 'good' : data.gateway.server === 'fail' ? 'bad' : 'hold'
  const first = (name || data.displayName).split(' ')[0]
  const rings: CoreRing[] = [
    { id: 'queue', label: 'QUEUE', value: String(data.badge), count: data.badge, detail: data.badge === 1 ? 'item waiting' : 'items waiting' },
    { id: 'schedule', label: 'SCHEDULE', value: String(data.timeline.length), count: data.timeline.length, detail: data.timeline[0] ? `next ${data.timeline[0].time}` : 'clear today' },
    { id: 'revenue', label: 'REVENUE', value: desk ? money(desk.cards.revenueCents) : '—', detail: 'RVLTN sales this month' },
  ]
  return (
    <section className="page today">
      <QuoteLine quote={data.quote} clock={<EtClock />} />
      <header className="today-head">
        <p className="kicker">{data.dateLabel}</p>
        <h2 className="display">{data.greeting}, {first}.</h2>
        {data.brief && briefOpen ? (
          <article className="card brief-sheet">
            <p className="kicker">Morning brief</p>
            <p className="lede">{data.brief.body}</p>
            <button className="quiet" onClick={() => api(`/api/ui/briefs/${data.brief!.id}/dismiss`, { method: 'POST' }).then(() => { setBriefOpen(false); setData({ ...data, brief: null }) })}>Got it</button>
          </article>
        ) : data.brief ? <p className="lede">{data.brief.body}</p> : null}
        <div className="row today-actions">
          <p className={`pill ${tone}`}>{data.gateway.detail}</p>
          {data.brief ? <button className="quiet" onClick={() => api(`/api/ui/briefs/${data.brief!.id}/dismiss`, { method: 'POST' }).then(() => setData({ ...data, brief: null }))}>Set aside</button> : null}
        </div>
      </header>
      <div className={`command-stage focus-${focus}`}>
        <div className="flank">
          <button type="button" className={`card pane${focus === 'queue' ? ' front' : ''}`} onClick={() => setFocus('queue')}>
            <p className="kicker">Queue</p>
            <strong className="metric">{data.badge}</strong>
            <p>{data.preview.length ? data.preview.map((item) => item.title).slice(0, 2).join(' · ') : 'Nothing is waiting.'}</p>
          </button>
          <button type="button" className={`card pane${focus === 'schedule' ? ' front' : ''}`} onClick={() => { setFocus('schedule'); setModal('sessions') }}>
            <p className="kicker">Schedule</p>
            <strong className="metric">{data.timeline.length}</strong>
            <p>{data.timeline[0] ? `${data.timeline[0].time} ${data.timeline[0].name}` : 'No session on the calendar today.'}</p>
          </button>
        </div>
        <div className="wheel">
          <CommandWheel badge={data.badge} texts={data.preview.filter((item) => item.family === 'text').length} />
          <div className="wheel-hole">
            <HoloCore rings={rings} active={focus} onPick={setFocus} embedded />
          </div>
        </div>
        <div className="flank">
          <button type="button" className={`card pane${focus === 'revenue' ? ' front' : ''}`} onClick={() => { setFocus('revenue'); setModal('revenue') }}>
            <p className="kicker">Revenue</p>
            <strong className="metric">{desk ? money(desk.cards.revenueCents) : '—'}</strong>
            <p>RVLTN sales (this month)</p>
            <p className="muted">Travel fees (this month) {desk ? money(desk.cards.travelCents) : '—'}</p>
            {desk?.revenue.unknownPriceCount ? <p className="muted">{unknownPriceNote(desk.revenue.unknownPriceCount)}</p> : null}
          </button>
          <article className="card pane quiet-pane">
            <p className="kicker">Next</p>
            <strong>{data.timeline[0] ? data.timeline[0].name : 'Clear'}</strong>
            <p>{data.timeline[0] ? `${data.timeline[0].time} · ${data.timeline[0].type}` : 'No session on the calendar today.'}</p>
            {data.timeline[0]?.location ? <p><DirectionsLink location={data.timeline[0].location} /></p> : null}
          </article>
        </div>
      </div>

      <div className="stat-row today-kpis">
        <button type="button" className="card stat" onClick={() => setModal('revenue')}><span className="metric">{desk ? money(desk.cards.revenueCents) : '—'}</span><p>RVLTN sales (this month)</p></button>
        <button type="button" className="card stat" onClick={() => setModal('travel')}><span className="metric">{desk ? money(desk.cards.travelCents) : '—'}</span><p>Travel fees (this month)</p></button>
        <button type="button" className="card stat" onClick={() => setModal('sessions')}><span className="metric">{desk ? String(desk.cards.sessions) : '—'}</span><p>Upcoming sessions</p></button>
        <button type="button" className="card stat" onClick={() => setModal('renewals')}><span className="metric">{desk ? String(desk.cards.renewals) : '—'}</span><p>Renewals</p></button>
      </div>

      {desk?.confirmations.length ? (
        <section className="card">
          <p className="kicker">Pending session confirmations</p>
          {desk.confirmations.map((row) => (
            <article className="confirm-row" key={row.id}>
              <div>
                <strong>{row.name}</strong>
                <p className="muted">{row.when} · {row.sessionType}{row.location ? <> · <DirectionsLink location={row.location} /></> : null}</p>
                {row.confirmationReply ? <p className="muted">Client replied: {row.confirmationReply}{row.confirmationRescheduleNote ? ` · ${row.confirmationRescheduleNote}` : ''}</p> : null}
              </div>
              <div className="action-row">
                <button type="button" className="solid" onClick={() => patchSession(row.id, { status: 'confirmed' })}>Confirm</button>
                <button type="button" className="quiet" onClick={() => patchSession(row.id, { status: 'completed' }, row.name.split(' ')[0])}>Complete</button>
                <button type="button" className="quiet" onClick={() => patchSession(row.id, { status: 'canceled' })}>Cancel</button>
                <input className="field" type="datetime-local" value={reschedule[row.id] ?? ''} onChange={(event) => setReschedule({ ...reschedule, [row.id]: event.target.value })} aria-label={`Reschedule ${row.name}`} />
                <button type="button" className="quiet" onClick={() => { if (reschedule[row.id]) patchSession(row.id, { startsAt: new Date(reschedule[row.id]).toISOString() }) }}>Reschedule</button>
              </div>
              <div className="action-row">
                <span className="muted">Client replied:</span>
                <button type="button" className="quiet" onClick={() => reply(row.id, 'yes')}>Yes</button>
                <button type="button" className="quiet" onClick={() => reply(row.id, 'no')}>No</button>
                <input className="field" value={replyDates[row.id] ?? ''} onChange={(event) => setReplyDates({ ...replyDates, [row.id]: event.target.value })} placeholder="Dates they offered" aria-label={`Reschedule dates for ${row.name}`} />
                <button type="button" className="quiet" onClick={() => reply(row.id, 'reschedule')}>Wants to reschedule</button>
              </div>
            </article>
          ))}
        </section>
      ) : null}

      {desk?.completions.length ? (
        <section className="card">
          <p className="kicker">Did the session happen?</p>
          {desk.completions.map((row) => (
            <article className="confirm-row" key={row.id}>
              <div>
                <strong>{row.title ?? `Did ${row.name}'s session happen?`}</strong>
                <p className="muted">{row.when} · {row.sessionType}{row.location ? <> · <DirectionsLink location={row.location} /></> : null}</p>
              </div>
              <div className="action-row">
                <button type="button" className="solid" onClick={() => patchSession(row.id, { status: 'completed' }, row.name.split(' ')[0])}>Completed</button>
                <button type="button" className="quiet" onClick={() => patchSession(row.id, { status: 'no_show' })}>No-show</button>
                <button type="button" className="quiet" onClick={() => patchSession(row.id, { status: 'canceled' })}>Canceled</button>
              </div>
            </article>
          ))}
        </section>
      ) : null}

      {desk?.focus.length ? (
        <section className="card">
          <p className="kicker">Focus</p>
          {desk.focus.map((item) => (
            <article className="confirm-row" key={item.key}>
              <div>
                <strong>{item.title}</strong>
                <p className="muted">{item.detail}</p>
              </div>
              <div className="action-row">
                <Link className="quiet" to={item.href}>Open</Link>
                {item.kind === 'session' && item.sessionId ? <button type="button" className="quiet" onClick={() => patchSession(item.sessionId!, { status: 'confirmed' })}>Confirm</button> : null}
                {item.kind === 'renewal' && item.packageId ? <button type="button" className="quiet" onClick={() => api(`/api/ui/renewals/${item.packageId}/draft`, { method: 'POST' }).then(load)}>Queue renewal text</button> : null}
                {item.kind === 'notes' && item.sessionId ? <button type="button" className="solid" onClick={() => setNotesFor({ id: item.sessionId!, first: (item.clientName ?? 'them').split(' ')[0] })}>Add notes</button> : null}
                <button type="button" className="quiet" onClick={() => mark(item.key, 'handled')}>Handled</button>
                <button type="button" className="quiet" onClick={() => mark(item.key, 'snooze')}>Snooze</button>
                <button type="button" className="quiet" onClick={() => mark(item.key, 'dismiss')}>Dismiss</button>
              </div>
            </article>
          ))}
        </section>
      ) : null}

      <div className="today-board">
        <section className="card">
          <p className="kicker">Systems</p>
          <div className="pulse-row">
            {data.pulse.map((item) => (
              <article className="card pulse-chip" key={item.name}>
                <Mark glyph={item.glyph} hue={item.hue} />
                <div>
                  <strong>{item.primary}</strong> {item.primaryLabel}
                  <p>{item.secondary}</p>
                </div>
              </article>
            ))}
          </div>
        </section>
        <section className="today-side">
          <h3>On the day</h3>
          {data.timeline.length === 0 ? <p className="muted">No session on the calendar today.</p> : (
            <ol className="timeline">
              {data.timeline.map((item) => (
                <li className="time-item" key={item.id}>
                  <strong>{item.time}</strong> {item.name}
                  <p className="muted">{item.type} · {item.status}{item.location ? <> · <DirectionsLink location={item.location} /></> : null}</p>
                </li>
              ))}
            </ol>
          )}
          <h3>First in line</h3>
          <div className="list">
            {data.preview.length === 0 ? <p className="muted">The queue is clear.</p> : data.preview.map((item) => (
              <Link className="card person" key={item.id} to="/approvals">
                <span className="queue-top"><Mark glyph={item.glyph} hue={item.hue} /><span><strong>{item.title}</strong><p>{item.businessName}</p></span></span>
                <span className="chip">{item.subtitle}</span>
              </Link>
            ))}
          </div>
        </section>
      </div>

      {modal && desk ? (
        <Drawer title={modalTitle(modal)} onClose={() => setModal(null)}>
          {modal === 'revenue' ? (
            <div>
              <p className="kicker">{desk.revenue.practiceName}</p>
              <p>RVLTN sales (this month) {money(desk.revenue.salesCents)}.</p>
              <p>Packages sold {money(desk.revenue.packageSalesCents)} · travel {money(desk.revenue.travelCents)} · collected {money(desk.revenue.paidCents)} · {desk.revenue.completedSessions} sessions completed this month.</p>
              {desk.revenue.unknownPriceCount ? <p className="muted">{unknownPriceNote(desk.revenue.unknownPriceCount)}</p> : null}
              <h3>Collected</h3>
              {desk.revenue.payments.length ? desk.revenue.payments.map((row) => <p key={row.id}>{row.client} · {row.label} · {money(row.paidCents)}{row.paidOn ? ` · ${row.paidOn}` : ''}</p>) : <p className="muted">No payments collected this month.</p>}
              <h3>Packages</h3>
              {desk.revenue.packages.length ? desk.revenue.packages.map((row) => <p key={row.id}>{row.client} · {row.sessionType} · {row.priceCents == null ? 'price unknown' : money(row.priceCents)}</p>) : <p className="muted">No packages purchased this month.</p>}
              {desk.replete ? (
                <section className="card replete-block">
                  <p className="kicker">{desk.replete.name}</p>
                  <p>Clinic commission this month {money(desk.replete.monthCommissionCents)}. Year to date {money(desk.replete.commissionCents)}.</p>
                  <p className="muted">Kept separate from RVLTN payments and packages.</p>
                </section>
              ) : null}
            </div>
          ) : null}
          {modal === 'travel' ? (
            <div>
              <p className="kicker">{desk.practiceName}</p>
              <p>Travel fees (this month) {money(desk.travel.totalCents)}.</p>
              <h3>Packages</h3>
              {desk.travel.packages.length ? desk.travel.packages.map((row) => <p key={row.id}>{row.client} · {row.sessionType} · {money(row.travelFeeCents)}</p>) : <p className="muted">No package travel fees.</p>}
              <h3>Sessions</h3>
              {desk.travel.sessions.length ? desk.travel.sessions.map((row) => <p key={row.id}>{row.client} · {money(row.travelFeeCents)}</p>) : <p className="muted">No session travel fees.</p>}
            </div>
          ) : null}
          {modal === 'sessions' ? (
            <div>
              <p className="kicker">{desk.practiceName}</p>
              <h3>Upcoming</h3>
              {desk.sessions.upcoming.map((row) => (
                <article className="confirm-row" key={row.id}>
                  <div><strong>{row.name}</strong><p className="muted">{row.when} · {row.status}</p></div>
                  <div className="action-row">
                    <button type="button" className="quiet" onClick={() => patchSession(row.id, { status: 'completed' }, row.name.split(' ')[0])}>Complete</button>
                    <button type="button" className="quiet" onClick={() => patchSession(row.id, { status: 'canceled' })}>Cancel</button>
                  </div>
                </article>
              ))}
              <h3>Recent</h3>
              {desk.sessions.recent.map((row) => <p key={row.id}>{row.name} · {row.when} · {row.status}</p>)}
            </div>
          ) : null}
          {modal === 'renewals' ? (
            <div>
              <p className="kicker">{desk.practiceName}</p>
              {desk.renewals.length ? desk.renewals.map((row) => (
                <article className="confirm-row" key={row.packageId}>
                  <div><strong>{row.name}</strong><p className="muted">{remainingLabel(row.purchased, row.purchased - row.left)} · {row.sessionType}</p></div>
                  <div className="action-row">
                    <Link className="quiet" to={`/clients/${row.clientId}`}>Open client</Link>
                    <button type="button" className="solid" onClick={() => api(`/api/ui/renewals/${row.packageId}/draft`, { method: 'POST' }).then(load)}>Queue renewal text</button>
                  </div>
                  {row.left <= 0 ? (
                    <form className="grid" onSubmit={(event) => {
                      event.preventDefault()
                      const form = renewForm[row.packageId] ?? { sessions: '', price: '', travel: '' }
                      api(`/api/ui/renewals/${row.packageId}/confirm`, { method: 'POST', body: JSON.stringify({ sessions: Number(form.sessions), priceCents: form.price ? Math.round(Number(form.price) * 100) : null, travelFeeCents: form.travel ? Math.round(Number(form.travel) * 100) : 0 }) }).then(load)
                    }}>
                      <p>Did {row.name} renew? Sessions / price / travel fee</p>
                      <input className="field" type="number" min="1" placeholder="Sessions" value={renewForm[row.packageId]?.sessions ?? ''} onChange={(event) => setRenewForm({ ...renewForm, [row.packageId]: { sessions: event.target.value, price: renewForm[row.packageId]?.price ?? '', travel: renewForm[row.packageId]?.travel ?? '' } })} />
                      <input className="field" type="number" min="0" placeholder="Price $" value={renewForm[row.packageId]?.price ?? ''} onChange={(event) => setRenewForm({ ...renewForm, [row.packageId]: { sessions: renewForm[row.packageId]?.sessions ?? '', price: event.target.value, travel: renewForm[row.packageId]?.travel ?? '' } })} />
                      <input className="field" type="number" min="0" placeholder="Travel fee $" value={renewForm[row.packageId]?.travel ?? ''} onChange={(event) => setRenewForm({ ...renewForm, [row.packageId]: { sessions: renewForm[row.packageId]?.sessions ?? '', price: renewForm[row.packageId]?.price ?? '', travel: event.target.value } })} />
                      <button className="solid" type="submit">Save renewal</button>
                    </form>
                  ) : null}
                </article>
              )) : <p className="muted">No packages are close to renewal.</p>}
            </div>
          ) : null}
        </Drawer>
      ) : null}
      {notesFor ? <SessionNotes sessionId={notesFor.id} firstName={notesFor.first} onClose={() => setNotesFor(null)} onSaved={() => { setNotesFor(null); load() }} /> : null}
    </section>
  )
}

function unknownPriceNote(count: number): string {
  return count === 1
    ? '1 package this month has an unknown price and is not included in sales.'
    : `${count} packages this month have an unknown price and are not included in sales.`
}

function modalTitle(modal: Exclude<Modal, null>): string {
  if (modal === 'revenue') return 'RVLTN sales (this month)'
  if (modal === 'travel') return 'Travel fees (this month)'
  if (modal === 'sessions') return 'Sessions'
  return 'Renewals'
}
