import type { Database, Db } from './db.ts'
import * as schema from './schema.ts'

type QueryClient = {
  query: (sqlText: string) => Promise<{ rows: Record<string, unknown>[] }>
  exec?: (sqlText: string) => Promise<unknown>
  close?: () => Promise<unknown>
  end?: () => Promise<unknown>
}

export async function openNeon(connectionString: string): Promise<Database> {
  const ws = await import('ws')
  const { neonConfig, Pool } = await import('@neondatabase/serverless')
  const { drizzle } = await import('drizzle-orm/neon-serverless')
  neonConfig.webSocketConstructor = ws.default
  const pool = new Pool({ connectionString, max: 1 })
  const db = drizzle(pool, { schema }) as unknown as Db
  const client = pool as unknown as QueryClient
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
