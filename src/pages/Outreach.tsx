import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { Drawer } from '../components/Drawer'
import { StatusFlag } from '../components/StatusFlag'
import { HoldConfirm } from '../components/HoldConfirm'

const STAGES = ['cold', 'contacted', 'replied', 'warm', 'reopened', 'hot_opportunity', 'call_ready', 'won', 'lost', 'bounced', 'do_not_contact']
const FILTERS = [
  ['needs', 'Needs you'],
  ['all', 'All'],
  ['contacted', 'Contacted'],
  ['bounced', 'Bounced'],
  ['lost', 'Lost'],
  ['won', 'Won'],
  ['dnc', 'DNC'],
] as const

type Filter = typeof FILTERS[number][0]
type Lead = {
  id: string
  practiceName: string
  city: string | null
  region: string | null
  status: string
  publicEmail: string | null
  phone: string | null
  needsDecision: boolean
}
type Draft = { id: string; leadId: string; subject: string | null; status: string; hash: string; firstLine: string | null; text: string; failureReason: string | null }
type Batch = { id: string; label: string; status: string; drafts: Draft[] }
type RecentBatch = {
  id: string
  label: string
  status: string
  decidedAt: string | null
  approved: number
  sent: number
  failed: number
  sentBack: number
  removed: number
  problems: { leadId: string; practiceName: string; reason: string }[]
}
type Payload = {
  business?: { id: string; name: string }
  leads: Lead[]
  batches: Batch[]
  recentBatches?: RecentBatch[]
  blocked: { id: string; email: string; reason: string | null }[]
}
type Detail = {
  lead: {
    id: string
    practiceName: string
    contactName: string | null
    email: string | null
    phone: string | null
    region: string | null
    status: string
    sourceUrl: string | null
    notes: string | null
    blocked: boolean
    blockedId: string | null
    needsDecision: boolean
  }
  draft: { id: string; subject: string | null; text: string; hash: string; status: string } | null
  events: { id: string; eventType: string; summary: string | null; note: string | null; replyText: string | null; source: string | null; createdAt: string }[]
}

function matches(lead: Lead, filter: Filter): boolean {
  if (filter === 'all') return true
  if (filter === 'needs') return lead.needsDecision
  if (filter === 'contacted') return lead.status === 'contacted' || lead.status === 'replied'
  if (filter === 'bounced') return lead.status === 'bounced'
  if (filter === 'lost') return lead.status === 'lost'
  if (filter === 'won') return lead.status === 'won'
  return lead.status === 'do_not_contact' || lead.status === 'unsubscribed'
}

function label(status: string): string {
  return status.replaceAll('_', ' ')
}

const EVENT_LABEL: Record<string, string> = {
  lead_created: 'Added',
  lead_updated: 'Updated',
  lead_reopened: 'Reopened with a new email',
  status_change: 'Stage change',
  email_sent: 'Email sent',
  reply_received: 'Reply received',
  note: 'Note',
  draft_ready: 'Draft ready',
  decision: 'Your decision',
  removed_from_batch: 'Removed from the batch',
  redraft: 'Sent back for redraft',
}

