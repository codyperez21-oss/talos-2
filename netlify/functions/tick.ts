import { getDatabase, migrate } from '../../server/db'
import { gatewayFor } from '../../server/http/context'
import { runTick } from '../../server/domain/tick'
import { tenants } from '../../server/schema'

export default async (): Promise<Response> => {
  const database = await getDatabase()
  await migrate(database)
  const rows = await database.db.select().from(tenants)
  for (const tenant of rows) {
    await runTick(database.db, await gatewayFor(database.db, tenant.id))
  }
  return new Response('ok')
}
