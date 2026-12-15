import { FormEvent, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { playTone } from '../lib/sound'

export function Login({ locked, hasPin, onIn, pending = false }: { locked: boolean; hasPin: boolean; onIn: () => void; pending?: boolean }) {
  const [brand, setBrand] = useState({ productName: 'Talos', tagline: '', devLogin: false, demo: false })
  const [email, setEmail] = useState('')
  const [pin, setPin] = useState('')
  const [note, setNote] = useState('')
  const [link, setLink] = useState('')
  useEffect(() => {
    api<{ productName: string; tagline: string; devLogin: boolean; demo?: boolean }>('/api/public/brand').then((next) => {
      setBrand({ productName: next.productName, tagline: next.tagline, devLogin: next.devLogin, demo: Boolean(next.demo) })
    }).catch(() => undefined)
    const token = location.hash.replace('#', '')
    if (token.length > 20) {
      api('/api/auth/magic/consume', { method: 'POST', body: JSON.stringify({ token }) }).then(() => {
        history.replaceState(null, '', location.pathname)
        onIn()
      }).catch(() => setNote('That link has expired.'))
    }
    const onBoot = () => setNote('The demo database did not start. Reload to try again.')
    window.addEventListener('talos-boot-error', onBoot)
    return () => window.removeEventListener('talos-boot-error', onBoot)
  }, [onIn])
  async function send(event: FormEvent) {
    event.preventDefault()
    const result = await api<{ devLink?: string }>('/api/auth/magic', { method: 'POST', body: JSON.stringify({ email }) })
    setNote('If that mailbox is known here, a link is on its way.')
    if (result.devLink) setLink(result.devLink)
  }
  async function unlock(event: FormEvent) {
    event.preventDefault()
    try {
      await api('/api/auth/pin/unlock', { method: 'POST', body: JSON.stringify({ pin }) })
      onIn()
    } catch {
      setNote('That PIN was not accepted.')
    }
  }
  const showDev = brand.devLogin || (pending && import.meta.env.VITE_DEMO === '1')
  return (
    <main className="login">
      <div className="login-stage">
        <section className="login-hero">
          <div className="login-reactor" aria-hidden="true"><span /><span /><span /></div>
          <p className="kicker">{pending && !brand.tagline ? 'Syncing' : (brand.tagline || 'Private command center')}</p>
          {brand.demo || pending ? <p className="chip demo">Demo</p> : null}
          <h2 className="wordmark">{brand.productName}</h2>
        </section>
        <section className="card login-panel">
          {locked && hasPin ? (
            <form onSubmit={unlock} className="grid">
              <label>Device PIN<input className="field" inputMode="numeric" autoComplete="one-time-code" value={pin} onChange={(event) => setPin(event.target.value)} /></label>
              <button className="solid" type="submit">Unlock</button>
            </form>
          ) : (
            <form onSubmit={send} className="grid">
              <label>Email<input className="field" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
              <button className="solid" type="submit">Email a sign-in link</button>
            </form>
          )}
          {showDev ? <button className="quiet" type="button" onClick={() => api('/api/auth/dev', { method: 'POST', body: JSON.stringify({ email: 'cody@example.com' }) }).then(() => { playTone('open'); onIn() }).catch(() => setNote('The demo database did not start. Reload to try again.'))}>Open the demo</button> : null}
          {note ? <p>{note}</p> : null}
          {link ? <p><a href={link}>Development sign-in link</a></p> : null}
          <div className="meander" />
        </section>
      </div>
    </main>
  )
}
