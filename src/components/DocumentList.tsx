import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { when } from '../lib/api'

type Doc = { id: string; fileName: string; mime: string; byteSize: number | null; createdAt: string; category: string | null }
type FileBody = { fileName: string; mime: string; url: string | null; contentBase64: string | null }

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('read_failed'))
    reader.readAsDataURL(file)
  })
}

export function DocumentList({ bucket, ownerId, category, title }: { bucket: string; ownerId?: string; category?: string; title: string }) {
  const [rows, setRows] = useState<Doc[] | null>(null)
  const [error, setError] = useState('')
  const query = new URLSearchParams({ bucket })
  if (ownerId) query.set('ownerId', ownerId)
  if (category) query.set('category', category)
  const load = () => api<{ documents: Doc[] }>(`/api/ui/documents?${query}`).then((result) => setRows(result.documents))
  useEffect(() => { load() }, [bucket, ownerId, category])
  async function upload(file: File | undefined) {
    if (!file) return
    setError('')
    try {
      const contentBase64 = await fileToBase64(file)
      await api('/api/ui/documents', {
        method: 'POST',
        body: JSON.stringify({ bucket, ownerId: ownerId ?? null, category: category ?? null, fileName: file.name, mime: file.type, contentBase64 }),
      })
      await load()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Upload failed')
    }
  }
  async function open(id: string) {
    const file = await api<FileBody>(`/api/ui/documents/${id}/file`)
    if (file.url) {
      window.open(file.url, '_blank', 'noopener')
      return
    }
    if (!file.contentBase64) return
    const binary = atob(file.contentBase64)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    const url = URL.createObjectURL(new Blob([bytes], { type: file.mime || 'application/octet-stream' }))
    window.open(url, '_blank', 'noopener')
  }
  return (
    <section className="doc-block">
      <div className="roster-head">
        <h3>{title}</h3>
        <label className="quiet file-label">
          Upload
          <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.doc,.docx" onChange={(event) => { upload(event.target.files?.[0]); event.target.value = '' }} />
        </label>
      </div>
      {error ? <p className="muted">{error}</p> : null}
      {rows == null ? <p className="muted">Loading documents</p> : rows.length === 0 ? <p className="muted">Nothing filed yet.</p> : rows.map((row) => (
        <p className="doc-row" key={row.id}>
          <button type="button" className="linkish" onClick={() => open(row.id)}>{row.fileName}</button>
          <span className="muted">{when(row.createdAt)}</span>
          <button type="button" className="quiet" onClick={() => { if (window.confirm('Delete this document?')) api(`/api/ui/documents/${row.id}`, { method: 'DELETE' }).then(load) }}>Delete</button>
        </p>
      ))}
    </section>
  )
}
