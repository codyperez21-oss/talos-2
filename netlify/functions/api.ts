import { createApp } from '../../server/http/app'
import { getDatabase, migrate } from '../../server/db'

const app = createApp(async () => (await getDatabase()).db)
let ready: Promise<void> | null = null

export default async (request: Request): Promise<Response> => {
  if (!ready) ready = getDatabase().then((database) => migrate(database))
  await ready
  const url = new URL(request.url)
  if (!url.pathname.startsWith('/api')) url.pathname = `/api/${url.pathname.replace(/^\//, '')}`
  return app.fetch(new Request(url, request))
}
