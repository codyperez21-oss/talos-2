import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { clinicBook, clinicDetail, setClinicShare, setPartnerPayout } from '../server/domain/clinic-orders'
import { createApp } from '../server/http/app'
import { id } from '../server/lib'
import { clinics, commissionOrderItems, commissionOrders, revenueShareGroups } from '../server/schema'
import { makeWorld } from './helpers'

const NOW = new Date('2026-12-21T15:00:00.000Z')

describe('clinic orders', () => {
  it('ships one clinic order migration for the app and for Supabase', () => {
    const app = readFileSync('server/migrations/0003_clinic_orders.sql', 'utf8')
    const remote = readFileSync('supabase/migrations/20261221120005_clinic_orders.sql', 'utf8')
    expect(app).toBe(remote)
    expect(app).toContain('ADD COLUMN IF NOT EXISTS "source"')
    expect(app).toContain('commission_order_items')
    expect(app).toContain('partner_payouts')
    expect(app).toContain('partner_payout_period')
  })

  it('rolls sales, movers, trends, insights, and partner payouts', async () => {
    const world = await makeWorld()
    try {
      const groupId = id()
      const harborId = id()
      const inlandId = id()
      await world.db.insert(revenueShareGroups).values({
        id: groupId, tenantId: world.tenantId, businessId: world.outreachId, name: 'Harbor', partnerLabel: 'Harbor Partners', partnerPercent: 50,
      })
      await world.db.insert(clinics).values([
        { id: harborId, tenantId: world.tenantId, businessId: world.outreachId, externalId: 'harbor', name: 'Harbor Clinic', cadenceDays: 14, shareGroupId: groupId },
        { id: inlandId, tenantId: world.tenantId, businessId: world.outreachId, externalId: 'inland', name: 'Inland Clinic', cadenceDays: 14 },
      ])
      const orders = [
        { id: id(), clinicId: harborId, orderNumber: 'H-DEC', orderDate: '2026-12-01', source: 'path', commissionStatus: 'paid', orderStatus: 'paid', orderTotalCents: 50000, earnedCents: 10000, paidCents: 10000, pendingCents: 0 },
        { id: id(), clinicId: harborId, orderNumber: 'H-NOV', orderDate: '2026-11-01', source: 'everest', commissionStatus: 'pending', orderStatus: 'paid', orderTotalCents: 20000, earnedCents: 4000, paidCents: 0, pendingCents: 4000 },
        { id: id(), clinicId: harborId, orderNumber: 'H-AUG', orderDate: '2026-08-01', source: 'path', commissionStatus: 'paid', orderStatus: 'paid', orderTotalCents: 8000, earnedCents: 2000, paidCents: 2000, pendingCents: 0 },
        { id: id(), clinicId: harborId, orderNumber: 'H-OLD', orderDate: '2025-12-15', source: 'path', commissionStatus: 'paid', orderStatus: 'paid', orderTotalCents: 5000, earnedCents: 1000, paidCents: 1000, pendingCents: 0 },
        { id: id(), clinicId: inlandId, orderNumber: 'I-OCT', orderDate: '2026-10-01', source: 'path', commissionStatus: 'paid', orderStatus: 'paid', orderTotalCents: 9000, earnedCents: 3000, paidCents: 3000, pendingCents: 0 },
      ]
      await world.db.insert(commissionOrders).values(orders.map((row) => ({
        ...row, tenantId: world.tenantId, businessId: world.outreachId, customer: 'Clinic',
      })))
      const byNumber = new Map(orders.map((row) => [row.orderNumber, row.id]))
      const line = (orderNumber: string, product: string, sku: string, qty: number, unit: number, total: number) => ({
        id: id(), tenantId: world.tenantId, businessId: world.outreachId, orderId: byNumber.get(orderNumber)!, clinicId: orderNumber.startsWith('I') ? inlandId : harborId,
        source: 'path', product, sku, qty, unitPriceCents: unit, lineTotalCents: total,
      })
      await world.db.insert(commissionOrderItems).values([
        line('H-DEC', 'Recovery cream', 'CREAM', 2, 20000, 40000),
        line('H-DEC', 'Tape', 'TAPE', 1, 10000, 10000),
        line('H-NOV', 'Recovery cream', 'CREAM', 1, 20000, 20000),
        line('H-AUG', 'Recovery cream', 'CREAM', 1, 8000, 8000),
        line('H-OLD', 'Recovery cream', 'CREAM', 1, 5000, 5000),
        line('I-OCT', 'Brace', 'BRACE', 1, 9000, 9000),
      ])

      const book = await clinicBook(world.db, world.tenantId, world.outreachId, NOW)
      expect(book.overview.lifetime).toMatchObject({ grossCents: 92000, earnedCents: 20000, partnerCents: 8500, mineCents: 11500, orderCount: 5, pendingCents: 4000 })
      expect(book.overview.ytd).toMatchObject({ grossCents: 87000, earnedCents: 19000, partnerCents: 8000, mineCents: 11000, orderCount: 4 })
      expect(book.overview.partnerOwedCents).toBe(8500)
      const harbor = book.clinics.find((row) => row.name === 'Harbor Clinic')
      expect(harbor?.sales.topMover).toEqual({ product: 'Recovery cream', qty: 5, spendCents: 73000 })
      expect(harbor?.shareGroup?.partnerPercent).toBe(50)

      const detail = await clinicDetail(world.db, world.tenantId, harborId, NOW)
      expect(detail?.orders[0]?.orderNumber).toBe('H-DEC')
      expect(detail?.orders[0]?.source).toBe('path')
      expect(detail?.orders[0]?.items).toHaveLength(2)
      expect(detail?.orders[0]?.partnerCents).toBe(5000)
      expect(detail?.movers[0]).toMatchObject({ product: 'Recovery cream', totalQty: 5, spendCents: 73000, orderCount: 4 })
      expect(detail?.trends.map((row) => row.period)).toEqual(['2025-12', '2026-08', '2026-11', '2026-12'])
      expect(detail?.insights.map((row) => row.id)).toEqual(['pending', 'restock', 'variety'])
      expect(detail?.summary.daysSinceLastOrder).toBe(20)

      const inland = await clinicDetail(world.db, world.tenantId, inlandId, NOW)
      expect(inland?.summary.daysSinceLastOrder).toBe(81)
      expect(inland?.insights.map((row) => row.id)).toContain('quiet')
      expect(inland?.summary.partnerCents).toBe(0)

      expect((await setPartnerPayout(world.db, world.tenantId, world.outreachId, '2025-12', { shareGroupId: groupId, status: 'paid', note: 'Wire' }, NOW)).ok).toBe(true)
      const after = await clinicBook(world.db, world.tenantId, world.outreachId, NOW)
      expect(after.partnerPayouts.paidTotalCents).toBe(500)
      expect(after.partnerPayouts.unpaidTotalCents).toBe(8000)
      expect(after.partnerPayouts.months.find((row) => row.period === '2025-12')?.status).toBe('paid')
      expect((await setPartnerPayout(world.db, world.tenantId, world.outreachId, '2025-12', { shareGroupId: groupId, status: 'pending' }, NOW)).ok).toBe(true)
      const cleared = await clinicBook(world.db, world.tenantId, world.outreachId, NOW)
      expect(cleared.partnerPayouts.unpaidTotalCents).toBe(8500)
      expect(cleared.partnerPayouts.months.find((row) => row.period === '2025-12')?.paidAt).toBeNull()

      expect((await setClinicShare(world.db, world.tenantId, inlandId, { split50: true })).ok).toBe(true)
      const inlandAfter = await clinicDetail(world.db, world.tenantId, inlandId, NOW)
      expect(inlandAfter?.shareGroup?.partnerPercent).toBe(50)
      expect(inlandAfter?.summary.partnerCents).toBe(1500)

      const app = createApp(async () => world.db)
      const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'devicedemo1' }
      process.env.DEV_LOGIN = '1'
      const login = await app.request('/api/auth/dev', { method: 'POST', headers, body: JSON.stringify({ email: 'ada@example.com' }) })
      const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
      const page = await app.request('/api/ui/clinics', { headers: { cookie, 'x-talos-request': '1' } })
      expect(page.status).toBe(200)
      const body = await page.json() as { overview: { lifetime: { grossCents: number }; partnerOwedCents: number } }
      expect(body.overview.lifetime.grossCents).toBe(92000)
      expect((await app.request('/api/ui/clinics/missing', { headers: { cookie, 'x-talos-request': '1' } })).status).toBe(404)
      const marked = await app.request('/api/ui/partner-payouts/2026-12', {
        method: 'POST', headers: { ...headers, cookie },
        body: JSON.stringify({ shareGroupId: groupId, status: 'paid' }),
      })
      expect(marked.status).toBe(200)
      const markedBody = await marked.json() as { partnerPayouts: { months: { period: string; shareGroupId: string; status: string }[] } }
      expect(markedBody.partnerPayouts.months.find((row) => row.period === '2026-12' && row.shareGroupId === groupId)?.status).toBe('paid')
    } finally {
      delete process.env.DEV_LOGIN
      await world.close()
    }
  })
})
