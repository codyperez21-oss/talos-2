import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { api } from './lib/api'
import { Shell } from './components/Shell'
import { Today } from './pages/Today'
import { Approvals } from './pages/Approvals'
import { Clients } from './pages/Clients'
import { ClientPage } from './pages/Client'
import { CalendarPage } from './pages/Calendar'
import { Outreach } from './pages/Outreach'
import { Clinics } from './pages/Clinics'
import { ClinicPage } from './pages/Clinic'
import { Weekly } from './pages/Weekly'
import { Numbers } from './pages/Numbers'
import { Trading } from './pages/Trading'
import { Nido } from './pages/Nido'
import { Watches } from './pages/Watches'
import { Bots } from './pages/Bots'
import { Chat } from './pages/Chat'
import { Settings } from './pages/Settings'
import { Login } from './pages/Login'
import { Atmosphere } from './components/Atmosphere'

type Session = {
  authenticated: boolean
  locked?: boolean
  hasPin?: boolean
  user?: { displayName: string; email: string }
  productName?: string
  tagline?: string
  demo?: boolean
}

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const refresh = () => api<Session>('/api/session').then(setSession).catch(() => setSession({ authenticated: false }))
  useEffect(() => { refresh() }, [])
  useEffect(() => {
    if (session?.productName) document.title = session.productName
  }, [session])
  if (!session) {
    return import.meta.env.VITE_DEMO === '1'
      ? <><Atmosphere /><Login locked={false} hasPin={false} onIn={refresh} pending /></>
      : <><Atmosphere /><div className="opening login"><p className="kicker">Syncing</p><h2 className="display">Talos</h2></div></>
  }
  if (!session.authenticated || session.locked) {
    return <><Atmosphere /><Login locked={Boolean(session.locked)} hasPin={Boolean(session.hasPin)} onIn={refresh} /></>
  }
  return (
    <>
    <Atmosphere />
    <Shell productName={session.productName ?? 'Talos'} tagline={session.tagline ?? ''} demo={session.demo} onLock={() => api('/api/auth/lock', { method: 'POST' }).then(refresh)}>
      <Routes>
        <Route path="/" element={<Today name={session.user?.displayName ?? ''} />} />
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path="/approvals" element={<Approvals />} />
        <Route path="/clients" element={<Clients />} />
        <Route path="/clients/:id" element={<ClientPage />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/outreach" element={<Outreach />} />
        <Route path="/clinics" element={<Clinics />} />
        <Route path="/clinics/:id" element={<ClinicPage />} />
        <Route path="/weekly" element={<Weekly />} />
        <Route path="/numbers" element={<Numbers />} />
        <Route path="/trading" element={<Trading />} />
        <Route path="/nido" element={<Nido />} />
        <Route path="/watches" element={<Watches />} />
        <Route path="/bots" element={<Bots />} />
        <Route path="/chat" element={<Chat />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Missing />} />
      </Routes>
    </Shell>
    </>
  )
}

function Missing() {
  const navigate = useNavigate()
  return <section className="page"><h2 className="display">Nothing on this path.</h2><button className="solid" onClick={() => navigate('/')}>Back to today</button></section>
}
