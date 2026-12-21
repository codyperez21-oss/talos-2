import { money } from '../lib/api'

export type MoneyTotals = {
  grossCents: number
  earnedCents: number
  paidCents: number
  pendingCents: number
  partnerCents: number
  mineCents: number
  orderCount: number
}

export type Overview = {
  lifetime: MoneyTotals
  ytd: MoneyTotals
  partnerOwedCents: number
}

export type PayoutMonth = {
  period: string
  shareGroupId: string
  shareGroupName: string
  partnerLabel: string
  partnerPercent: number
  grossCents: number
  earnedCents: number
  partnerOwedCents: number
  myShareCents: number
  status: 'pending' | 'paid'
  paidAt: string | null
  note: string | null
}

export type PartnerPayouts = {
  unpaidTotalCents: number
  paidTotalCents: number
  months: PayoutMonth[]
}

export function ClinicOverview({ overview }: { overview: Overview }) {
  return (
    <section className="card">
      <p className="kicker">Gross overview</p>
      <div className="stat-row">
        <Figure label="Lifetime revenue" value={money(overview.lifetime.grossCents)} />
        <Figure label="YTD revenue" value={money(overview.ytd.grossCents)} />
        <Figure label="Your share, lifetime" value={money(overview.lifetime.mineCents)} />
        <Figure label="Your share, YTD" value={money(overview.ytd.mineCents)} />
        <Figure label="Partner payout owed" value={money(overview.partnerOwedCents)} />
      </div>
      <p className="muted">
        Lifetime commission {money(overview.lifetime.earnedCents)} · paid {money(overview.lifetime.paidCents)} · pending {money(overview.lifetime.pendingCents)} · {overview.lifetime.orderCount} orders.
        {' '}YTD commission {money(overview.ytd.earnedCents)} · partner split {money(overview.ytd.partnerCents)} · {overview.ytd.orderCount} orders.
      </p>
    </section>
  )
}

export function PartnerPayoutCard({ payouts, busy, onMark }: { payouts: PartnerPayouts; busy?: string | null; onMark?: (row: PayoutMonth) => void }) {
  return (
    <section className="card">
      <p className="kicker">Partner payout</p>
      <h3>Amount owed to partner</h3>
      <p className="metric">{money(payouts.unpaidTotalCents)}</p>
      <p className="muted">Already paid {money(payouts.paidTotalCents)}</p>
      {payouts.months.length ? (
        <div className="payout-table">
          {payouts.months.map((row) => {
            const key = `${row.period}:${row.shareGroupId}`
            return (
              <div className="payout-row" key={key}>
                <div>
                  <strong>{row.period}</strong>
                  <p className="muted">{row.shareGroupName} · {row.partnerLabel} {row.partnerPercent}%</p>
                  {row.note ? <p className="muted">{row.note}</p> : null}
                </div>
                <div>
                  <p>Partner {money(row.partnerOwedCents)}</p>
                  <p className="muted">Gross {money(row.grossCents)} · yours {money(row.myShareCents)}</p>
                </div>
                <span className={row.status === 'paid' ? 'chip active' : 'chip hold'}>{row.status === 'paid' ? 'Paid' : 'Unpaid'}</span>
                {onMark ? (
                  <button type="button" className="solid" disabled={busy === key} onClick={() => onMark(row)}>
                    {row.status === 'paid' ? 'Undo' : 'Mark paid'}
                  </button>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : <p className="muted">No partner months yet.</p>}
    </section>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span className="metric">{value}</span>
      <p>{label}</p>
    </div>
  )
}
