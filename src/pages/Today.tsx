import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, money } from '../lib/api'
import { Mark } from '../components/Mark'
import { QuoteLine } from '../components/QuoteLine'
import { HoloCore, type CoreRing } from '../components/HoloCore'
import { CommandWheel } from '../components/CommandWheel'
import { EtClock } from '../components/EtClock'
import type { Shares } from '../components/Shares'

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

export function Today({ name }: { name: string }) {
  const [data, setData] = useState<TodayData | null>(null)
  const [revenue, setRevenue] = useState<number | null>(null)
  const [focus, setFocus] = useState('queue')
  useEffect(() => {
    const load = () => {
      api<TodayData>('/api/ui/today').then(setData).catch(() => undefined)
      api<{ shares: Shares | null }>('/api/ui/clinics').then((board) => setRevenue(board.shares?.totals.commissionCents ?? null)).catch(() => undefined)
    }
    load()
    const onVis = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])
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
    { id: 'revenue', label: 'REVENUE', value: revenue == null ? '—' : money(revenue), detail: 'commission this month' },
  ]
  return (
    <section className="page today">
      <QuoteLine quote={data.quote} clock={<EtClock />} />
      <header className="today-head">
        <p className="kicker">{data.dateLabel}</p>
        <h2 className="display">{data.greeting}, {first}.</h2>
        {data.brief ? <p className="lede">{data.brief.body}</p> : null}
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
          <button type="button" className={`card pane${focus === 'schedule' ? ' front' : ''}`} onClick={() => setFocus('schedule')}>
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
          <button type="button" className={`card pane${focus === 'revenue' ? ' front' : ''}`} onClick={() => setFocus('revenue')}>
            <p className="kicker">Revenue</p>
            <strong className="metric">{revenue == null ? '—' : money(revenue)}</strong>
            <p>Commission booked this month, across every clinic.</p>
          </button>
          <article className="card pane quiet-pane">
            <p className="kicker">Next</p>
            <strong>{data.timeline[0] ? data.timeline[0].name : 'Clear'}</strong>
            <p>{data.timeline[0] ? `${data.timeline[0].time} · ${data.timeline[0].type}` : 'No session on the calendar today.'}</p>
          </article>
        </div>
      </div>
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
                  <p className="muted">{item.type} · {item.status}{item.location ? ` · ${item.location}` : ''}</p>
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
    </section>
  )
}
