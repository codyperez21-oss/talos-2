import { toneLabel } from '../../shared/quote'

export function QuoteLine({ quote }: { quote: { text: string; tone?: string | null; attribution: string | null } | null }) {
  if (!quote?.text) return null
  return (
    <header className="holo-quote">
      <p className="kicker">{toneLabel(quote.tone)}</p>
      <p className="quote-text">"{quote.text}"</p>
      {quote.attribution ? <p className="quote-attr">— {quote.attribution}</p> : null}
    </header>
  )
}
