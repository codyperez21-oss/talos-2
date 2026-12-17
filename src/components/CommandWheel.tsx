import { useHref, useLocation, useNavigate } from 'react-router-dom'
import { playTone } from '../lib/sound'

const MODULES = [
  { id: 'today', label: 'Today', to: '/' },
  { id: 'approvals', label: 'Approvals', to: '/approvals' },
  { id: 'texting', label: 'Texting', to: '/approvals#texts' },
  { id: 'clients', label: 'Clients', to: '/clients' },
  { id: 'outreach', label: 'Outreach', to: '/outreach' },
  { id: 'bots', label: 'Bots', to: '/bots' },
  { id: 'chat', label: 'Chat', to: '/chat' },
] as const

export function CommandWheel({ badge, texts }: { badge: number; texts: number }) {
  return (
    <svg className="wheel-svg" viewBox="0 0 200 200" role="navigation" aria-label="Command wheel">
      <circle className="wheel-orbit gold" cx="100" cy="100" r="97" />
      <circle className="wheel-orbit" cx="100" cy="100" r="56" />
      <circle className="wheel-ticks" cx="100" cy="100" r="93" />
      {MODULES.map((mod, index) => <Wedge key={mod.id} mod={mod} index={index} count={MODULES.length} badge={badge} texts={texts} />)}
    </svg>
  )
}

function Wedge({ mod, index, count, badge, texts }: { mod: (typeof MODULES)[number]; index: number; count: number; badge: number; texts: number }) {
  const href = useHref(mod.to)
  const navigate = useNavigate()
  const { pathname, hash } = useLocation()
  const gap = 0.05
  const start = -Math.PI / 2 + (index * Math.PI * 2) / count + gap
  const end = -Math.PI / 2 + ((index + 1) * Math.PI * 2) / count - gap
  const mid = (start + end) / 2
  const current = mod.id === 'texting'
    ? pathname === '/approvals' && hash === '#texts'
    : mod.id === 'approvals'
      ? pathname === '/approvals' && hash !== '#texts'
      : mod.to === '/'
        ? pathname === '/'
        : pathname === mod.to || pathname.startsWith(`${mod.to}/`)
  const mark = mod.id === 'approvals' && badge > 0 ? (badge > 9 ? '9+' : String(badge)) : mod.id === 'texting' && texts > 0 ? String(texts) : ''
  const alert = mod.id === 'approvals' && badge > 0
  const iconAt = point(100, 100, 70, mid)
  const labelAt = point(100, 100, 84, mid)
  return (
    <a
      href={href}
      className={current ? 'wedge on' : alert ? 'wedge alert' : 'wedge'}
      onClick={(event) => { event.preventDefault(); playTone('tick'); navigate(mod.to) }}
    >
      <path d={wedge(100, 100, 58, 96, start, end)} />
      <Icon id={mod.id} x={iconAt.x} y={iconAt.y} />
      <text x={labelAt.x} y={labelAt.y}>{mod.label}{mark ? <tspan className="wedge-mark" dx="1.4">{mark}</tspan> : null}</text>
    </a>
  )
}

function point(cx: number, cy: number, radius: number, angle: number) {
  return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) }
}

function wedge(cx: number, cy: number, inner: number, outer: number, start: number, end: number) {
  const large = end - start > Math.PI ? 1 : 0
  const a = point(cx, cy, outer, start)
  const b = point(cx, cy, outer, end)
  const c = point(cx, cy, inner, end)
  const d = point(cx, cy, inner, start)
  return `M ${a.x} ${a.y} A ${outer} ${outer} 0 ${large} 1 ${b.x} ${b.y} L ${c.x} ${c.y} A ${inner} ${inner} 0 ${large} 0 ${d.x} ${d.y} Z`
}

function Icon({ id, x, y }: { id: string; x: number; y: number }) {
  const pen = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  return (
    <svg x={x - 5} y={y - 5} width="10" height="10" viewBox="0 0 16 16" aria-hidden="true">
      {id === 'today' ? <><circle {...pen} cx="8" cy="8" r="2.4" /><path {...pen} d="M8 2.2v1.6M8 12.2v1.6M2.2 8h1.6M12.2 8h1.6" /></> : null}
      {id === 'approvals' ? <path {...pen} d="M4 2.5h8v11H4zM6 6h4M6 8.5h4M6 11h2" /> : null}
      {id === 'texting' ? <path {...pen} d="M3 3.5h10v7H6.2L3 13z" /> : null}
      {id === 'clients' ? <><circle {...pen} cx="6" cy="6" r="2" /><path {...pen} d="M3 13c.6-2 1.8-3 3-3s2.4 1 3 3" /><circle {...pen} cx="11.2" cy="6.2" r="1.5" /></> : null}
      {id === 'outreach' ? <path {...pen} d="M3 8h10M10 5l3 3-3 3" /> : null}
      {id === 'bots' ? <><circle {...pen} cx="8" cy="7" r="2.3" /><path {...pen} d="M8 2.4v1.4M5.2 13.2c.4-1.8 1.4-2.7 2.8-2.7s2.4.9 2.8 2.7" /></> : null}
      {id === 'chat' ? <path {...pen} d="M3 3.5h10v6.5H6.5L3 12.5z" /> : null}
    </svg>
  )
}
