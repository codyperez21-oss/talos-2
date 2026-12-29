import { useEffect, useState } from 'react'
import { api, when } from '../lib/api'
import { humanLabel, waited } from '../lib/present'
import { Mark } from '../components/Mark'
import { HoldConfirm } from '../components/HoldConfirm'
import { playTone } from '../lib/sound'
import { StatusFlag } from '../components/StatusFlag'

type Card = {
  id: string
  family: string
  title: string
  subtitle: string
  businessName: string
  glyph: string
  hue: number
  createdAt?: string
  detail: Record<string, unknown>
}
type Queue = { cards: Card[]; badge: number; history: { id: string; title: string; label: string; when: string; businessName: string }[] }
type Decide = { ok: true; undo_until: string | null; send_state: string | null; recorded: true }

const FAMILY: Record<string, string> = {
  text: 'Text',
  appointment: 'Session',
  outreach_batch: 'Campaign',
  social_batch: 'Social',
  action_item: 'Decision',
  delivery: 'Delivery',
  lead: 'Clinic',
}

export function Approvals() {
  const [queue, setQueue] = useState<Queue | null>(null)
  const [index, setIndex] = useState(0)
  const [note, setNote] = useState('')
  const [edit, setEdit] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState<{ text: string; family: string; id: string; until: number | null } | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  const [departId, setDepartId] = useState<string | null>(null)
  const load = () => api<Queue>('/api/ui/approvals').then((data) => {
    setQueue(data)
    setDepartId(null)
    setIndex((current) => Math.min(current, Math.max(0, data.cards.length - 1)))
  })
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
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        if (result.handed > 0 && !reduce) {
          setDepartId(toast.id)
          window.setTimeout(() => load(), 560)
        } else load()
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
      playTone('confirm')
      setFlashId(card.id)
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
    setFlashId(null)
    load()
  }
  if (!queue) return <section className="page"><p className="kicker">Approvals</p></section>
  const label = card?.family === 'text' && card.detail.recipientMode === 'single' ? 'Approve and send' : card?.family === 'text' ? 'Approve batch' : 'Approve'
  const history = card ? queue.history.filter((item) => item.businessName === card.businessName) : []
  return (
    <section className="page">
      <p className="kicker">One queue · {queue.badge}</p>
      <h2 className="display">What needs you</h2>
      <div className="meander" />
      {queue.cards.length === 0 ? <p className="lede">The queue is clear.</p> : null}
      <div className="split focus-first approval-board">
        <div className="list">
          {queue.cards.map((item, itemIndex) => {
            const preview = snippet(item.detail)
            const motion = `${itemIndex === index ? ' selected' : ''}${flashId === item.id ? ' flash' : ''}${departId === item.id ? ' depart' : ''}`
            return (
              <button key={item.id} className={`card queue-card${motion}`} style={{ ['--hue' as string]: item.hue }} onClick={() => setIndex(itemIndex)}>
                <span className="queue-top">
                  <Mark glyph={item.glyph} hue={item.hue} />
                  <span>
                    <strong>{item.title}</strong>
                    <p>{item.businessName}</p>
                  </span>
                </span>
                {preview ? <p className="snippet">{preview}</p> : null}
                <span className="who-line">
                  <span className="chip">{FAMILY[item.family] ?? humanLabel(item.family)}</span>
                  <span className="muted">{waited(item.createdAt)}</span>
                </span>
              </button>
            )
          })}
        </div>
        {card ? (
          <article className={`card swipe approval-detail${flashId === card.id ? ' flash' : ''}${departId === card.id ? ' depart' : ''}`} aria-label={card.title}
            style={{ ['--hue' as string]: card.hue }}
            onPointerDown={(event) => { (event.currentTarget as HTMLElement).dataset.x = String(event.clientX) }}
            onPointerUp={(event) => {
              const start = Number((event.currentTarget as HTMLElement).dataset.x ?? event.clientX)
              const delta = event.clientX - start
              if (delta > 90 && card.family === 'text') act('approve')
              if (delta < -90) act('reject')
            }}>
            <div className="queue-top">
              <Mark glyph={card.glyph} hue={card.hue} />
              <div>
                <p className="kicker">{card.businessName}</p>
                <h3>{card.title}</h3>
              </div>
            </div>
            <span className="who-line">
              <span className="chip">{FAMILY[card.family] ?? card.family} · {humanLabel(card.subtitle)}</span>
              <span className="muted">{waited(card.createdAt)}{card.createdAt ? ` · since ${when(card.createdAt)}` : ''}</span>
            </span>
            {typeof card.detail.draftText === 'string' ? <blockquote className="draft">{card.detail.draftText}</blockquote> : null}
            {typeof card.detail.text === 'string' ? <blockquote className="draft">{card.detail.text}</blockquote> : null}
            {typeof card.detail.startAt === 'string' ? <p>{new Date(card.detail.startAt).toLocaleString()}</p> : null}
            {Array.isArray(card.detail.drafts) ? (card.detail.drafts as { id: string; practiceName: string; draftText: string }[]).map((draft) => (
              <blockquote className="draft" key={draft.id}><strong>{draft.practiceName}</strong><br />{draft.draftText}</blockquote>
            )) : null}
            {Array.isArray(card.detail.items) ? (card.detail.items as { itemNo: number; platform: string; action: string; targetHandle?: string; draftText?: string }[]).map((item) => (
              <blockquote className="draft" key={item.itemNo}>{item.platform} · {item.action} {item.targetHandle}<br />{item.draftText}</blockquote>
            )) : null}
            {typeof card.detail.sendError === 'string' ? <p className="error"><StatusFlag kind="failed">Failed: {card.detail.sendError.replaceAll('_', ' ').replaceAll(':', ', ')}</StatusFlag></p> : null}
            {editing ? <textarea value={edit} onChange={(event) => setEdit(event.target.value)} aria-label="Draft" /> : null}
            <label>Note<input className="field" value={note} onChange={(event) => setNote(event.target.value)} /></label>
            <div className="row">
              {card.family === 'delivery' ? (
                <>
                  <HoldConfirm label="Retry" onConfirm={() => act('retry', { confirm: true })} />
                  <button className="quiet" onClick={() => act('send_now', { confirm: true })}>Send now</button>
                  <button className="danger" onClick={() => act('dismiss')}>Dismiss</button>
                </>
              ) : card.family === 'lead' ? (
                <>
                  <HoldConfirm label="Call ready" onConfirm={() => act('mark_call_ready')} />
                  <button className="quiet" onClick={() => act('hold')}>Hold</button>
                  <button className="danger" onClick={() => act('do_not_contact')}>Do not contact</button>
                </>
              ) : card.family === 'action_item' ? (
                <>
                  <HoldConfirm label="Approve" onConfirm={() => act('approve')} />
                  {Array.isArray(card.detail.options) ? (card.detail.options as { id: string; label: string }[]).map((option) => (
                    <button key={option.id} className="quiet" onClick={() => act('option', { optionId: option.id })}>{option.label}</button>
                  )) : null}
                  <button className="danger" onClick={() => act('dismiss')}>Dismiss</button>
                </>
              ) : (
                <>
                  <HoldConfirm label={editing ? 'Save and approve' : label} onConfirm={() => act(editing ? 'edit' : 'approve')} />
                  <button className="quiet" onClick={() => setEditing(true)}>Edit</button>
                  <button className="quiet" onClick={() => act('hold')}>Hold</button>
                  <button className="danger" onClick={() => act('reject')}>Reject</button>
                </>
              )}
            </div>
            {error ? <p className="error"><StatusFlag kind="failed">Failed: {error}</StatusFlag></p> : null}
            <p className="muted">Hold the control to confirm. Swipe right to approve a text, left to reject. Keys j k a h r e u.</p>
            <div className="meander" />
            <h3>History</h3>
            {history.length === 0 ? <p className="muted">Nothing recorded for this workspace yet.</p> : (
              <ol className="timeline">
                {history.slice(0, 6).map((item) => (
                  <li className="time-item" key={item.id}><strong>{item.label}</strong> {item.title}<p className="muted">{when(item.when)}</p></li>
                ))}
              </ol>
            )}
          </article>
        ) : null}
      </div>
      {toast ? <div className="toast" role="status"><span>{toast.text}</span>{toast.until ? <button className="quiet" onClick={undo}>Undo</button> : null}</div> : null}
    </section>
  )
}

function snippet(detail: Record<string, unknown>): string {
  if (typeof detail.draftText === 'string') return detail.draftText
  if (typeof detail.text === 'string') return detail.text
  if (Array.isArray(detail.drafts)) {
    const first = detail.drafts[0] as { draftText?: string } | undefined
    if (first?.draftText) return first.draftText
  }
  if (Array.isArray(detail.items)) {
    const first = detail.items[0] as { draftText?: string } | undefined
    if (first?.draftText) return first.draftText
  }
  return ''
}
