import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'

type Action = { key: string; text: string }
type Item = { id: string; category: string | null; title: string; summary: string; sourceUrl: string | null }
type Watch = { brief: { id: string; weekOf: string; text: string; actions: Action[] } | null; items: Item[] }

export function Watches() {
  const [peptide, setPeptide] = useState<Watch | null>(null)
  const [recovery, setRecovery] = useState<Watch | null>(null)
  const [tag, setTag] = useState('all')
  const load = () => {
    api<Watch>('/api/ui/watches/peptide').then(setPeptide)
    api<Watch>('/api/ui/watches/recovery').then(setRecovery)
  }
  useEffect(() => { load() }, [])
  const tags = useMemo(() => {
    const found = new Set<string>()
    for (const item of [...(peptide?.items ?? []), ...(recovery?.items ?? [])]) if (item.category) found.add(item.category)
    return ['all', ...found]
  }, [peptide, recovery])
  async function act(key: string, action: string) {
    await api('/api/ui/desk-state', { method: 'POST', body: JSON.stringify({ key, action }) })
    load()
  }
  return (
    <section className="page">
      <p className="kicker">Reading</p>
      <h2 className="display">Watches</h2>
      <div className="action-row">
        {tags.map((name) => (
          <button key={name} type="button" className={tag === name ? 'chip active' : 'chip'} onClick={() => setTag(name)}>{name === 'all' ? 'All' : name}</button>
        ))}
      </div>
      <div className="split">
        <WatchColumn title="Peptide" data={peptide} tag={tag} onAct={act} />
        <WatchColumn title="Recovery" data={recovery} tag={tag} onAct={act} />
      </div>
    </section>
  )
}

function WatchColumn({ title, data, tag, onAct }: { title: string; data: Watch | null; tag: string; onAct: (key: string, action: string) => void }) {
  if (!data) return <article className="card"><h3>{title}</h3></article>
  const items = data.items.filter((item) => tag === 'all' || item.category === tag)
  return (
    <article className="card">
      <h3>{title}</h3>
      {data.brief ? <p>{linkify(data.brief.text)}</p> : <p className="muted">No brief this week.</p>}
      {data.brief?.actions.length ? (
        <div>
          <p className="kicker">Recommended actions</p>
          {data.brief.actions.map((action) => (
            <div className="confirm-row" key={action.key}>
              <p>{action.text}</p>
              <div className="action-row">
                <button type="button" className="quiet" onClick={() => onAct(action.key, 'done')}>Done</button>
                <button type="button" className="quiet" onClick={() => onAct(action.key, 'snooze')}>Snooze</button>
                <button type="button" className="quiet" onClick={() => onAct(action.key, 'dismiss')}>Dismiss</button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {items.map((item) => (
        <article key={item.id}>
          <p><strong>{item.title}</strong> {item.category ? <span className="chip">{item.category}</span> : null}</p>
          <p>{item.summary}</p>
          {safeUrl(item.sourceUrl) ? <p><a href={item.sourceUrl!} target="_blank" rel="noopener noreferrer">Source</a></p> : null}
          <div className="action-row">
            <button type="button" className="quiet" onClick={() => onAct(`watch-item:${item.id}`, 'done')}>Done</button>
            <button type="button" className="quiet" onClick={() => onAct(`watch-item:${item.id}`, 'snooze')}>Snooze</button>
            <button type="button" className="quiet" onClick={() => onAct(`watch-item:${item.id}`, 'dismiss')}>Dismiss</button>
          </div>
        </article>
      ))}
    </article>
  )
}

function safeUrl(value: string | null): boolean {
  return Boolean(value && /^https?:\/\//i.test(value))
}

function linkify(text: string) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g)
  return parts.map((part, index) => /^https?:\/\//i.test(part)
    ? <a key={index} href={part} target="_blank" rel="noopener noreferrer">{part}</a>
    : <span key={index}>{part}</span>)
}
