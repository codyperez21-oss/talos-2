import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { ingest } from '../server/domain/ingest'
import { dollarsToCents } from '../server/domain/ingest-revenue'
import { clinicBoard, numbersPayload } from '../server/domain/read'
import { practiceRevenue, summarizeRvltnSales } from '../server/domain/practice-revenue'
import { splitCommission } from '../server/domain/revenue'
import { todayDesk } from '../server/domain/today-desk'
import { migrate, openMemory } from '../server/db'
import { revenueMigrationSql } from '../server/migrationRevenue'
import { loadMigrationSql, splitSql } from '../server/sql'
import { id } from '../server/lib'
import { clinics, packages, payments, practiceSessions, revenueShareGroups, revenueSnapshots } from '../server/schema'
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

const DECEMBER = new Date('2026-12-15T15:00:00.000Z')
const ZONE = 'America/New_York'

function monthSales(now: Date, packages: Parameters<typeof summarizeRvltnSales>[0]['packages'], sessions: Parameters<typeof summarizeRvltnSales>[0]['sessions'], payments: Parameters<typeof summarizeRvltnSales>[0]['payments'] = []) {
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit' }).format(now)
  const current = local.slice(0, 7)
  return { current, ...summarizeRvltnSales({ period: 'this', current, previous: '', year: current.slice(0, 4), zone: ZONE, packages, sessions, payments }) }
}

