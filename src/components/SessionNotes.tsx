import { useState } from 'react'
import { api } from '../lib/api'
import { Drawer } from './Drawer'

const TAGS = ['Mobility', 'Strength', 'Recovery', 'Assessment', 'Follow-up']

export function SessionNotes({
  sessionId,
  firstName,
  onClose,
  onSaved,
}: {
  sessionId: string
  firstName: string
  onClose: () => void
  onSaved: () => void
}) {
  const [note, setNote] = useState('')
  const [tag, setTag] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!note.trim()) {
      setError('Add what you worked on before submitting.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await api(`/api/ui/sessions/${sessionId}/notes`, { method: 'POST', body: JSON.stringify({ note, focusTag: tag || undefined }) })
      setNote('')
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? 'Could not send the notes. Try again.' : 'Could not send the notes. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function skip() {
    await api(`/api/ui/sessions/${sessionId}/notes/skip`, { method: 'POST' })
    onSaved()
  }

  return (
    <Drawer title="Session notes" onClose={onClose}>
      <p className="muted">These notes go to Chiron. Talos keeps only that notes were submitted.</p>
      <label>What did you work on with {firstName} today?
        <textarea className="field" value={note} onChange={(event) => setNote(event.target.value)} required />
      </label>
      <label>Focus tag
        <select className="field" value={tag} onChange={(event) => setTag(event.target.value)}>
          <option value="">Optional</option>
          {TAGS.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      {error ? <p className="error">{error}</p> : null}
      <div className="action-row">
        <button type="button" className="solid" disabled={busy} onClick={submit}>{error ? 'Try again' : 'Submit notes'}</button>
        <button type="button" className="quiet" onClick={skip}>Skip for now</button>
      </div>
    </Drawer>
  )
}
