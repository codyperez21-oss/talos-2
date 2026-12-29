import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, money } from '../lib/api'
import { Drawer } from '../components/Drawer'
import { SharesView, type Shares } from '../components/Shares'
import { ClinicOverview, PartnerPayoutCard, type Overview, type PartnerPayouts, type PayoutMonth } from '../components/ClinicMoney'
import { StatusFlag } from '../components/StatusFlag'

type ShareGroup = { id: string; name: string; partnerLabel: string; partnerPercent: number }
type Clinic = {
  id: string
  name: string
  address: string | null
  cadenceDays: number
  ageDays: number | null
  overdue: boolean
  relationshipSummary: string | null
  contactName: string | null
  shareGroup: ShareGroup | null
  sales: {
    grossCents: number
    earnedCents: number
    partnerCents: number
    mineCents: number
    orderCount: number
    lastOrderDate: string | null
    topMover: { product: string; qty: number; spendCents: number } | null
  }
  revenue: { grossCents: number; commissionCents: number; mineCents: number; partnerCents: number; groupName: string | null } | null
}
type Payload = {
  clinics: Clinic[]
  commissions: { earned: number; paid: number; pending: number; orders: number } | null
  shares: Shares | null
  overview: Overview | null
  partnerPayouts: PartnerPayouts | null
}

export function Clinics() {
  const [period, setPeriod] = useState<string | null>(null)
  const [data, setData] = useState<Payload | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importNote, setImportNote] = useState<string | null>(null)
  const load = (next = period) => api<Payload>(`/api/ui/clinics${next ? `?period=${encodeURIComponent(next)}` : ''}`).then(setData)
  useEffect(() => { load() }, [])
  async function mark(row: PayoutMonth) {
    const key = `${row.period}:${row.shareGroupId}`
    setBusy(key)
    try {
      await api(`/api/ui/partner-payouts/${row.period}`, {
        method: 'POST',
        body: JSON.stringify({ shareGroupId: row.shareGroupId, status: row.status === 'paid' ? 'pending' : 'paid' }),
      })
      await load()
    } finally {
      setBusy(null)
    }
  }
  if (!data) return <section className="page"><p className="kicker">Relationships</p></section>
  return (
    <section className="page">
      <p className="kicker">Relationships</p>
      <div className="row">
        <h2 className="display">Clinics</h2>
        <button type="button" className="quiet" onClick={() => setImportOpen(true)}>Import Path CSV</button>
      </div>
      {data.overview ? <ClinicOverview overview={data.overview} /> : null}
      {data.partnerPayouts ? <PartnerPayoutCard payouts={data.partnerPayouts} busy={busy} onMark={mark} /> : null}
      {data.commissions ? <p className="muted">Commission ledger this year {money(data.commissions.earned)} earned · {money(data.commissions.paid)} paid · {money(data.commissions.pending)} pending · {data.commissions.orders} orders.</p> : null}
      {data.shares ? <SharesView shares={data.shares} onPeriod={(next) => { setPeriod(next); load(next) }} /> : null}
      <div className="clinic-grid">
        {data.clinics.map((clinic) => (
          <article className="card" key={clinic.id}>
            <div className="row">
              <h3><Link to={`/clinics/${clinic.id}`}>{clinic.name}</Link></h3>
              {clinic.overdue ? <span className="pill hold"><StatusFlag kind="overdue">Overdue</StatusFlag></span> : null}
              {clinic.shareGroup ? <span className="chip split-badge">{clinic.shareGroup.partnerPercent}% Partner Split</span> : null}
            </div>
            <p className="muted">{clinic.contactName} · {clinic.address} · every {clinic.cadenceDays} days{clinic.ageDays != null ? ` · last touch ${clinic.ageDays}d` : ''}</p>
            <p>{clinic.relationshipSummary}</p>
            <p>Gross {money(clinic.sales.grossCents)} · commission {money(clinic.sales.earnedCents)} · partner {money(clinic.sales.partnerCents)} · yours {money(clinic.sales.mineCents)}</p>
            <p className="muted">{clinic.sales.orderCount} orders{clinic.sales.lastOrderDate ? ` · last ${clinic.sales.lastOrderDate}` : ''}</p>
            {clinic.sales.topMover ? <p>Top mover {clinic.sales.topMover.product} · {clinic.sales.topMover.qty} · {money(clinic.sales.topMover.spendCents)}</p> : <p className="muted">No line items yet.</p>}
            {clinic.revenue ? <p className="muted">This month snapshot {money(clinic.revenue.grossCents)} gross · {money(clinic.revenue.commissionCents)} commission{clinic.revenue.groupName ? ` · ${clinic.revenue.groupName}` : ''}</p> : null}
            <button className="quiet" onClick={() => api(`/api/ui/clinics/${clinic.id}/touch`, { method: 'POST', body: JSON.stringify({ notes: 'Touched base.', kind: 'note' }) }).then(() => load())}>Log a touch</button>
          </article>
        ))}
      </div>
      {importOpen ? (
        <Drawer title="Import Path CSV" onClose={() => setImportOpen(false)}>
          <p className="muted">Upload a Path order export or a line-item file. Re-importing the same order number updates that order and does not create a second copy.</p>
          <label className="file-label quiet">
            Choose CSV
            <input type="file" accept=".csv,text/csv" onChange={async (event) => {
              const file = event.target.files?.[0]
              if (!file) return
              const csv = await file.text()
              try {
                const result = await api<{ orders: number; items: number; unmatched: string[] }>('/api/ui/clinics/import-path', { method: 'POST', body: JSON.stringify({ csv }) })
                setImportNote(`Saved ${result.orders} ${result.orders === 1 ? 'order' : 'orders'} and ${result.items} ${result.items === 1 ? 'line item' : 'line items'}.${result.unmatched.length ? ` Unmatched: ${result.unmatched.join(', ')}` : ''}`)
                await load()
              } catch (err) {
                setImportNote(err instanceof Error ? err.message : 'Import failed')
              }
            }} />
          </label>
          {importNote ? <p>{importNote}</p> : null}
        </Drawer>
      ) : null}
    </section>
  )
}
