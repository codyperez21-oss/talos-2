import { readFileSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { getDatabase, migrate } from '../server/db'
import { importWorkspace, type ImportPayload } from '../server/domain/import-data'
import { users } from '../server/schema'

function csvRows(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let cell = ''
  let row: string[] = []
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1 }
      else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === ',') { row.push(cell); cell = '' }
    else if (char === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (char !== '\r') cell += char
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  const [header, ...body] = rows.filter((line) => line.some((value) => value.trim()))
  if (!header) return []
  return body.map((line) => Object.fromEntries(header.map((key, index) => [key.trim(), line[index]?.trim() ?? ''])))
}

const fileFlag = process.argv.find((arg) => arg.startsWith('--file='))
const kind = process.argv.find((arg) => arg.startsWith('--kind='))?.slice(7)
const business = process.argv.find((arg) => arg.startsWith('--business='))?.slice(11)
const commit = process.argv.includes('--commit')
if (!fileFlag || !business) {
  console.error('Usage: npm run import -- --file=export.json --business=rvltn [--commit] [--kind=clients]')
  process.exit(1)
}
const raw = readFileSync(fileFlag.slice(7), 'utf8')
let payload: ImportPayload
if (fileFlag.endsWith('.csv') || kind) {
  const rows = csvRows(raw)
  const bucket = kind || 'clients'
  payload = { businessSlug: business, [bucket]: rows }
} else {
  payload = JSON.parse(raw) as ImportPayload
  payload.businessSlug = business
}
const database = await getDatabase()
await migrate(database)
const owner = (await database.db.select().from(users).limit(1))[0]
if (!owner) {
  console.error('No user yet. Sign-in data has to exist before an import.')
  process.exit(1)
}
const result = await importWorkspace(database.db, owner.tenantId, payload, !commit)
console.log(JSON.stringify(result, null, 2))
await database.close()
