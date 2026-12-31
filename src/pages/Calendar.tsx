import { FormEvent, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { Drawer } from '../components/Drawer'
import { DirectionsLink } from '../components/DirectionsLink'
import { SessionNotes } from '../components/SessionNotes'

type Event = { id: string; clientId?: string; name: string; startsAt?: string; startAt?: string; sessionType: string | null; status: string; location: string | null; note?: string | null; notesSubmittedAt?: string | null }
type Payload = { sessions: Event[]; proposals: Event[] }
type Person = { id: string; name: string }

function startOfWeek(anchor: Date): Date {
  const day = new Date(anchor)
  day.setHours(0, 0, 0, 0)
  day.setDate(day.getDate() - day.getDay())
  return day
}

function addDays(day: Date, count: number): Date {
  const next = new Date(day)
  next.setDate(next.getDate() + count)
  return next
}

function labelStatus(status: string): string {
  if (status === 'no_show') return 'No-show'
  if (status === 'canceled' || status === 'cancelled') return 'Canceled'
  if (status === 'confirmed') return 'Confirmed'
  return status
}

export function CalendarPage() {
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()))
  const [data, setData] = useState<Payload | null>(null)
  const [people, setPeople] = useState<Person[]>([])
  const [selected, setSelected] = useState<Event | null>(null)
  const [adding, setAdding] = useState(false)
  const [notesFor, setNotesFor] = useState<{ id: string; first: string } | null>(null)
  const load = (start: Date) => {
    const end = addDays(start, 7)
    api<Payload>(`/api/ui/calendar?from=${start.toISOString()}&to=${end.toISOString()}`).then(setData)
  }
  useEffect(() => { load(weekStart) }, [weekStart])
  useEffect(() => { api<{ clients: Person[] }>('/api/ui/clients').then((result) => setPeople(result.clients)) }, [])
  if (!data) return <section className="page"><p className="kicker">Calendar</p></section>
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index))
  const onDay = (day: Date, item: Event) => new Date(item.startsAt ?? item.startAt ?? 0).toDateString() === day.toDateString()
  const weekLabel = `${weekStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${addDays(weekStart, 6).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
  async function updateSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    const form = new FormData(event.currentTarget)
    const status = String(form.get('status'))
    await api(`/api/ui/sessions/${selected.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, startsAt: new Date(String(form.get('when'))).toISOString() }),
    })
    const first = selected.name.split(' ')[0]
    const sessionId = selected.id
    setSelected(null)
    if (status === 'completed') setNotesFor({ id: sessionId, first })
    load(weekStart)
  }
  async function addSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    await api('/api/ui/sessions', {
      method: 'POST',
      body: JSON.stringify({
        clientId: form.get('clientId'),
        startsAt: new Date(String(form.get('when'))).toISOString(),
        status: form.get('status'),
        location: form.get('location'),
      }),
    })
    setAdding(false)
    load(weekStart)
  }
  return (
    <section className="page">
      <p className="kicker">The week</p>
      <h2 className="display">Calendar</h2>
      <p className="muted">Proposals stay proposals until you approve them. Approval is the only door.</p>
      <div className="week-nav">
        <button type="button" className="quiet" onClick={() => setWeekStart((day) => addDays(day, -7))}>Previous week</button>
        <button type="button" className="quiet" onClick={() => setWeekStart(startOfWeek(new Date()))}>Today</button>
        <button type="button" className="quiet" onClick={() => setWeekStart((day) => addDays(day, 7))}>Next week</button>
        <button type="button" className="solid" onClick={() => setAdding(true)}>+ Add session</button>
        <span className="muted">{weekLabel}</span>
      </div>
      <div className="week">
        {days.map((day) => (
          <article className="card day" key={day.toISOString()}>
            <strong>{day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</strong>
            {data.sessions.filter((item) => onDay(day, item)).map((item) => (
              <p key={item.id}><button type="button" className="session-hit" onClick={() => setSelected(item)}>{item.name}<br /><span className="muted">{labelStatus(item.status)}</span></button>{item.location ? <><br /><DirectionsLink location={item.location} /></> : null}</p>
            ))}
            {data.proposals.filter((item) => onDay(day, item)).map((item) => <p key={item.id}>{item.name}<br /><span className="muted">proposal</span></p>)}
          </article>
        ))}
      </div>
      {selected ? (
        <Drawer title={selected.name} onClose={() => setSelected(null)}>
          <form className="grid" onSubmit={updateSession}>
            <label>When<input className="field" name="when" type="datetime-local" required defaultValue={toLocalInput(selected.startsAt ?? selected.startAt ?? '')} /></label>
            <label>Status<select className="field" name="status" defaultValue={selected.status === 'cancelled' ? 'canceled' : selected.status}>
              <option value="completed">Completed</option>
              <option value="scheduled">Scheduled</option>
              <option value="confirmed">Confirmed</option>
              <option value="canceled">Canceled</option>
              <option value="no_show">No-show</option>
            </select></label>
            {selected.status === 'completed' && !selected.notesSubmittedAt ? <button type="button" className="quiet" onClick={() => setNotesFor({ id: selected.id, first: selected.name.split(' ')[0] })}>Add session notes</button> : null}
            <button className="solid" type="submit">Update session</button>
          </form>
        </Drawer>
      ) : null}
      {adding ? (
        <Drawer title="Add session" onClose={() => setAdding(false)}>
          <form className="grid" onSubmit={addSession}>
            <label>Client<select className="field" name="clientId" required defaultValue=""><option value="" disabled>Choose</option>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
            <label>When<input className="field" name="when" type="datetime-local" required /></label>
            <label>Status<select className="field" name="status" defaultValue="scheduled"><option value="scheduled">Scheduled</option><option value="confirmed">Confirmed</option><option value="completed">Completed</option><option value="canceled">Canceled</option><option value="no_show">No-show</option></select></label>
            <label>Location<input className="field" name="location" /></label>
            <button className="solid" type="submit">Save session</button>
          </form>
        </Drawer>
      ) : null}
      {notesFor ? <SessionNotes sessionId={notesFor.id} firstName={notesFor.first} onClose={() => setNotesFor(null)} onSaved={() => { setNotesFor(null); load(weekStart) }} /> : null}
    </section>
  )
}

function toLocalInput(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
