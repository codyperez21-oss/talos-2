import { useEffect, useState } from 'react'
import { api, when } from '../lib/api'
import { Mark } from '../components/Mark'
import { CollapsibleText } from '../components/CollapsibleText'

type Bot = { slug: string; name: string; epithet: string; glyph: string; hue: number; role: string; health: string; lastActivityAt: string | null; lastReport: { weekOf: string; title: string; summary: string } | null }

export function Bots() {
  const [bots, setBots] = useState<Bot[]>([])
  useEffect(() => { api<{ bots: Bot[] }>('/api/ui/bots').then((data) => setBots(data.bots)) }, [])
  return (
    <section className="page">
      <p className="kicker">Systems</p>
      <h2 className="display">Who is online</h2>
      <div className="grid cards cards-start">
        {bots.map((bot) => (
          <article className="card" key={bot.slug}>
            <Mark glyph={bot.glyph} hue={bot.hue} />
            <h3>{bot.name}</h3>
            <CollapsibleText className="muted" text={`${bot.epithet} · ${bot.role}`} />
            <p className={bot.health === 'steady' ? 'pill good' : 'pill hold'}>{bot.health}</p>
            <p className="muted">Last activity {when(bot.lastActivityAt) || '—'}</p>
            {bot.lastReport ? (
              <div className="bot-report">
                <p className="bot-report-title">{bot.lastReport.title}</p>
                <CollapsibleText text={bot.lastReport.summary} />
              </div>
            ) : <p className="muted">No weekly report yet.</p>}
          </article>
        ))}
      </div>
    </section>
  )
}
