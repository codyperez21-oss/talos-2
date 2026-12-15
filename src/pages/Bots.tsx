import { useEffect, useState } from 'react'
import { api, when } from '../lib/api'
import { Mark } from '../components/Mark'

type Bot = { slug: string; name: string; epithet: string; glyph: string; hue: number; role: string; health: string; lastActivityAt: string | null; lastReport: { weekOf: string; title: string; summary: string } | null }

export function Bots() {
  const [bots, setBots] = useState<Bot[]>([])
  useEffect(() => { api<{ bots: Bot[] }>('/api/ui/bots').then((data) => setBots(data.bots)) }, [])
  return (
    <section className="page">
      <p className="kicker">The house</p>
      <h2 className="display">Who is awake</h2>
      <div className="grid cards">
        {bots.map((bot) => (
          <article className="card" key={bot.slug}>
            <Mark glyph={bot.glyph} hue={bot.hue} />
            <h3>{bot.name}</h3>
            <p className="muted">{bot.epithet} · {bot.role}</p>
            <p className={bot.health === 'steady' ? 'pill good' : 'pill hold'}>{bot.health}</p>
            <p className="muted">Last activity {when(bot.lastActivityAt) || '—'}</p>
            {bot.lastReport ? <p>{bot.lastReport.title}. {bot.lastReport.summary}</p> : <p className="muted">No weekly report yet.</p>}
          </article>
        ))}
      </div>
    </section>
  )
}
