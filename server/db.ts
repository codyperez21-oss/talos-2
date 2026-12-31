import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import * as schema from './schema.ts'
import type { PgliteDatabase } from 'drizzle-orm/pglite'
import { revenueMigrationSql } from './migrationRevenue.ts'
import { loadClinicOrdersSql, loadMigrationSql, loadOutreachClinicsSql, loadParityGapsSql, loadPracticeDeskSql, loadRememberedDevicesSql, loadTalos1MigrationFieldsSql, loadTodayWatchesSql, splitSql } from './sql.ts'
import { readRuntimeEnv } from './runtime-env.ts'

export type Db = PgliteDatabase<typeof schema>

type QueryClient = {
  query: (sqlText: string) => Promise<{ rows: Record<string, unknown>[] }>
  exec?: (sqlText: string) => Promise<unknown>
  close?: () => Promise<unknown>
  end?: () => Promise<unknown>
}

export type Database = {
  db: Db
  exec: (sqlText: string) => Promise<void>
  query: <T = Record<string, unknown>>(sqlText: string) => Promise<T[]>
  close: () => Promise<void>
}

function wrap(db: Db, client: QueryClient): Database {
  return {
    db,
    exec: async (sqlText) => {
      if (client.exec) await client.exec(sqlText)
      else await client.query(sqlText)
    },
    query: async <T>(sqlText: string) => {
      const result = await client.query(sqlText)
      return result.rows as T[]
    },
    close: async () => {
      await client.close?.()
      await client.end?.()
    },
  }
}

export async function openMemory(): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite')
  const { drizzle } = await import('drizzle-orm/pglite')
  const client = new PGlite()
  return wrap(drizzle(client, { schema }), client as unknown as QueryClient)
}

export async function openFile(dataDir: string): Promise<Database> {
  mkdirSync(dirname(dataDir), { recursive: true })
  const { PGlite } = await import('@electric-sql/pglite')
  const { drizzle } = await import('drizzle-orm/pglite')
  const client = new PGlite(dataDir)
  return wrap(drizzle(client, { schema }), client as unknown as QueryClient)
}

export async function openIndexed(dataDir = 'idb://talos-demo'): Promise<Database & { sync: () => Promise<void> }> {
  const { PGlite } = await import('@electric-sql/pglite')
  const { drizzle } = await import('drizzle-orm/pglite')
  const client = new PGlite(dataDir)
  await client.waitReady
  const database = wrap(drizzle(client, { schema }), client as unknown as QueryClient)
  const syncing = client as { syncToFs?: () => Promise<void> }
  return Object.assign(database, { sync: () => syncing.syncToFs?.() ?? Promise.resolve() })
}

export async function openDatabase(): Promise<Database> {
  const databaseUrl = readRuntimeEnv('DATABASE_URL')
  if (databaseUrl) {
    const neon = readRuntimeEnv('DATABASE_DRIVER') === 'neon'
    const specifier = neon ? './neon.ts' : './postgres.ts'
    const mod = await import(/* @vite-ignore */ specifier) as {
      openNeon?: (url: string) => Promise<Database>
      openPostgres?: (url: string) => Database
    }
    if (neon) return mod.openNeon!(databaseUrl)
    return mod.openPostgres!(databaseUrl)
  }
  if (readRuntimeEnv('NETLIFY') || readRuntimeEnv('NODE_ENV') === 'production') {
    throw new Error('DATABASE_URL is required')
  }
  return openFile(readRuntimeEnv('PGLITE_DATA_DIR') || '.data/pglite')
}

let singleton: Promise<Database> | null = null

export function getDatabase(): Promise<Database> {
  if (!singleton) singleton = openDatabase()
  return singleton
}

const MIGRATIONS = [
  { version: '0001', load: () => loadMigrationSql() },
  { version: '0002', load: () => revenueMigrationSql },
  { version: '0003', load: () => loadClinicOrdersSql() },
  { version: '0004', load: () => loadPracticeDeskSql() },
  { version: '0005', load: () => loadOutreachClinicsSql() },
  { version: '0006', load: () => loadTodayWatchesSql() },
  { version: '0007', load: () => loadTalos1MigrationFieldsSql() },
  { version: '0008', load: () => loadRememberedDevicesSql() },
  { version: '0009', load: () => loadParityGapsSql() },
] as const

export async function migrate(database: Database): Promise<void> {
  await database.exec('create table if not exists schema_migrations (version text primary key)')
  for (const step of MIGRATIONS) {
    const applied = await database.query<{ version: string }>(`select version from schema_migrations where version = '${step.version}'`)
    if (applied.length) continue
    const statements = splitSql(step.load())
    await database.exec('begin')
    try {
      for (const statement of statements) await database.exec(statement)
      await database.exec(`insert into schema_migrations (version) values ('${step.version}')`)
      await database.exec('commit')
    } catch (error) {
      await database.exec('rollback')
      throw error
    }
  }
}
