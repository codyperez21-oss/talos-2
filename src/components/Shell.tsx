import { useEffect, useMemo, useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'

const LINKS = [
  ['/', 'Today'],
  ['/approvals', 'Approvals'],
  ['/clients', 'Clients'],
  ['/calendar', 'Calendar'],
  ['/outreach', 'Outreach'],
  ['/clinics', 'Clinics'],
  ['/weekly', 'Review'],
  ['/numbers', 'Numbers'],
  ['/trading', 'Trading'],
  ['/nido', 'Nido'],
  ['/watches', 'Watches'],
  ['/bots', 'Bots'],
  ['/chat', 'Chat'],
  ['/settings', 'Settings'],
] as const

export function Shell({ productName, tagline, onLock, children }: { productName: string; tagline: string; onLock: () => void; children: React.ReactNode }) {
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
          <svg className="laurel" viewBox="0 0 28 42" aria-hidden="true">
            <path d="M14 40 C14 28 6 24 4 14 C10 16 14 10 14 2 C14 10 18 16 24 14 C22 24 14 28 14 40Z" fill="none" stroke="#e7c78f" />
          </svg>
          <div>
            <h1>{productName}</h1>
            <p>{tagline}</p>
          </div>
        </div>
        <nav aria-label="Primary">
          {LINKS.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => isActive ? 'active' : ''}>
              <span>{label}</span>
              {label === 'Approvals' && badge > 0 ? <span className="badge">{badge}</span> : null}
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <button className="quiet" onClick={() => setOpen(true)}>Command <span className="muted">Ctrl K</span></button>
          <button className="quiet" onClick={onLock}>Lock</button>
        </div>
      </aside>
      <main className="main" id="content">{children}</main>
      <nav className="nav-bottom" aria-label="Mobile">
        <NavLink to="/" end>Today</NavLink>
        <NavLink to="/approvals">Approvals {badge > 0 ? <span className="badge">{badge}</span> : null}</NavLink>
        <NavLink to="/clients">Clients</NavLink>
        <NavLink to="/chat">Chat</NavLink>
        <button onClick={() => setMore(true)}>More</button>
      </nav>
      {more ? (
        <div className="more-sheet sheet" onClick={() => setMore(false)}>
          <div className="panel" onClick={(event) => event.stopPropagation()}>
            {LINKS.map(([to, label]) => <NavLink key={to} to={to} onClick={() => setMore(false)}>{label}</NavLink>)}
            <button className="quiet" onClick={onLock}>Lock</button>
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
