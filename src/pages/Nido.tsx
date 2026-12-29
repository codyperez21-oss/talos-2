import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { Mark } from '../components/Mark'
import { DocumentList } from '../components/DocumentList'
import { CollapsibleText } from '../components/CollapsibleText'

type Payload = { name: string; glyph: string; phase: string; categories: { category: string; items: { id: string; text: string; status: string }[] }[]; log: { id: string; date: string; contact: string | null; notes: string }[] } | null

export function Nido() {
  const [data, setData] = useState<Payload>(null)
  const load = () => api<Payload>('/api/ui/nido').then(setData)
  useEffect(() => { load() }, [])
  if (!data) return <section className="page"><p className="kicker">Venture</p></section>
  return (
    <section className="page">
      <div className="queue-top">
        <Mark glyph={data.glyph} />
        <div>
          <p className="kicker">{data.phase.replaceAll('_', ' ')}</p>
          <h2 className="display">{data.name}</h2>
        </div>
      </div>
      <div className="grid cards cards-start">
        {data.categories.map((group) => (
          <article className="card" key={group.category}>
            <h3>{group.category}</h3>
            {group.items.map((item) => (
              <div className="nido-item" key={item.id}>
                <button type="button" className="quiet" onClick={() => api(`/api/ui/nido/items/${item.id}`, { method: 'PATCH', body: JSON.stringify({ status: item.status === 'done' ? 'pending' : 'done' }) }).then(load)}>{item.status === 'done' ? 'Done' : 'Open'}</button>
                <CollapsibleText text={item.text} />
              </div>
            ))}
          </article>
        ))}
      </div>
      <h3>Log</h3>
      {data.log.map((entry) => (
        <div className="nido-log" key={entry.id}>
          <p className="muted nido-log-head">{entry.date}{entry.contact ? ` · ${entry.contact}` : ''}</p>
          <CollapsibleText text={entry.notes} />
        </div>
      ))}
      <DocumentList bucket="nido" title="Project documents" />
    </section>
  )
}
