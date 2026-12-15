import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { Orb } from '../components/Orb'
import { Mark } from '../components/Mark'
import { Orbit, type OrbitNode } from '../components/Orbit'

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
type Need = { businessName: string; glyph: string; hue: number }

export function Today({ name }: { name: string }) {
  const [data, setData] = useState<TodayData | null>(null)
  const [needs, setNeeds] = useState<Need[]>([])
  useEffect(() => {
    api<TodayData>('/api/ui/today').then(setData)
    api<{ cards: Need[] }>('/api/ui/approvals').then((queue) => setNeeds(queue.cards)).catch(() => undefined)
  }, [])
  if (!data) return <section className="page"><p className="kicker">Today</p></section>
  const tone = data.gateway.device === 'online' || data.gateway.device === 'demo' ? 'good' : data.gateway.server === 'fail' ? 'bad' : 'hold'
  const first = (name || data.displayName).split(' ')[0]
  const nodes = orbitNodes(data.pulse, needs)
  return (
    <section className="page">
      <div className="today-hero">
        <div>
          <p className="kicker">{data.dateLabel}</p>
          <h2 className="display">{data.greeting}, {first}.</h2>
          <p className="oracle">{data.brief?.body ?? data.quote?.text}</p>
          {data.quote && data.brief ? <p className="quote">“{data.quote.text}”{data.quote.attribution ? ` — ${data.quote.attribution}` : ''}</p> : null}
          <p className={`pill ${tone}`}>{data.gateway.detail}</p>
          {data.brief ? <button className="quiet" onClick={() => api(`/api/ui/briefs/${data.brief!.id}/dismiss`, { method: 'POST' }).then(() => setData({ ...data, brief: null }))}>Set aside</button> : null}
        </div>
        <Orb hue={36} label="Living oracle" />
      </div>
      <div className="meander" />
      <div className="today-board">
        <section className="card orbit-panel">
          <p className="kicker">What needs you</p>
          <Orbit nodes={nodes} center={String(data.badge)} caption="in the queue" />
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
            {data.preview.map((item) => (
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

function orbitNodes(pulse: TodayData['pulse'], needs: Need[]): OrbitNode[] {
  if (needs.length === 0) {
    return pulse.map((item) => ({ name: item.name, glyph: item.glyph, hue: item.hue, value: item.primary, label: item.primaryLabel }))
  }
  const map = new Map<string, OrbitNode>()
  for (const card of needs) {
    const current = map.get(card.businessName)
    if (current) current.value = String(Number(current.value) + 1)
    else map.set(card.businessName, { name: card.businessName, glyph: card.glyph, hue: card.hue, value: '1', label: 'waiting' })
  }
  return [...map.values()]
}
