import { Hono } from 'hono'
import { createApp } from '../../../server/http/app'
import { apiPath } from '../../../server/http/edge-path'
import { preflight, withCors } from '../../../server/http/cors'
import { openPostgres } from '../../../server/postgres'

declare const Deno: {
  env: {
    get(name: string): string | undefined
    toObject(): Record<string, string>
  }
  serve(handler: (request: Request) => Response | Promise<Response>): void
}

type EnvBag = { env: Record<string, string | undefined> }

const holder = globalThis as unknown as { process?: EnvBag }
holder.process ??= { env: {} }
const env = holder.process.env

if (typeof Deno !== 'undefined') {
  for (const [key, value] of Object.entries(Deno.env.toObject())) {
    if (env[key] == null) env[key] = value
  }
}

env.NODE_ENV = 'production'
env.CROSS_SITE_COOKIES = '1'

const supabaseUrl = (typeof Deno !== 'undefined' ? Deno.env.get('SUPABASE_URL') : undefined) ?? env.SUPABASE_URL
if (supabaseUrl && !env.API_PUBLIC_URL) {
  env.API_PUBLIC_URL = `${supabaseUrl.replace(/\/$/, '')}/functions/v1/api`
}

const databaseUrl = (typeof Deno !== 'undefined' ? Deno.env.get('DATABASE_URL') : undefined) ?? env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is required')

const database = openPostgres(databaseUrl)
const api = createApp(async () => database.db)

const edge = new Hono().basePath('/api')
edge.all('*', async (c) => withCors(c.req.raw, await api.fetch(c.req.raw)))

if (typeof Deno !== 'undefined') {
  Deno.serve(async (request) => {
    if (request.method === 'OPTIONS') return preflight(request)
    const url = new URL(request.url)
    url.pathname = apiPath(url.pathname)
    return edge.fetch(new Request(url, request))
  })
}
