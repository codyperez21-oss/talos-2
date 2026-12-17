import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import type { Database, Db } from './db.ts'
import * as schema from './schema.ts'

export function openPostgres(connectionString: string): Database {
  const sql = postgres(connectionString, { prepare: false, max: 1 })
  const db = drizzle(sql, { schema }) as unknown as Db
  return {
    db,
    exec: async (sqlText) => {
      await sql.unsafe(sqlText)
    },
    query: async <T>(sqlText: string) => (await sql.unsafe(sqlText)) as unknown as T[],
    close: async () => {
      await sql.end({ timeout: 5 })
    },
  }
}
