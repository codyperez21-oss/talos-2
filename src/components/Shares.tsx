import { money } from '../lib/api'

export type Shares = {
  period: string
  currentPeriod: string
  previousPeriod: string
  groups: {
    id: string
    name: string
    partnerLabel: string
    partnerPercent: number
    grossCents: number
    commissionCents: number
    mineCents: number
    partnerCents: number
  }[]
  ungrouped: { grossCents: number; commissionCents: number; mineCents: number; partnerCents: number }
  totals: { grossCents: number; commissionCents: number; mineCents: number; partnerCents: number }
}

export function SharesView({ shares, onPeriod }: { shares: Shares; onPeriod: (period: string) => void }) {
  const viewingNow = shares.period === shares.currentPeriod
  return (
    <section className="card share-board">
      <div className="row">
        <h3>Revenue share</h3>
        <button type="button" className={viewingNow ? 'solid' : 'quiet'} onClick={() => onPeriod(shares.currentPeriod)}>This month</button>
        <button type="button" className={viewingNow ? 'quiet' : 'solid'} onClick={() => onPeriod(shares.previousPeriod)}>Last month</button>
      </div>
      <p className="muted">{shares.period} · mine {money(shares.totals.mineCents)} · partner {money(shares.totals.partnerCents)} · commission {money(shares.totals.commissionCents)}</p>
      <div className="share-grid">
        {shares.groups.map((group) => (
          <article key={group.id}>
            <h4>{group.name}</h4>
            <p>{group.partnerLabel} · {group.partnerPercent}%</p>
            <p>Commission {money(group.commissionCents)}</p>
            <p>Mine {money(group.mineCents)} · partner {money(group.partnerCents)}</p>
          </article>
        ))}
        <article>
          <h4>Ungrouped</h4>
          <p>No partner on these clinics.</p>
          <p>Commission {money(shares.ungrouped.commissionCents)}</p>
          <p>Mine {money(shares.ungrouped.mineCents)}</p>
        </article>
      </div>
    </section>
  )
}
