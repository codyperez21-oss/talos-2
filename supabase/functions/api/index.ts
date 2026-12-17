import { Hono } from 'hono'
import { createApp } from '../../../server/http/app.ts'
import { apiPath } from '../../../server/http/edge-path.ts'
import { preflight, withCors } from '../../../server/http/cors.ts'
import { openPostgres } from '../../../server/postgres.ts'
import { readRuntimeEnv, setRuntimeOverride } from '../../../server/runtime-env.ts'

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void
}

let database: ReturnType<typeof openPostgres> | undefined

function databaseHandle() {
  const url = readRuntimeEnv('DATABASE_URL')
  if (!url) throw new Error('DATABASE_URL is required')
  database ??= openPostgres(url)
  return database.db
}

// Supabase Edge Runtime exposes process.env as a proxy whose setter calls
// Deno.env.set, which the deployed runtime rejects with
// "NotSupported: The operation is not supported". Forced settings stay in
// the in-memory override map. Reads go through readRuntimeEnv.
export function configureEdgeRuntime(): void {
  setRuntimeOverride('NODE_ENV', 'production')
  setRuntimeOverride('CROSS_SITE_COOKIES', '1')
  const supabaseUrl = readRuntimeEnv('SUPABASE_URL')
  if (supabaseUrl && !readRuntimeEnv('API_PUBLIC_URL')) {
    setRuntimeOverride('API_PUBLIC_URL', `${supabaseUrl.replace(/\/$/, '')}/functions/v1/api`)
  }
}

const api = createApp(async () => databaseHandle())
const edge = new Hono().basePath('/api')
edge.all('*', async (c) => withCors(c.req.raw, await api.fetch(c.req.raw)))

export async function handleRequest(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return preflight(request)
  const url = new URL(request.url)
  url.pathname = apiPath(url.pathname)
  return edge.fetch(new Request(url, request))
}

if (typeof Deno !== 'undefined') {
  configureEdgeRuntime()
  Deno.serve(handleRequest)
}
