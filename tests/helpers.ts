import { migrate, openMemory, type Database, type Db } from '../server/db'
import { id, mintApiKey } from '../server/lib'
import { apiKeys, bots, businesses, clients, tenants, users } from '../server/schema'
import type { Principal } from '../server/domain/access'

export type World = {
  database: Database
  db: Db
  tenantId: string
  userId: string
  practiceId: string
  outreachId: string
  socialId: string
  tradingId: string
  clientId: string
  clientTwoId: string
  hermes: Principal
  apollo: Principal
  close: () => Promise<void>
}

export async function makeWorld(): Promise<World> {
  const database = await openMemory()
  await migrate(database)
  const db = database.db
  const tenantId = id()
  const userId = id()
  await db.insert(tenants).values({
    id: tenantId, name: 'Northwind', productName: 'Talos', tagline: 'Test',
    timezone: 'America/New_York', quietStart: 8, quietEnd: 21, undoMs: 0,
  })
  await db.insert(users).values({
    id: userId, tenantId, email: 'ada@example.com', displayName: 'Ada Voss', phoneE164: '+15555550199', role: 'owner',
  })
  const practiceId = id()
  const outreachId = id()
  const socialId = id()
  const tradingId = id()
  await db.insert(businesses).values([
    { id: practiceId, tenantId, slug: 'practice', name: 'Practice', kind: 'practice', deityName: 'Chiron', glyph: 'X', hue: 36, sortOrder: 1, config: { review_line: 'Review: https://example.com/review' } },
    { id: outreachId, tenantId, slug: 'outreach', name: 'Outreach', kind: 'outreach', deityName: 'Apollo', glyph: 'O', hue: 190, sortOrder: 2 },
    { id: socialId, tenantId, slug: 'social', name: 'Social', kind: 'social', deityName: 'Pheme', glyph: '*', hue: 280, sortOrder: 3 },
    { id: tradingId, tenantId, slug: 'trading', name: 'Trading', kind: 'trading', deityName: 'Tyche', glyph: 'T', hue: 150, sortOrder: 4 },
  ])
  const hermesId = id()
  const apolloId = id()
  await db.insert(bots).values([
    { id: hermesId, tenantId, slug: 'hermes', displayName: 'Hermes', coordinator: true, roleLabel: 'coordinator' },
    { id: apolloId, tenantId, businessId: outreachId, slug: 'apollo', displayName: 'Apollo', roleLabel: 'outreach' },
    { id: id(), tenantId, businessId: socialId, slug: 'pheme', displayName: 'Pheme', roleLabel: 'social' },
  ])
  const hermesKey = mintApiKey()
  const apolloKey = mintApiKey()
  await db.insert(apiKeys).values([
    { id: id(), tenantId, botId: hermesId, label: 'hermes', prefix: hermesKey.prefix, hash: hermesKey.hash, scopes: ['coordinator', 'ingest'], businessIds: null },
    { id: id(), tenantId, botId: apolloId, label: 'apollo', prefix: apolloKey.prefix, hash: apolloKey.hash, scopes: ['ingest'], businessIds: [outreachId] },
  ])
  const clientId = id()
  const clientTwoId = id()
  await db.insert(clients).values([
    { id: clientId, tenantId, businessId: practiceId, name: 'Mara Ellison', phone: '+15555550100', status: 'active', clientType: 'recovery' },
    { id: clientTwoId, tenantId, businessId: practiceId, name: 'Jonah Peck', phone: '+15555550101', status: 'active', clientType: 'training' },
  ])
  const hermes: Principal = { keyId: 'h', tenantId, botId: hermesId, botSlug: 'hermes', scopes: ['coordinator', 'ingest'], businessIds: null, coordinator: true }
  const apollo: Principal = { keyId: 'a', tenantId, botId: apolloId, botSlug: 'apollo', scopes: ['ingest'], businessIds: [outreachId], coordinator: false }
  return { database, db, tenantId, userId, practiceId, outreachId, socialId, tradingId, clientId, clientTwoId, hermes, apollo, close: () => database.close() }
}
