import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { createApp } from '../server/http/app'
import { getDatabase, migrate } from '../server/db'
import { seed } from './seed'

function loadEnv(): void {
  if (!existsSync('.env')) return
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const split = trimmed.indexOf('=')
    if (split < 1) continue
    const key = trimmed.slice(0, split)
    if (process.env[key] == null) process.env[key] = trimmed.slice(split + 1)
  }
}

loadEnv()
const database = await getDatabase()
await migrate(database)
if (process.env.SEED_ON_BOOT === '1') {
  const result = await seed(database.db)
  console.log(result.created ? 'Demo data loaded.' : 'Demo data already present.')
}
const app = createApp(() => Promise.resolve(database.db))
serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 8787), hostname: '127.0.0.1' }, (info) => {
  console.log(`API http://127.0.0.1:${info.port}`)
})
const vite = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', '5173'], { stdio: 'inherit', shell: true })
function stop() {
  vite.kill()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
