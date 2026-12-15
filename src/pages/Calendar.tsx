import { useEffect, useState } from 'react'
import { api } from '../lib/api'

type Event = { id: string; name: string; startsAt?: string; startAt?: string; sessionType: string | null; status: string; location: string | null }
type Payload = { sessions: Event[]; proposals: Event[] }

export function CalendarPage() {
  const [data, setData] = useState<Payload | null>(null)
  useEffect(() => {
    const from = new Date()
    from.setDate(from.getDate() - from.getDay())
    const to = new Date(from)
    to.setDate(from.getDate() + 7)
    api<Payload>(`/api/ui/calendar?from=${from.toISOString()}&to=${to.toISOString()}`).then(setData)
  }, [])
  if (!data) return <section className="page"><p className="kicker">Calendar</p></section>
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date()
    day.setDate(day.getDate() - day.getDay() + index)
    return day
  })
  const onDay = (day: Date, item: Event) => {
    const when = new Date(item.startsAt ?? item.startAt ?? 0)
    return when.toDateString() === day.toDateString()
  }
  return (
    <section className="page">
      <p className="kicker">The week</p>
      <h2 className="display">Calendar</h2>
      <p className="muted">Proposals stay proposals until you approve them. Approval is the only door.</p>
      <div className="week">
        {days.map((day) => (
          <article className="card day" key={day.toISOString()}>
            <strong>{day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</strong>
            {data.sessions.filter((item) => onDay(day, item)).map((item) => <p key={item.id}>{item.name}<br /><span className="muted">{item.status}</span></p>)}
            {data.proposals.filter((item) => onDay(day, item)).map((item) => <p key={item.id}>{item.name}<br /><span className="muted">proposal</span></p>)}
          </article>
        ))}
      </div>
    </section>
  )
}
