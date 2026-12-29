export function deviceId(): string {
  const key = 'talos-device'
  const current = localStorage.getItem(key)
  if (current && /^[A-Za-z0-9_-]{8,80}$/.test(current)) return current
  const next = crypto.randomUUID().replaceAll('-', '')
  localStorage.setItem(key, next)
  return next
}

export class ApiError extends Error {
  status: number
  data: Record<string, unknown>
  constructor(status: number, data: Record<string, unknown>) {
    super(typeof data.error === 'string' ? data.error : 'request')
    this.status = status
    this.data = data
  }
}

const SESSION_KEY = 'talos-session'

function apiBase(): string {
  return (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')
}

export function readSessionToken(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY)
  } catch {
    return null
  }
}

export function rememberSessionToken(token: string): void {
  try {
    localStorage.setItem(SESSION_KEY, token)
  } catch {
    // Private mode can refuse storage. The cookie still covers same-origin visits.
  }
}

export function forgetSessionToken(): void {
  try {
    localStorage.removeItem(SESSION_KEY)
  } catch {
    // Ignore storage failures on sign-out.
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('X-Talos-Request', '1')
  headers.set('X-Talos-Device', deviceId())
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const remote = apiBase()
  const token = readSessionToken()
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(`${remote}${path}`, { ...init, headers, credentials: remote ? 'include' : 'same-origin' })
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (typeof data.token === 'string' && data.token) rememberSessionToken(data.token)
  if (path === '/api/auth/logout' || path === '/api/auth/logout-all') forgetSessionToken()
  if (path.startsWith('/api/ui/devices/') && path.endsWith('/revoke') && data.current === true) forgetSessionToken()
  if (path === '/api/session' && data.authenticated === false) forgetSessionToken()
  if (!response.ok) throw new ApiError(response.status, data)
  return data as T
}

export function money(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(cents / 100)
}

export function when(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}
