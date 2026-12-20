const MARKER = '/functions/v1/api'

export function apiPath(pathname: string): string {
  const index = pathname.indexOf(MARKER)
  let rest = index >= 0 ? pathname.slice(index + MARKER.length) : pathname
  // The edge runtime strips `/functions/v1` before the worker sees the URL,
  // so `/functions/v1/api/api/health` arrives as `/api/api/health`.
  if (rest === '/api/api' || rest.startsWith('/api/api/')) rest = rest.slice('/api'.length)
  if (!rest || rest === '/') return '/api/health'
  if (rest.startsWith('/api/') || rest === '/api') return rest
  return `/api${rest.startsWith('/') ? rest : `/${rest}`}`
}
