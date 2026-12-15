const MARKER = '/functions/v1/api'

export function apiPath(pathname: string): string {
  const index = pathname.indexOf(MARKER)
  const rest = index >= 0 ? pathname.slice(index + MARKER.length) : pathname
  if (!rest || rest === '/') return '/api/health'
  if (rest.startsWith('/api/') || rest === '/api') return rest
  return `/api${rest.startsWith('/') ? rest : `/${rest}`}`
}