export function Outreach() {
  const [data, setData] = useState<Payload | null>(null)
  const [filter, setFilter] = useState<Filter>('needs')
  const [view, setView] = useState<'kanban' | 'regions'>('kanban')
  const [openId, setOpenId] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [note, setNote] = useState('')
  const [email, setEmail] = useState('')
  const [reopen, setReopen] = useState({ email: '', reason: '', sourceUrl: '' })
  const [redraftNote, setRedraftNote] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const load = () => api<Payload>('/api/ui/outreach').then(setData)
  useEffect(() => { load() }, [])
  useEffect(() => {
    if (!openId) { setDetail(null); return }
    api<Detail>(`/api/ui/leads/${openId}`).then(setDetail).catch(() => setDetail(null))
  }, [openId])

  const visible = useMemo(() => (data?.leads ?? []).filter((lead) => matches(lead, filter)), [data, filter])
  const regions = useMemo(() => {
    const groups = new Map<string, Lead[]>()
    for (const lead of visible) {
      const key = lead.region || 'No region'
      groups.set(key, [...(groups.get(key) ?? []), lead])
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [visible])

  async function refreshDetail() {
    if (!openId) return
    setDetail(await api<Detail>(`/api/ui/leads/${openId}`))
    await load()
  }

  async function act(action: string, extra: Record<string, string> = {}) {
    if (!openId) return
    setError(null)
    try {
      await api(`/api/ui/leads/${openId}/action`, { method: 'POST', body: JSON.stringify({ action, note: note || undefined, ...extra }) })
      setNote('')
      await refreshDetail()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save')
    }
  }

  if (!data) return <section className="page"><p className="kicker">Outreach</p></section>
  return (
    <section className="page">
      <p className="kicker">{data.business?.name ?? 'Outreach'}</p>
      <h2 className="display">Clinics in motion</h2>
      <div className="action-row">
        {FILTERS.map(([key, name]) => (
          <button key={key} type="button" className={filter === key ? 'chip active' : 'chip'} onClick={() => setFilter(key)}>
            {name} {data.leads.filter((lead) => matches(lead, key)).length}
          </button>
        ))}
      </div>
      <div className="action-row">
        <button type="button" className={view === 'kanban' ? 'chip active' : 'chip'} onClick={() => setView('kanban')}>Kanban</button>
        <button type="button" className={view === 'regions' ? 'chip active' : 'chip'} onClick={() => setView('regions')}>Regions</button>
      </div>
      {view === 'kanban' ? (
        <div className="kanban outreach-kanban">
          {STAGES.map((stage) => {
            const rows = visible.filter((lead) => lead.status === stage)
            if (!rows.length && filter !== 'all') return null
            return (
              <div key={stage} className="card">
                <p className="kicker">{label(stage)}</p>
                {rows.map((lead) => <LeadButton key={lead.id} lead={lead} onOpen={setOpenId} />)}
                {rows.length ? null : <p className="muted">None</p>}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="list">
          {regions.map(([region, leads]) => (
            <details className="card region-block" key={region} open>
              <summary>{region} · {leads.length}</summary>
              {leads.map((lead) => <LeadButton key={lead.id} lead={lead} onOpen={setOpenId} />)}
            </details>
          ))}
          {regions.length ? null : <p className="muted">Nothing in this filter.</p>}
        </div>
      )}

      <h3>Batches</h3>
      {data.batches.map((batch) => (
        <article className="card" key={batch.id}>
          <div className="row">
            <strong>{batch.label}</strong>
            <span className="chip">{batch.status.replaceAll('_', ' ')}</span>
          </div>
          <p className="muted">One approval in the queue covers the drafts still on screen. <Link to="/approvals">Open the queue</Link></p>
          {batch.drafts.map((draft) => (
            <div className="draft-row" key={draft.id}>
              <button type="button" className="linkish" onClick={() => setOpenId(draft.leadId)}>{draft.subject || draft.firstLine || 'Draft'}</button>
              <span className="muted">{draft.status.replaceAll('_', ' ')}</span>
              {draft.status === 'pending' || draft.status === 'needs_reapproval' ? (
                <div className="action-row">
                  <input className="field" placeholder="What should change" value={redraftNote[draft.id] ?? ''} onChange={(event) => setRedraftNote({ ...redraftNote, [draft.id]: event.target.value })} />
                  <button type="button" className="quiet" onClick={() => api(`/api/ui/outreach/drafts/${draft.id}/redraft`, { method: 'POST', body: JSON.stringify({ note: redraftNote[draft.id] ?? '' }) }).then(load)}>Send back for redraft</button>
                  <button type="button" className="quiet" onClick={() => api(`/api/ui/outreach/drafts/${draft.id}/remove`, { method: 'POST' }).then(load)}>Remove from batch</button>
                </div>
              ) : null}
            </div>
          ))}
        </article>
      ))}

      <h3>Recent batches</h3>
      {(data.recentBatches ?? []).length ? (data.recentBatches ?? []).map((batch) => (
        <article className="card" key={batch.id}>
          <div className="row">
            <strong>{batch.label || 'Batch'}</strong>
            <span className="chip">{batch.status.replaceAll('_', ' ')}</span>
          </div>
          <p className="muted">{batch.decidedAt ? new Date(batch.decidedAt).toLocaleString() : 'Decided'}</p>
          <p>Approved {batch.approved} · sent {batch.sent} · failed {batch.failed} · sent back {batch.sentBack} · removed {batch.removed}</p>
          {batch.problems.map((problem) => (
            <p className="muted" key={`${batch.id}:${problem.leadId}`}>{problem.practiceName}: {problem.reason.replaceAll('_', ' ')}</p>
          ))}
        </article>
      )) : <p className="muted">No decided batches yet.</p>}

      <h3>Blocked addresses</h3>
      {data.blocked.map((row) => (
        <div className="row" key={row.id}>
          <p><StatusFlag kind="blocked">Blocked</StatusFlag> · {row.email} · {row.reason}</p>
          <button type="button" className="quiet" onClick={() => api(`/api/ui/blocked/${row.id}`, { method: 'DELETE' }).then(load)}>Unblock</button>
        </div>
      ))}
      <form className="row" onSubmit={(event) => { event.preventDefault(); api('/api/ui/blocked', { method: 'POST', body: JSON.stringify({ businessId: data.business?.id, email }) }).then(() => { setEmail(''); return load() }) }}>
        <input className="field" placeholder="address to block" value={email} onChange={(event) => setEmail(event.target.value)} />
        <button className="quiet" type="submit">Block</button>
      </form>

      {openId && detail ? (
        <Drawer title={detail.lead.practiceName} onClose={() => setOpenId(null)}>
          <p className="muted">{[label(detail.lead.status), detail.lead.region, detail.lead.needsDecision ? 'needs you' : null].filter(Boolean).join(' · ')}</p>
          <p>{[detail.lead.contactName, detail.lead.email, detail.lead.phone].filter(Boolean).join(' · ') || 'No contact on file'}</p>
          {detail.lead.sourceUrl ? <p><a href={detail.lead.sourceUrl} target="_blank" rel="noreferrer">Source</a></p> : null}
          {detail.lead.notes ? <p>{detail.lead.notes}</p> : null}
          {detail.lead.blocked ? <p className="pill hold"><StatusFlag kind="blocked">This address is blocked</StatusFlag></p> : null}
          {detail.lead.blockedId ? <button type="button" className="quiet" onClick={() => api(`/api/ui/blocked/${detail.lead.blockedId}`, { method: 'DELETE' }).then(refreshDetail)}>Unblock address</button> : null}
          {detail.draft ? (
            <article className="card">
              <p className="kicker">Draft waiting</p>
              <strong>{detail.draft.subject}</strong>
              <p>{detail.draft.text}</p>
            </article>
          ) : null}
          <label className="field-label">Note
            <input className="field" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Optional note" />
          </label>
          {error ? <p className="pill hold"><StatusFlag kind="failed">Failed: {error}</StatusFlag></p> : null}
          <div className="action-row">
            {detail.draft ? <button type="button" className="solid" onClick={() => act('approve', { draftId: detail.draft!.id, seen: detail.draft!.hash })}>Approve</button> : null}
            <button type="button" className="quiet" onClick={() => act('hold')}>Hold</button>
            <button type="button" className="quiet" onClick={() => act('hold', { note: note.startsWith('REDRAFT:') ? note : `REDRAFT: ${note || 'Please rewrite this.'}` })}>Hold for redraft</button>
            <button type="button" className="quiet" onClick={() => act('skip')}>Skip</button>
            <button type="button" className="quiet" onClick={() => act('call_ready')}>Call ready</button>
            <HoldConfirm label="Mark won" onConfirm={() => act('won')} />
            <HoldConfirm label="Mark lost" onConfirm={() => act('lost')} />
            <HoldConfirm label="Mark DNC" onConfirm={() => act('dnc')} />
            <button type="button" className="quiet" onClick={() => act('note')}>Add note</button>
          </div>
          {detail.lead.status === 'bounced' ? (
            <form className="stack" onSubmit={(event) => {
              event.preventDefault()
              api(`/api/ui/leads/${detail.lead.id}/reopen`, { method: 'POST', body: JSON.stringify(reopen) }).then(() => { setReopen({ email: '', reason: '', sourceUrl: '' }); return refreshDetail() })
            }}>
              <p className="kicker">Reopen with a new email</p>
              <input className="field" placeholder="New email" value={reopen.email} onChange={(event) => setReopen({ ...reopen, email: event.target.value })} />
              <input className="field" placeholder="Reason" value={reopen.reason} onChange={(event) => setReopen({ ...reopen, reason: event.target.value })} />
              <input className="field" placeholder="https:// page where the email is published" value={reopen.sourceUrl} onChange={(event) => setReopen({ ...reopen, sourceUrl: event.target.value })} />
              <button className="solid" type="submit">Reopen lead</button>
            </form>
          ) : null}
          <h3>Timeline</h3>
          {detail.events.length ? detail.events.map((event) => (
            <article key={event.id}>
              <p className="kicker">{EVENT_LABEL[event.eventType] ?? label(event.eventType)} · {new Date(event.createdAt).toLocaleString()}</p>
              {event.summary ? <p>{label(event.summary)}</p> : null}
              {event.note ? <p className="muted">{event.note}</p> : null}
              {event.replyText ? <p>{event.replyText}</p> : null}
            </article>
          )) : <p className="muted">No activity yet.</p>}
        </Drawer>
      ) : null}
    </section>
  )
}

function LeadButton({ lead, onOpen }: { lead: Lead; onOpen: (id: string) => void }) {
  return (
    <button type="button" className="lead-hit" onClick={() => onOpen(lead.id)}>
      <strong>{lead.practiceName}</strong>
      <span className="muted">{[lead.city, lead.needsDecision ? 'needs you' : null].filter(Boolean).join(' · ')}</span>
    </button>
  )
}
