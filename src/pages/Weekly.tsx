import { useEffect, useState } from 'react'
import { api } from '../lib/api'

type Report = {
  slug: string; name: string; glyph: string; hue: number; missing: boolean; title: string; summary: string
  metrics: Record<string, number>; prev: Record<string, number>
  series: { label: string; points: { date: string; value: number }[] }[]
  items: { id: string; text: string; decision: string | null; status: string | null }[]
}
type Payload = { weekOf: string; weeks: string[]; deadlinePassed: boolean; deadlineLabel: string; reports: Report[] }

export function Weekly() {
  const [data, setData] = useState<Payload | null>(null)
  const [week, setWeek] = useState<string | null>(null)
  useEffect(() => { api<Payload>(`/api/ui/weekly${week ? `?week=${week}` : ''}`).then(setData) }, [week])
  if (!data) return <section className="page"><p className="kicker">Review</p></section>
  return (
    <section className="page">
      <p className="kicker">Week of {data.weekOf} · due {data.deadlineLabel}{data.deadlinePassed ? ' · past due' : ''}</p>
      <h2 className="display">The week, told back</h2>
      <div className="row">{data.weeks.map((item) => <button key={item} className={item === data.weekOf ? 'solid' : 'quiet'} onClick={() => setWeek(item)}>{item}</button>)}</div>
      <div className="grid cards">
        {data.reports.map((report) => (
          <article className="card" key={report.slug}>
            <div className="glyph" style={{ ['--hue' as string]: report.hue }}>{report.glyph}</div>
            <h3>{report.name}</h3>
            {report.missing ? <p className="error">No report for this week.</p> : <>
              <p>{report.summary}</p>
              {Object.entries(report.metrics).map(([label, value]) => (
                <p key={label}><span className="metric">{value}</span> {label}{report.prev[label] != null ? <span className="muted"> · was {report.prev[label]}</span> : null}</p>
              ))}
              {report.series[0] ? <Spark points={report.series[0].points} /> : null}
              {report.items.map((item) => <p key={item.id}>{item.text} {item.decision ? <span className="muted">· {item.decision}</span> : <span className="pill hold">in the queue</span>}</p>)}
            </>}
          </article>
        ))}
      </div>
    </section>
  )
}

function Spark({ points }: { points: { value: number }[] }) {
  if (points.length < 2) return null
  const max = Math.max(...points.map((point) => point.value), 1)
  const width = (points.length - 1) * 48
  const d = points.map((point, index) => `${index ? 'L' : 'M'} ${index * 48} ${34 - (point.value / max) * 28}`).join(' ')
  return <svg className="spark" viewBox={`0 0 ${width} 40`} aria-hidden="true"><path d={d} /></svg>
}