describe('RVLTN monthly sales', () => {
  it('uses America/New_York month boundaries instead of UTC', () => {
    const novemberEvening = monthSales(
      new Date('2026-12-01T04:30:00.000Z'),
      [
        { id: 'nov', clientId: 'c', sessionType: 'recovery', priceCents: 10000, travelFeeCents: 0, purchasedOn: '2026-11-30' },
        { id: 'dec', clientId: 'c', sessionType: 'recovery', priceCents: 20000, travelFeeCents: 0, purchasedOn: '2026-12-01' },
      ],
      [
        { id: 'late-nov', clientId: 'c', startsAt: new Date('2026-12-01T04:30:00.000Z'), status: 'completed', travelFeeCents: 2500 },
        { id: 'dec-midnight', clientId: 'c', startsAt: new Date('2026-12-01T05:00:00.000Z'), status: 'completed', travelFeeCents: 1500 },
      ],
    )
    expect(novemberEvening.current).toBe('2026-11')
    expect(novemberEvening.packageSalesCents).toBe(10000)
    expect(novemberEvening.travelCents).toBe(2500)
    expect(novemberEvening.salesCents).toBe(12500)

    const december = monthSales(
      DECEMBER,
      [
        { id: 'nov', clientId: 'c', sessionType: 'recovery', priceCents: 10000, travelFeeCents: 4000, purchasedOn: '2026-11-30' },
        { id: 'dec', clientId: 'c', sessionType: 'recovery', priceCents: 20000, travelFeeCents: 500, purchasedOn: '2026-12-01' },
      ],
      [
        { id: 'late-nov', clientId: 'c', startsAt: new Date('2026-12-01T04:30:00.000Z'), status: 'completed', travelFeeCents: 2500 },
        { id: 'dec-midnight', clientId: 'c', startsAt: new Date('2026-12-01T05:00:00.000Z'), status: 'completed', travelFeeCents: 1500 },
      ],
    )
    expect(december.current).toBe('2026-12')
    expect(december.packageSalesCents).toBe(20000)
    expect(december.travelCents).toBe(2000)
    expect(december.salesCents).toBe(22000)
  })

  it('excludes canceled sessions, keeps $0 prices, and counts unknown prices', () => {
    const summary = monthSales(
      DECEMBER,
      [
        { id: 'paid', clientId: 'c', sessionType: 'training', priceCents: 40000, travelFeeCents: 0, purchasedOn: '2026-12-08' },
        { id: 'free', clientId: 'c', sessionType: 'recovery', priceCents: 0, travelFeeCents: 0, purchasedOn: '2026-12-09' },
        { id: 'unknown', clientId: 'c', sessionType: 'recovery', priceCents: null, travelFeeCents: 0, purchasedOn: '2026-12-10' },
      ],
      [
        { id: 'kept', clientId: 'c', startsAt: new Date('2026-12-12T16:00:00.000Z'), status: 'completed', travelFeeCents: 1800 },
        { id: 'canceled', clientId: 'c', startsAt: new Date('2026-12-13T16:00:00.000Z'), status: 'canceled', travelFeeCents: 9000 },
        { id: 'cancelled', clientId: 'c', startsAt: new Date('2026-12-14T16:00:00.000Z'), status: 'cancelled', travelFeeCents: 7000 },
      ],
      [
        { id: 'pay', clientId: 'c', label: 'Package', paidCents: 40000, paidOn: '2026-12-08' },
      ],
    )
    expect(summary.packageSalesCents).toBe(40000)
    expect(summary.unknownPriceCount).toBe(1)
    expect(summary.packages.find((row) => row.id === 'free')?.priceCents).toBe(0)
    expect(summary.travelCents).toBe(1800)
    expect(summary.salesCents).toBe(41800)
    expect(summary.collectedCents).toBe(40000)
    expect(summary.sessionSalesCents).toBe(0)
    expect(summary.salesCents).toBe(summary.packageSalesCents + summary.sessionSalesCents + summary.travelCents)
  })

  it('matches production-like December 2026 sales of $1,125 and $0 travel', async () => {
    const world = await makeWorld()
    try {
      const decemberPacks = [
        { purchasedOn: '2026-12-01', priceCents: 30000, sessionType: 'training' },
        { purchasedOn: '2026-12-05', priceCents: 12500, sessionType: 'recovery' },
        { purchasedOn: '2026-12-08', priceCents: 40000, sessionType: 'training' },
        { purchasedOn: '2026-12-11', priceCents: 15000, sessionType: 'recovery' },
        { purchasedOn: '2026-12-11', priceCents: 15000, sessionType: 'recovery' },
      ]
      await world.db.insert(packages).values([
        ...decemberPacks.map((row) => ({
          id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
          sessionType: row.sessionType, sessionsPurchased: 4, priceCents: row.priceCents, travelFeeCents: 0,
          purchasedOn: row.purchasedOn, renewalStatus: 'active',
        })),
        {
          id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
          sessionType: 'recovery', sessionsPurchased: 1, priceCents: 10000, travelFeeCents: 10000,
          purchasedOn: '2026-09-10', renewalStatus: 'completed',
        },
      ])
      await world.db.insert(practiceSessions).values([
        {
          id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
          startsAt: new Date('2026-12-09T15:00:00.000Z'), sessionType: 'training', status: 'canceled', travelFeeCents: 0,
        },
        {
          id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
          startsAt: new Date('2026-12-15T13:00:00.000Z'), sessionType: 'training', status: 'completed', travelFeeCents: 0,
        },
      ])
      await world.db.insert(payments).values({
        id: id(), tenantId: world.tenantId, businessId: world.outreachId, clientId: world.clientId,
        label: 'Replete RX commission', amountCents: 9900, paidCents: 9900, paidOn: '2026-12-10',
      })
      const board = await practiceRevenue(world.db, world.tenantId, DECEMBER, 'this')
      expect(board.currentPeriod).toBe('2026-12')
      expect(board.rvltn?.packageSalesCents).toBe(112500)
      expect(board.rvltn?.travelCents).toBe(0)
      expect(board.rvltn?.salesCents).toBe(112500)
      expect(board.rvltn?.collectedCents).toBe(0)
      expect(board.rvltn?.unknownPriceCount).toBe(0)

      const desk = await todayDesk(world.db, world.tenantId, DECEMBER)
      expect(desk.cards.revenueCents).toBe(board.rvltn?.salesCents)
      expect(desk.cards.travelCents).toBe(0)
      expect(desk.revenue.salesCents).toBe(112500)
      expect(desk.revenue.packageSalesCents).toBe(112500)
      expect(desk.revenue.paidCents).toBe(0)
      expect(desk.replete).toBeTruthy()

      const numbers = await numbersPayload(world.db, world.tenantId, DECEMBER)
      const practice = numbers.businesses.find((row) => row.kind === 'practice')
      expect(practice?.metrics.find((metric) => metric.label === 'Revenue this month')?.value).toBe(1125)
    } finally {
      await world.close()
    }
  })

  it('stores an explicit $0 package price and leaves a blank price null', async () => {
    const world = await makeWorld()
    try {
      const app = createApp(async () => world.db)
      const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'pricedevice1' }
      process.env.DEV_LOGIN = '1'
      const login = await app.request('/api/auth/dev', { method: 'POST', headers, body: JSON.stringify({ email: 'ada@example.com' }) })
      const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
      const authed = { ...headers, cookie }
      const zero = await app.request('/api/ui/packages', {
        method: 'POST', headers: authed,
        body: JSON.stringify({ clientId: world.clientId, sessionType: 'recovery', sessionsPurchased: 1, priceCents: 0, purchasedOn: '2026-12-04' }),
      })
      expect(zero.status).toBe(200)
      const blank = await app.request('/api/ui/packages', {
        method: 'POST', headers: authed,
        body: JSON.stringify({ clientId: world.clientId, sessionType: 'recovery', sessionsPurchased: 1, priceCents: null, purchasedOn: '2026-12-06' }),
      })
      expect(blank.status).toBe(200)
      const omitted = await app.request('/api/ui/packages', {
        method: 'POST', headers: authed,
        body: JSON.stringify({ clientId: world.clientId, sessionType: 'training', sessionsPurchased: 2, purchasedOn: '2026-12-07' }),
      })
      expect(omitted.status).toBe(200)
      const rows = await world.db.select().from(packages).where(eq(packages.clientId, world.clientId))
      expect(rows.find((row) => row.purchasedOn === '2026-12-04')?.priceCents).toBe(0)
      expect(rows.find((row) => row.purchasedOn === '2026-12-06')?.priceCents).toBeNull()
      expect(rows.find((row) => row.purchasedOn === '2026-12-07')?.priceCents).toBeNull()
      const sales = await practiceRevenue(world.db, world.tenantId, DECEMBER, 'this')
      expect(sales.rvltn?.packageSalesCents).toBe(0)
      expect(sales.rvltn?.unknownPriceCount).toBe(2)
    } finally {
      delete process.env.DEV_LOGIN
      await world.close()
    }
  })
})
