import { readRuntimeEnv } from '../runtime-env.ts'

const PAGES_ORIGIN = 'https://codyperez21-oss.github.io'

export function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return null
  }
  if (url.origin !== origin) return null
  if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) return origin
  if (url.origin === PAGES_ORIGIN) return origin
  const extra = (readRuntimeEnv('CORS_ORIGINS') ?? '').split(',').map((item) => item.trim()).filter(Boolean)
  return extra.includes(origin) ? origin : null
}

const ALLOW_HEADERS = 'authorization, content-type, x-talos-request, x-talos-device, x-ingest-key, x-signature, x-timestamp, x-talos-tick'
const ALLOW_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS'

function corsHeaders(origin: string): Headers {
  const headers = new Headers()
  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Allow-Credentials', 'true')
  headers.set('Access-Control-Allow-Headers', ALLOW_HEADERS)
  headers.set('Access-Control-Allow-Methods', ALLOW_METHODS)
  headers.set('Access-Control-Max-Age', '86400')
  headers.set('Vary', 'Origin')
  return headers
}

export function preflight(request: Request): Response {
  const origin = allowedOrigin(request.headers.get('origin'))
  const headers = origin ? corsHeaders(origin) : new Headers()
  return new Response(null, { status: 204, headers })
}

export function withCors(request: Request, response: Response): Response {
  const origin = allowedOrigin(request.headers.get('origin'))
  if (!origin) return response
  const headers = new Headers(response.headers)
  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Allow-Credentials', 'true')
  const vary = headers.get('Vary')
  headers.set('Vary', vary ? `${vary}, Origin` : 'Origin')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
