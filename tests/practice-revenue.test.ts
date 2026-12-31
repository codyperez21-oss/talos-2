import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createApp } from '../server/http/app'
import { practiceRevenue } from '../server/domain/practice-revenue'
import { clients, packages, payments, practiceSessions } from '../server/schema'
import { id } from '../server/lib'
import { makeWorld } from './helpers'

describe('practice revenue board', () => {
  it('keeps RVLTN sales and Replete commission in separate totals', async () => {
    const world = await makeWorld()
    const now = new Date('2026-12-15T17:00:00.000Z')
    await world.db.insert(packages).values({
      id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      sessionType: 'recovery', sessionsPurchased: 4, sessionsUsed: 1, priceCents: 80000, travelFeeCents: 2000, purchasedOn: '2026-12-04', renewalStatus: 'active',
    })
    await world.db.insert(payments).values({
      id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      label: 'Package', amountCents: 80000, paidCents: 80000, paidOn: '2026-12-04', method: 'card',
    })
    const board = await practiceRevenue(world.db, world.tenantId, now, 'this')
    expect(board.rvltn?.packageSalesCents).toBe(80000)
    expect(board.rvltn?.travelCents).toBe(2000)
    expect(board.rvltn?.salesCents).toBe(82000)
    expect(board.rvltn?.collectedCents).toBe(80000)
    expect(board.replete).toBeTruthy()
    expect(board.replete?.commissionCents).toBe(0)
    expect(board.rvltn?.salesCents).not.toBe(board.replete?.commissionCents)

    const app = createApp(async () => world.db)
    const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'devicedemo1' }
    process.env.DEV_LOGIN = '1'
    const login = await app.request('/api/auth/dev', { method: 'POST', headers, body: JSON.stringify({ email: 'ada@example.com' }) })
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
    const page = await app.request('/api/ui/revenue?period=this', { headers: { cookie, 'x-talos-request': '1' } })
    expect(page.status).toBe(200)
    const body = await page.json() as { rvltn: { salesCents: number }; replete: { commissionCents: number } }
    expect(body.rvltn.salesCents).toBe(82000)
    expect(body.replete.commissionCents).toBe(0)
    delete process.env.DEV_LOGIN
    await world.close()
  })

  it('does not invent a combined RVLTN plus Replete figure', async () => {
    const world = await makeWorld()
    const board = await practiceRevenue(world.db, world.tenantId, new Date('2026-12-15T17:00:00.000Z'), 'ytd')
    expect(board).not.toHaveProperty('combinedCents')
    expect(board.rvltn?.name).toBe('Practice')
    expect(await world.db.select().from(clients)).toHaveLength(2)
    await world.close()
  })

  it('counts per-session payments in sales and each client total', async () => {
    const world = await makeWorld()
    const now = new Date('2026-12-15T17:00:00.000Z')
    await world.db.update(clients).set({ billingMode: 'per_session', clientType: 'recovery' }).where(eq(clients.id, world.clientId))
    const sessionId = id()
    await world.db.insert(practiceSessions).values({
      id: sessionId, tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      startsAt: new Date('2026-12-08T16:00:00.000Z'), sessionType: 'recovery', status: 'completed', travelFeeCents: 1500,
    })
    await world.db.insert(payments).values({
      id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      sessionId, label: 'Session', amountCents: 20000, paidCents: 20000, paidOn: '2026-12-08', method: 'card',
    })
    const board = await practiceRevenue(world.db, world.tenantId, now, 'this')
    expect(board.rvltn?.packageSalesCents).toBe(0)
    expect(board.rvltn?.sessionSalesCents).toBe(20000)
    expect(board.rvltn?.travelCents).toBe(1500)
    expect(board.rvltn?.salesCents).toBe(21500)
    const mara = board.rvltn?.byClient.find((row) => row.clientId === world.clientId)
    expect(mara).toMatchObject({ name: 'Mara Ellison', serviceType: 'recovery', count: 1, countLabel: 'sessions', serviceCents: 20000, travelCents: 1500, salesCents: 21500 })
    await world.close()
  })

  it('does not add a package payment on top of that package price', async () => {
    const world = await makeWorld()
    const now = new Date('2026-12-15T17:00:00.000Z')
    const packageId = id()
    const sessionId = id()
    await world.db.insert(packages).values({
      id: packageId, tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      sessionType: 'recovery', sessionsPurchased: 4, sessionsUsed: 1, priceCents: 80000, travelFeeCents: 2000, purchasedOn: '2026-12-04', renewalStatus: 'active',
    })
    await world.db.insert(practiceSessions).values({
      id: sessionId, tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId, packageId,
      startsAt: new Date('2026-12-10T16:00:00.000Z'), sessionType: 'recovery', status: 'completed', travelFeeCents: 0,
    })
    await world.db.insert(payments).values([
      {
        id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId, packageId,
        label: 'Package', amountCents: 80000, paidCents: 80000, paidOn: '2026-12-04', method: 'card',
      },
      {
        id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId, sessionId,
        label: 'Package session', amountCents: 80000, paidCents: 80000, paidOn: '2026-12-10', method: 'card',
      },
    ])
    const board = await practiceRevenue(world.db, world.tenantId, now, 'this')
    expect(board.rvltn?.packageSalesCents).toBe(80000)
    expect(board.rvltn?.sessionSalesCents).toBe(0)
    expect(board.rvltn?.salesCents).toBe(82000)
    expect(board.rvltn?.collectedCents).toBe(160000)
    const mara = board.rvltn?.byClient.find((row) => row.clientId === world.clientId)
    expect(mara?.serviceCents).toBe(80000)
    expect(mara?.travelCents).toBe(2000)
    expect(mara?.salesCents).toBe(82000)
    await world.close()
  })

  it('keeps travel fees out of each client service amount', async () => {
    const world = await makeWorld()
    const now = new Date('2026-12-15T17:00:00.000Z')
    await world.db.insert(packages).values({
      id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      sessionType: 'training', sessionsPurchased: 4, priceCents: 40000, travelFeeCents: 2500, purchasedOn: '2026-12-03', renewalStatus: 'active',
    })
    const board = await practiceRevenue(world.db, world.tenantId, now, 'ytd')
    const mara = board.rvltn?.byClient.find((row) => row.clientId === world.clientId)
    expect(mara?.serviceCents).toBe(40000)
    expect(mara?.travelCents).toBe(2500)
    expect(mara?.salesCents).toBe(42500)
    expect(board.rvltn?.travelCents).toBe(2500)
    expect(board.rvltn?.packageSalesCents).toBe(40000)
    await world.close()
  })

  it('ranks every RVLTN client by period total and puts $0 clients last', async () => {
    const world = await makeWorld()
    const now = new Date('2026-12-15T17:00:00.000Z')
    const quietId = id()
    await world.db.insert(clients).values({
      id: quietId, tenantId: world.tenantId, businessId: world.practiceId, name: 'Quiet Client', status: 'active', clientType: 'training', billingMode: 'package',
    })
    await world.db.insert(packages).values([
      {
        id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientTwoId,
        sessionType: 'training', sessionsPurchased: 8, priceCents: 90000, travelFeeCents: 1000, purchasedOn: '2026-11-12', renewalStatus: 'active',
      },
      {
        id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
        sessionType: 'recovery', sessionsPurchased: 4, priceCents: 30000, travelFeeCents: 0, purchasedOn: '2026-12-02', renewalStatus: 'active',
      },
    ])
    const ytd = await practiceRevenue(world.db, world.tenantId, now, 'ytd')
    expect(ytd.rvltn?.byClient.map((row) => row.name)).toEqual(['Jonah Peck', 'Mara Ellison', 'Quiet Client'])
    expect(ytd.rvltn?.byClient.map((row) => row.salesCents)).toEqual([91000, 30000, 0])
    expect(ytd.rvltn?.byClient.at(-1)?.salesCents).toBe(0)

    const december = await practiceRevenue(world.db, world.tenantId, now, 'this')
    expect(december.rvltn?.byClient.map((row) => row.name)).toEqual(['Mara Ellison', 'Jonah Peck', 'Quiet Client'])
    expect(december.rvltn?.byClient.find((row) => row.clientId === world.clientTwoId)?.salesCents).toBe(0)
    expect(december.rvltn?.byClient.filter((row) => row.salesCents === 0).map((row) => row.name)).toEqual(['Jonah Peck', 'Quiet Client'])
    await world.close()
  })

  it('shows price needed for a completed per-session visit with no payment', async () => {
    const world = await makeWorld()
    const now = new Date('2026-12-15T17:00:00.000Z')
    await world.db.update(clients).set({ billingMode: 'per_session' }).where(eq(clients.id, world.clientId))
    await world.db.insert(practiceSessions).values({
      id: id(), tenantId: world.tenantId, businessId: world.practiceId, clientId: world.clientId,
      startsAt: new Date('2026-12-11T16:00:00.000Z'), sessionType: 'recovery', status: 'completed', travelFeeCents: 0,
    })
    const board = await practiceRevenue(world.db, world.tenantId, now, 'this')
    expect(board.rvltn?.priceNeededCount).toBe(1)
    expect(board.rvltn?.sessionSalesCents).toBe(0)
    const mara = board.rvltn?.byClient.find((row) => row.clientId === world.clientId)
    expect(mara?.priceNeededCount).toBe(1)
    expect(mara?.lines.some((line) => line.kind === 'price_needed' && line.label === 'price needed')).toBe(true)
    await world.close()
  })
})
