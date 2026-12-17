import type { ReactNode } from 'react'
import { toneLabel } from '../../shared/quote'

export function QuoteLine({ quote, clock }: { quote: { text: string; tone?: string | null; attribution: string | null } | null; clock?: ReactNode }) {
  if (!quote?.text) return null
  return (
    <header className="holo-quote">
      <div className="quote-top">
        <p className="kicker">{toneLabel(quote.tone)}</p>
        {clock}
      </div>
      <p className="quote-text">"{quote.text}"</p>
      {quote.attribution ? <p className="quote-attr">— {quote.attribution}</p> : null}
      <div className="meander circuit" />
    </header>
  )
}
