import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { ingest } from '../server/domain/ingest'
import { dollarsToCents } from '../server/domain/ingest-revenue'
import { clinicBoard, numbersPayload } from '../server/domain/read'
import { splitCommission } from '../server/domain/revenue'
import { migrate, openMemory } from '../server/db'
import { revenueMigrationSql } from '../server/migrationRevenue'
import { loadMigrationSql, splitSql } from '../server/sql'
import { id } from '../server/lib'
import { clinics, revenueShareGroups, revenueSnapshots } from '../server/schema'
import { createApp } from '../server/http/app'
import { makeWorld, type World } from './helpers'

const NOW = new Date('2026-12-15T15:00:00.000Z')

function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    type: 'revenue_snapshot',
    business: 'outreach',
    source: 'everest',
    clinic_external_id: 'demo-clinic-lumen',
    period: '2026-12',
    gross: 12000,
    commission: 1800,
    currency: 'USD',
    as_of: '2026-12-14T15:00:00.000Z',
    ...overrides,
  }
}

describe('revenue share', () => {
  let world: World
  afterEach(async () => { await world?.close() })

  it('keeps the exported SQL files identical', () => {
    const schema = readFileSync('server/migrations/0000_marvelous_princess_powerful.sql', 'utf8')
    const revenue = readFileSync('server/migrations/0002_revenue_share.sql', 'utf8')
    expect(readFileSync('supabase/migrations/20261215120001_schema.sql', 'utf8')).toBe(schema)
    expect(readFileSync('supabase/migrations/20261215120002_revenue.sql', 'utf8')).toBe(revenue)
    expect(revenue).toBe(revenueMigrationSql)
  })

  it('applies 0002 on a database that already recorded 0001', async () => {
    const database = await openMemory()
    for (const statement of splitSql(loadMigrationSql())) await database.exec(statement)
    await database.exec('create table if not exists schema_migrations (version text primary key)')
    await database.exec("insert into schema_migrations (version) values ('0001')")
    await migrate(database)
    const tables = await database.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_name = 'revenue_snapshots'",
    )
    expect(tables).toHaveLength(1)
    const locked = await database.query<{ relrowsecurity: boolean }>(
      "select relrowsecurity from pg_class where relname = 'revenue_snapshots'",
    )
    expect(locked[0]?.relrowsecurity).toBe(false)
    await database.close()
  })

  it('rounds dollars to cents and splits a clinic once', () => {
    expect(dollarsToCents(1800)).toBe(180000)
    expect(dollarsToCents(12.34)).toBe(1234)
    expect(dollarsToCents(12.3)).toBe(1230)
    expect(dollarsToCents(12.345)).toBeNull()
    expect(dollarsToCents(-1)).toBeNull()
    expect(splitCommission(240000, 30)).toEqual({ partner: 72000, mine: 168000 })
    expect(splitCommission(90000, 40)).toEqual({ partner: 36000, mine: 54000 })
    expect(splitCommission(30000, 0)).toEqual({ partner: 0, mine: 30000 })
  })

  it('accepts an outreach snapshot and rejects the other workspaces', async () => {
    world = await makeWorld()
    const coast = id()
    const lumen = id()
    const ridge = id()
    await world.db.insert(revenueShareGroups).values({
      id: coast, tenantId: world.tenantId, businessId: world.outreachId, name: 'Coast', partnerLabel: 'Harbor Partners', partnerPercent: 30,
    })
    await world.db.insert(clinics).values([
      { id: lumen, tenantId: world.tenantId, businessId: world.outreachId, externalId: 'demo-clinic-lumen', name: 'Lumen Physical', shareGroupId: coast },
      { id: ridge, tenantId: world.tenantId, businessId: world.outreachId, externalId: 'demo-clinic-ridge', name: 'Ridge Therapy' },
    ])
    const practice = await ingest(world.db, world.hermes, { request_id: 'rev-practice', events: [snapshot({ business: 'practice' })] })
    expect('rejected' in practice && practice.rejected[0]?.error).toBe('revenue_workspace_only')
    const hidden = await ingest(world.db, world.apollo, { request_id: 'rev-hidden', events: [snapshot({ business: 'practice' })] })
    expect('rejected' in hidden && hidden.rejected[0]?.error).toBe('business_required')
    const missing = await ingest(world.db, world.hermes, { request_id: 'rev-missing', events: [snapshot({ clinic_external_id: 'nope' })] })
    expect('rejected' in missing && missing.rejected[0]?.error).toBe('unknown_clinic')
    const bad = await ingest(world.db, world.hermes, { request_id: 'rev-cents', events: [snapshot({ gross: 12.345 })] })
    expect('rejected' in bad && bad.rejected[0]?.error).toBe('bad_gross')
    const first = await ingest(world.db, world.hermes, {
      request_id: 'rev-ok',
      events: [
        snapshot(),
        snapshot({ source: 'path', gross: 4000, commission: 600 }),
        snapshot({ clinic_external_id: 'demo-clinic-ridge', source: 'path', gross: 2000, commission: 300 }),
      ],
    })
    expect(first).toMatchObject({ accepted: 3, rejected: [] })
    const again = await ingest(world.db, world.hermes, { request_id: 'rev-dup', events: [snapshot()] })
    expect(again).toMatchObject({ duplicates: 1, accepted: 0 })
    const changed = await ingest(world.db, world.hermes, { request_id: 'rev-upd', events: [snapshot({ gross: 12001 })] })
    expect(changed).toMatchObject({ accepted: 1, alerts: [{ message: 'snapshot_updated' }] })
    await world.db.update(revenueSnapshots).set({ grossCents: 1_200_000 }).where(eq(revenueSnapshots.source, 'everest'))
    const board = await clinicBoard(world.db, world.tenantId, world.outreachId, NOW, '2026-12')
    const lumenRow = board.clinics.find((clinic) => clinic.name === 'Lumen Physical')
    expect(lumenRow?.revenue).toMatchObject({ commissionCents: 240000, mineCents: 168000, partnerCents: 72000, groupName: 'Coast' })
    const ridgeRow = board.clinics.find((clinic) => clinic.name === 'Ridge Therapy')
    expect(ridgeRow?.revenue).toMatchObject({ commissionCents: 30000, mineCents: 30000, partnerCents: 0, groupName: null })
    expect(board.shares.groups[0]).toMatchObject({ name: 'Coast', partnerLabel: 'Harbor Partners', mineCents: 168000, partnerCents: 72000 })
    expect(board.shares.ungrouped.mineCents).toBe(30000)
    expect(board.shares.totals).toMatchObject({ mineCents: 198000, partnerCents: 72000 })
    const last = await numbersPayload(world.db, world.tenantId, NOW, '2026-11')
    expect(last.shares?.period).toBe('2026-11')
    expect(last.shares?.groups[0]?.commissionCents).toBe(0)
    const app = createApp(async () => world.db)
    const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'devicedemo1' }
    process.env.DEV_LOGIN = '1'
    try {
      const login = await app.request('/api/auth/dev', { method: 'POST', headers, body: JSON.stringify({ email: 'ada@example.com' }) })
      const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
      const page = await app.request('/api/ui/clinics?period=2026-12', { headers: { cookie, 'x-talos-request': '1' } })
      const body = await page.json() as { shares: { groups: { partnerLabel: string; commissionCents: number }[] } }
      expect(body.shares.groups[0]?.partnerLabel).toBe('Harbor Partners')
      expect(body.shares.groups[0]?.commissionCents).toBe(240000)
    } finally {
      delete process.env.DEV_LOGIN
    }
  })
})
