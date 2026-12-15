import { useEffect, useState } from 'react'
import { api } from '../lib/api'

type Card = {
  id: string
  family: string
  title: string
  subtitle: string
  businessName: string
  glyph: string
  hue: number
  detail: Record<string, unknown>
}
type Queue = { cards: Card[]; badge: number; history: { id: string; title: string; label: string; when: string; businessName: string }[] }
type Decide = { ok: true; undo_until: string | null; send_state: string | null; recorded: true }

export function Approvals() {
  const [queue, setQueue] = useState<Queue | null>(null)
  const [index, setIndex] = useState(0)
  const [note, setNote] = useState('')
  const [edit, setEdit] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState<{ text: string; family: string; id: string; until: number | null } | null>(null)
  const load = () => api<Queue>('/api/ui/approvals').then((data) => { setQueue(data); setIndex((current) => Math.min(current, Math.max(0, data.cards.length - 1))) })
  useEffect(() => { load() }, [])
  const card = queue?.cards[index]
  useEffect(() => {
    setNote('')
    setEditing(false)
    setEdit(typeof card?.detail.draftText === 'string' ? card.detail.draftText : '')
  }, [card?.id])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((event.target as HTMLElement).tagName)) return
      if (event.key === 'j') setIndex((value) => Math.min((queue?.cards.length ?? 1) - 1, value + 1))
      if (event.key === 'k') setIndex((value) => Math.max(0, value - 1))
      if (event.key === 'a') act('approve')
      if (event.key === 'h') act('hold')
      if (event.key === 'r') act('reject')
      if (event.key === 'e') setEditing(true)
      if (event.key === 'u' && toast) undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  useEffect(() => {
    if (!toast?.until) return
    const timer = window.setTimeout(() => {
      api<{ handed: number }>('/api/ui/release', { method: 'POST' }).then((result) => {
        setToast({ text: result.handed > 0 ? 'Handed to the gateway.' : 'Recorded. It leaves when the day is open.', family: toast.family, id: toast.id, until: null })
        load()
      })
    }, Math.max(0, toast.until - Date.now()))
    return () => window.clearTimeout(timer)
  }, [toast?.until, toast?.id])

  async function act(action: string, extra: Record<string, unknown> = {}) {
    if (!card) return
    setError('')
    const seenMap: Record<string, string> = {}
    const drafts = Array.isArray(card.detail.drafts) ? card.detail.drafts as { id: string; draftHash: string }[] : []
    for (const draft of drafts) seenMap[draft.id] = draft.draftHash
    const items = Array.isArray(card.detail.items) ? (card.detail.items as { itemNo: number; draftHash?: string }[]).map((item) => ({ item_no: item.itemNo, decision: 'include' })) : undefined
    for (const item of (card.detail.items as { itemNo: number; draftHash?: string }[] | undefined) ?? []) {
      if (item.draftHash) seenMap[String(item.itemNo)] = item.draftHash
    }
    try {
      const result = await api<Decide>('/api/ui/decide', {
        method: 'POST',
        body: JSON.stringify({
          family: card.family, id: card.id, action, note, seen: card.detail.draftHash, seenMap, items, text: editing ? edit : undefined, ...extra,
        }),
      })
      const text = result.send_state === 'queued'
        ? 'Recorded. It stays until the next open hour.'
        : result.undo_until
          ? 'Recorded. Undo is open until it leaves.'
          : 'Recorded.'
      setToast({ text, family: card.family, id: card.id, until: result.undo_until ? new Date(result.undo_until).getTime() : null })
      if (!result.undo_until) load()
    } catch (err) {
      setError(err instanceof Error ? err.message.replaceAll('_', ' ') : 'Not recorded')
    }
  }
  async function undo() {
    if (!toast) return
    await api('/api/ui/undo', { method: 'POST', body: JSON.stringify({ family: toast.family, id: toast.id }) })
    setToast(null)
    load()
  }
  if (!queue) return <section className="page"><p className="kicker">Approvals</p></section>
  const label = card?.family === 'text' && card.detail.recipientMode === 'single' ? 'Approve and send' : card?.family === 'text' ? 'Approve for Hermes' : 'Approve'
  return (
    <section className="page">
      <p className="kicker">One queue · {queue.badge}</p>
      <h2 className="display">What needs you</h2>
      <div className="meander" />
      {queue.cards.length === 0 ? <p className="lede">The queue is clear.</p> : null}
      <div className="split focus-first">
        <div className="list">
          {queue.cards.map((item, itemIndex) => (
            <button key={item.id} className="card" style={{ textAlign: 'left', borderColor: itemIndex === index ? 'var(--gold)' : undefined }} onClick={() => setIndex(itemIndex)}>
              <span className="glyph" style={{ ['--hue' as string]: item.hue }}>{item.glyph}</span>
              <strong> {item.title}</strong>
              <p className="muted">{item.businessName} · {item.subtitle}</p>
            </button>
          ))}
        </div>
        {card ? (
          <article className="card swipe" aria-label={card.title}
            onPointerDown={(event) => { (event.currentTarget as HTMLElement).dataset.x = String(event.clientX) }}
            onPointerUp={(event) => {
              const start = Number((event.currentTarget as HTMLElement).dataset.x ?? event.clientX)
              const delta = event.clientX - start
              if (delta > 90 && card.family === 'text') act('approve')
              if (delta < -90) act('reject')
            }}>
            <p className="kicker">{card.businessName}</p>
            <h3>{card.title}</h3>
            <p className="muted">{card.subtitle}</p>
            {typeof card.detail.draftText === 'string' ? <p>{card.detail.draftText}</p> : null}
            {typeof card.detail.text === 'string' ? <p>{card.detail.text}</p> : null}
            {typeof card.detail.startAt === 'string' ? <p>{new Date(card.detail.startAt).toLocaleString()}</p> : null}
            {Array.isArray(card.detail.drafts) ? (card.detail.drafts as { id: string; practiceName: string; draftText: string }[]).map((draft) => (
              <p key={draft.id}><strong>{draft.practiceName}</strong><br />{draft.draftText}</p>
            )) : null}
            {Array.isArray(card.detail.items) ? (card.detail.items as { itemNo: number; platform: string; action: string; targetHandle?: string; draftText?: string }[]).map((item) => (
              <p key={item.itemNo}>{item.platform} · {item.action} {item.targetHandle}<br />{item.draftText}</p>
            )) : null}
            {typeof card.detail.sendError === 'string' ? <p className="error">{card.detail.sendError}</p> : null}
            {editing ? <textarea value={edit} onChange={(event) => setEdit(event.target.value)} /> : null}
            <label>Note<input className="field" value={note} onChange={(event) => setNote(event.target.value)} /></label>
            <div className="row">
              {card.family === 'delivery' ? (
                <>
                  <button className="solid" onClick={() => act('retry', { confirm: true })}>Retry</button>
                  <button className="quiet" onClick={() => act('send_now', { confirm: true })}>Send now</button>
                  <button className="danger" onClick={() => act('dismiss')}>Dismiss</button>
                </>
              ) : card.family === 'lead' ? (
                <>
                  <button className="solid" onClick={() => act('mark_call_ready')}>Call ready</button>
                  <button className="quiet" onClick={() => act('hold')}>Hold</button>
                  <button className="danger" onClick={() => act('do_not_contact')}>Do not contact</button>
                </>
              ) : card.family === 'action_item' ? (
                <>
                  <button className="solid" onClick={() => act('approve')}>Approve</button>
                  {Array.isArray(card.detail.options) ? (card.detail.options as { id: string; label: string }[]).map((option) => (
                    <button key={option.id} className="quiet" onClick={() => act('option', { optionId: option.id })}>{option.label}</button>
                  )) : null}
                  <button className="danger" onClick={() => act('dismiss')}>Dismiss</button>
                </>
              ) : (
                <>
                  <button className="solid" onClick={() => act(editing ? 'edit' : 'approve')}>{editing ? 'Save and approve' : label}</button>
                  <button className="quiet" onClick={() => setEditing(true)}>Edit</button>
                  <button className="quiet" onClick={() => act('hold')}>Hold</button>
                  <button className="danger" onClick={() => act('reject')}>Reject</button>
                </>
              )}
            </div>
            {error ? <p className="error">{error}</p> : null}
            <p className="muted">Swipe right to approve a text, left to reject. Keys j k a h r e u.</p>
          </article>
        ) : null}
      </div>
      <h3>Recent</h3>
      <div className="list">
        {queue.history.slice(0, 8).map((item) => <p key={item.id} className="muted">{item.businessName} · {item.title} · {item.label}</p>)}
      </div>
      {toast ? <div className="toast" role="status"><span>{toast.text}</span>{toast.until ? <button className="quiet" onClick={undo}>Undo</button> : null}</div> : null}
    </section>
  )
}
