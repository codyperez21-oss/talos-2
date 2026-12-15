import { useEffect, useState } from 'react'
import { api } from '../lib/api'

type Watch = { brief: { weekOf: string; text: string; actions: string[] } | null; items: { id: string; title: string; summary: string; sourceUrl: string | null }[] }

export function Watches() {
  const [peptide, setPeptide] = useState<Watch | null>(null)
  const [recovery, setRecovery] = useState<Watch | null>(null)
  useEffect(() => {
    api<Watch>('/api/ui/watches/peptide').then(setPeptide)
    api<Watch>('/api/ui/watches/recovery').then(setRecovery)
  }, [])
  return (
    <section className="page">
      <p className="kicker">Reading</p>
      <h2 className="display">Watches</h2>
      <div className="split">
        <WatchColumn title="Peptide" data={peptide} />
        <WatchColumn title="Recovery" data={recovery} />
      </div>
    </section>
  )
}

function WatchColumn({ title, data }: { title: string; data: Watch | null }) {
  if (!data) return <article className="card"><h3>{title}</h3></article>
  return (
    <article className="card">
      <h3>{title}</h3>
      {data.brief ? <p>{data.brief.text}</p> : <p className="muted">No brief this week.</p>}
      {data.items.map((item) => <p key={item.id}><strong>{item.title}</strong><br />{item.summary}</p>)}
    </article>
  )
}
