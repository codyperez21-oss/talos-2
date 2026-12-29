import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { formatNum, humanLabel } from '../lib/present'
import { Mark } from '../components/Mark'
import { Area } from '../components/Area'
import { StatusFlag } from '../components/StatusFlag'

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
      <p className="kicker">Week of {data.weekOf} · due {data.deadlineLabel}{data.deadlinePassed ? <> · <StatusFlag kind="past-due">Past due</StatusFlag></> : ''}</p>
      <h2 className="display">Weekly review</h2>
      <div className="row">{data.weeks.map((item) => <button key={item} className={item === data.weekOf ? 'solid' : 'quiet'} onClick={() => setWeek(item)}>{item}</button>)}</div>
      <div className="grid cards">
        {data.reports.map((report) => (
          <article className="card" key={report.slug}>
            <Mark glyph={report.glyph} hue={report.hue} />
            <h3>{report.name}</h3>
            {report.missing ? <p className="error"><StatusFlag kind="failed">No report for this week.</StatusFlag></p> : <>
              <p>{report.summary}</p>
              {Object.entries(report.metrics).map(([label, value]) => (
                <p key={label}><span className="metric">{formatNum(value)}</span> {humanLabel(label)}{report.prev[label] != null ? <span className="muted"> · was {formatNum(report.prev[label])}</span> : null}</p>
              ))}
              {report.series[0] ? <Area points={report.series[0].points} /> : null}
              {report.items.map((item) => <p key={item.id}>{item.text} {item.decision ? <span className="muted">· {item.decision}</span> : <span className="pill hold">in the queue</span>}</p>)}
            </>}
          </article>
        ))}
      </div>
    </section>
  )
}

