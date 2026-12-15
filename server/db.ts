import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import * as schema from './schema'
import type { PgliteDatabase } from 'drizzle-orm/pglite'
import { loadMigrationSql, splitSql } from './sql'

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

export async function openNeon(connectionString: string): Promise<Database> {
  const ws = await import('ws')
  const { neonConfig, Pool } = await import('@neondatabase/serverless')
  const { drizzle } = await import('drizzle-orm/neon-serverless')
  neonConfig.webSocketConstructor = ws.default
  const pool = new Pool({ connectionString, max: 1 })
  const db = drizzle(pool, { schema }) as unknown as Db
  return wrap(db, pool as unknown as QueryClient)
}

export async function openDatabase(): Promise<Database> {
  if (process.env.DATABASE_URL) return openNeon(process.env.DATABASE_URL)
  if (process.env.NETLIFY || process.env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL is required')
  }
  return openFile(process.env.PGLITE_DATA_DIR || '.data/pglite')
}

let singleton: Promise<Database> | null = null

export function getDatabase(): Promise<Database> {
  if (!singleton) singleton = openDatabase()
  return singleton
}

export async function migrate(database: Database): Promise<void> {
  await database.exec('create table if not exists schema_migrations (version text primary key)')
  const applied = await database.query<{ version: string }>("select version from schema_migrations where version = '0001'")
  if (applied.length) return
  const statements = splitSql(loadMigrationSql())
  await database.exec('begin')
  try {
    for (const statement of statements) await database.exec(statement)
    await database.exec("insert into schema_migrations (version) values ('0001')")
    await database.exec('commit')
  } catch (error) {
    await database.exec('rollback')
    throw error
  }
}
