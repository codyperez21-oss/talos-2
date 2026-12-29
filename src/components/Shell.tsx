import { useEffect, useMemo, useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { resetDemo } from '../lib/demo'
import { playTone } from '../lib/sound'
import { BrandMark } from './BrandMark'
import { EtClock } from './EtClock'

const LINKS = [
  ['/', 'Today'],
  ['/approvals', 'Approvals'],
  ['/clients', 'Clients'],
  ['/calendar', 'Calendar'],
  ['/outreach', 'Outreach'],
  ['/clinics', 'Clinics'],
  ['/weekly', 'Review'],
  ['/numbers', 'Numbers'],
  ['/nido', 'Nido'],
  ['/watches', 'Watches'],
  ['/bots', 'Bots'],
  ['/chat', 'Chat'],
  ['/settings', 'Settings'],
] as const

export function Shell({ productName, tagline, onSignOut, children, demo }: { productName: string; tagline: string; onSignOut: () => void; children: React.ReactNode; demo?: boolean }) {
  const [badge, setBadge] = useState(0)
  const [open, setOpen] = useState(false)
  const [more, setMore] = useState(false)
  const [query, setQuery] = useState('')
  const navigate = useNavigate()
  useEffect(() => {
    const pull = () => api<{ badge: number }>('/api/ui/badge').then((data) => setBadge(data.badge)).catch(() => undefined)
    pull()
    const timer = window.setInterval(pull, 15000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen(true)
      }
      if (event.key === 'Escape') { setOpen(false); setMore(false) }
      if (event.key === '?' && !['INPUT', 'TEXTAREA'].includes((event.target as HTMLElement).tagName)) setOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const matches = useMemo(() => LINKS.filter(([, label]) => label.toLowerCase().includes(query.toLowerCase())), [query])
  return (
    <div className="shell">
      <a className="skip" href="#content">Skip to content</a>
      <aside className="side">
        <div className="brand">
          <BrandMark />
          <div>
            <h1>{productName}</h1>
            <p>{tagline}</p>
          </div>
        </div>
        <nav aria-label="Primary">
          {LINKS.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => isActive ? 'active' : ''} onClick={() => playTone('tick')}>
              <span>{label}</span>
              {label === 'Approvals' && badge > 0 ? <span className="badge">{badge}</span> : null}
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <EtClock />
          <button className="quiet" onClick={() => setOpen(true)}>Command <span className="muted">Ctrl K</span></button>
          <button className="quiet" onClick={onSignOut}>Sign out this device</button>
        </div>
      </aside>
      <header className="brand brand-mobile">
        <BrandMark />
        <div>
          <h1>{productName}</h1>
          <p>{tagline}</p>
        </div>
      </header>
      <main className="main" id="content">
        {demo ? (
          <div className="demo-ribbon">
            <span className="chip demo">Demo</span>
            <p>This demo stays in the browser. Nothing here sends a text, an email, or a payment.</p>
            <button className="quiet" type="button" onClick={() => resetDemo()}>Reset demo</button>
          </div>
        ) : null}
        {children}
      </main>
      <nav className="nav-bottom" aria-label="Mobile">
        <NavLink to="/" end><TabIcon kind="today" /><span>Today</span></NavLink>
        <NavLink to="/approvals"><span className="tab-icon"><TabIcon kind="approvals" />{badge > 0 ? <span className="badge">{badge}</span> : null}</span><span>Approvals</span></NavLink>
        <NavLink to="/clients"><TabIcon kind="clients" /><span>Clients</span></NavLink>
        <NavLink to="/chat"><TabIcon kind="chat" /><span>Chat</span></NavLink>
        <button onClick={() => setMore(true)}><TabIcon kind="more" /><span>More</span></button>
      </nav>
      {more ? (
        <div className="more-sheet sheet" onClick={() => setMore(false)}>
          <div className="panel" onClick={(event) => event.stopPropagation()}>
            {LINKS.map(([to, label]) => <NavLink key={to} to={to} onClick={() => setMore(false)}>{label}</NavLink>)}
            <button className="quiet" onClick={onSignOut}>Sign out this device</button>
          </div>
        </div>
      ) : null}
      {open ? (
        <div className="palette" onClick={() => setOpen(false)}>
          <form onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); if (matches[0]) { navigate(matches[0][0]); setOpen(false) } }}>
            <label className="sr" htmlFor="command">Jump to</label>
            <input id="command" autoFocus placeholder="Jump to…" value={query} onChange={(event) => setQuery(event.target.value)} />
            {matches.map(([to, label]) => <a key={to} href={to} onClick={(event) => { event.preventDefault(); navigate(to); setOpen(false) }}>{label}</a>)}
          </form>
        </div>
      ) : null}
    </div>
  )
}

function TabIcon({ kind }: { kind: 'today' | 'approvals' | 'clients' | 'chat' | 'more' }) {
  const pen = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  if (kind === 'today') {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><circle {...pen} cx="12" cy="12" r="3.2" /><path {...pen} d="M12 3v2M12 19v2M3 12h2M19 12h2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M18.8 5.2l-1.4 1.4M6.6 17.4l-1.4 1.4" /></svg>
  }
  if (kind === 'approvals') {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...pen} d="M7 4h10v16H7z" /><path {...pen} d="M9 9h6M9 13h6M9 16h3" /></svg>
  }
  if (kind === 'clients') {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><circle {...pen} cx="9" cy="9" r="3" /><path {...pen} d="M4 19c1-3 2.8-4.5 5-4.5S13 16 14 19" /><circle {...pen} cx="17" cy="9" r="2.2" /><path {...pen} d="M16 14.6c1.8.3 3.2 1.6 4 3.4" /></svg>
  }
  if (kind === 'chat') {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...pen} d="M5 6h14v9H8l-3 3z" /></svg>
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...pen} d="M5 7h14M5 12h14M5 17h14" /></svg>
}
