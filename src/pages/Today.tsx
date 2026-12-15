import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { Orb } from '../components/Orb'

type TodayData = {
  greeting: string
  displayName: string
  dateLabel: string
  quote: { text: string; attribution: string | null } | null
  brief: { id: string; body: string } | null
  badge: number
  preview: { id: string; family: string; title: string; subtitle: string; glyph: string; hue: number; businessName: string }[]
  timeline: { id: string; time: string; name: string; type: string; status: string; location: string | null }[]
  pulse: { name: string; glyph: string; hue: number; primary: string; primaryLabel: string; secondary: string }[]
  gateway: { mode: string; server: string; device: string; detail: string }
}

export function Today({ name }: { name: string }) {
  const [data, setData] = useState<TodayData | null>(null)
  useEffect(() => { api<TodayData>('/api/ui/today').then(setData) }, [])
  if (!data) return <section className="page"><p className="kicker">Today</p></section>
  const tone = data.gateway.device === 'online' || data.gateway.device === 'demo' ? 'good' : data.gateway.server === 'fail' ? 'bad' : 'hold'
  return (
    <section className="page">
      <div className="today-hero">
        <div>
          <p className="kicker">{data.dateLabel}</p>
          <h2 className="display">{data.greeting}, {name.split(' ')[0] || data.displayName.split(' ')[0]}.</h2>
          {data.quote ? <p className="lede">“{data.quote.text}”</p> : null}
        </div>
        <Orb hue={36} label="Living oracle" />
      </div>
      <div className="meander" />
      <p className={`pill ${tone}`}>{data.gateway.detail}</p>
      {data.brief ? (
        <article className="card">
          <p className="kicker">Morning</p>
          <p>{data.brief.body}</p>
          <button className="quiet" onClick={() => api(`/api/ui/briefs/${data.brief!.id}/dismiss`, { method: 'POST' }).then(() => setData({ ...data, brief: null }))}>Set aside</button>
        </article>
      ) : null}
      <div className="grid cards">
        {data.pulse.map((item) => (
          <article className="card" key={item.name} style={{ ['--hue' as string]: item.hue }}>
            <div className="glyph" style={{ ['--hue' as string]: item.hue }}>{item.glyph}</div>
            <h3>{item.name}</h3>
            <div className="metric">{item.primary}</div>
            <p>{item.primaryLabel}</p>
            <p>{item.secondary}</p>
          </article>
        ))}
        <article className="card">
          <p className="kicker">Waiting</p>
          <div className="metric">{data.badge}</div>
          <p>One queue. The count matches the list.</p>
          <Link to="/approvals">Open approvals</Link>
        </article>
      </div>
      <div className="split" style={{ marginTop: 16 }}>
        <section>
          <h3>On the day</h3>
          <div className="list">
            {data.timeline.length === 0 ? <p className="muted">No session on the calendar today.</p> : data.timeline.map((item) => (
              <article className="card" key={item.id}><strong>{item.time}</strong> {item.name}<p className="muted">{item.type} · {item.status}{item.location ? ` · ${item.location}` : ''}</p></article>
            ))}
          </div>
        </section>
        <section>
          <h3>First in line</h3>
          <div className="list">
            {data.preview.map((item) => (
              <Link className="card person" key={item.id} to="/approvals">
                <span><span className="glyph" style={{ ['--hue' as string]: item.hue }}>{item.glyph}</span> {item.title}</span>
                <span className="muted">{item.subtitle}</span>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </section>
  )
}
