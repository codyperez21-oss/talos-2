import { describe, expect, it } from 'vitest'
import { createApp } from '../server/http/app'
import { practiceRevenue } from '../server/domain/practice-revenue'
import { clients, packages, payments } from '../server/schema'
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
})
