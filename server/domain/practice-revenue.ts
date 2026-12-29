import { and, eq } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from '../db.ts'
import { businesses, clients, packages, payments, practiceSessions, tenants } from '../schema.ts'
import { clinicBook } from './clinic-orders.ts'
import { outreachBusiness, splitCommission } from './revenue.ts'

export type RevenuePeriod = 'this' | 'last' | 'ytd'

export type RvltnPackageRow = {
  id: string
  clientId: string
  sessionType: string
  priceCents: number | null
  travelFeeCents: number
  purchasedOn: string | null
}

export type RvltnSessionRow = {
  id: string
  clientId: string
  startsAt: Date
  status: string
  travelFeeCents: number
}

export type RvltnPaymentRow = {
  id: string
  clientId: string
  label: string
  paidCents: number
  paidOn: string | null
  method?: string | null
}

export type RvltnSales = {
  packageSalesCents: number
  travelCents: number
  salesCents: number
  collectedCents: number
  unknownPriceCount: number
  packageCount: number
  completedSessions: number
  packages: RvltnPackageRow[]
  sessions: RvltnSessionRow[]
  payments: RvltnPaymentRow[]
}

function zoneNow(now: Date, zone: string) {
  return DateTime.fromJSDate(now, { zone: zone || 'America/New_York' })
}

function monthKey(now: Date, zone: string, offset = 0): string {
  return zoneNow(now, zone).minus({ months: offset }).toFormat('yyyy-MM')
}

function yearKey(now: Date, zone: string): string {
  return String(zoneNow(now, zone).year)
}

function inPeriod(day: string | null | undefined, period: RevenuePeriod, current: string, previous: string, year: string): boolean {
  if (!day) return false
  if (period === 'this') return day.startsWith(current)
  if (period === 'last') return day.startsWith(previous)
  return day.startsWith(year)
}

function sessionDay(startsAt: Date, zone: string): string {
  return DateTime.fromJSDate(startsAt, { zone: zone || 'America/New_York' }).toISODate() ?? ''
}

function sessionCanceled(status: string): boolean {
  return status === 'canceled' || status === 'cancelled'
}

export function parseRevenuePeriod(value: string | null | undefined): RevenuePeriod {
  if (value === 'last' || value === 'ytd' || value === 'this') return value
  return 'this'
}

export function summarizeRvltnSales(input: {
  period: RevenuePeriod
  current: string
  previous: string
  year: string
  zone: string
  packages: RvltnPackageRow[]
  sessions: RvltnSessionRow[]
  payments: RvltnPaymentRow[]
}): RvltnSales {
  const periodPacks = input.packages.filter((row) => inPeriod(row.purchasedOn, input.period, input.current, input.previous, input.year))
  const periodSessions = input.sessions.filter((row) => !sessionCanceled(row.status) && inPeriod(sessionDay(row.startsAt, input.zone), input.period, input.current, input.previous, input.year))
  const periodPayments = input.payments.filter((row) => inPeriod(row.paidOn, input.period, input.current, input.previous, input.year))
  const packageSalesCents = periodPacks.reduce((sum, row) => sum + (row.priceCents ?? 0), 0)
  const travelCents = periodPacks.reduce((sum, row) => sum + row.travelFeeCents, 0) + periodSessions.reduce((sum, row) => sum + row.travelFeeCents, 0)
  return {
    packageSalesCents,
    travelCents,
    salesCents: packageSalesCents + travelCents,
    collectedCents: periodPayments.reduce((sum, row) => sum + row.paidCents, 0),
    unknownPriceCount: periodPacks.filter((row) => row.priceCents == null).length,
    packageCount: periodPacks.length,
    completedSessions: periodSessions.filter((row) => row.status === 'completed').length,
    packages: periodPacks,
    sessions: periodSessions,
    payments: periodPayments,
  }
}

export async function practiceRevenue(db: Db, tenantId: string, now = new Date(), periodQuery?: string | null) {
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]
  const zone = tenant?.timezone || 'America/New_York'
  const period = parseRevenuePeriod(periodQuery)
  const current = monthKey(now, zone)
  const previous = monthKey(now, zone, 1)
  const year = yearKey(now, zone)
  const practice = (await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.kind, 'practice'))))
    .sort((a, b) => a.sortOrder - b.sortOrder)[0] ?? null
  const outreach = await outreachBusiness(db, tenantId)

  const names = new Map((await db.select().from(clients).where(eq(clients.tenantId, tenantId))).map((row) => [row.id, row.name]))
  const packs = practice
    ? await db.select().from(packages).where(and(eq(packages.tenantId, tenantId), eq(packages.businessId, practice.id)))
    : []
  const sessions = practice
    ? await db.select().from(practiceSessions).where(and(eq(practiceSessions.tenantId, tenantId), eq(practiceSessions.businessId, practice.id)))
    : []
  const payRows = practice
    ? await db.select().from(payments).where(and(eq(payments.tenantId, tenantId), eq(payments.businessId, practice.id)))
    : []

  const sales = summarizeRvltnSales({ period, current, previous, year, zone, packages: packs, sessions, payments: payRows })
  const periodPacks = sales.packages
  const periodSessions = sales.sessions

  const trendMap = new Map<string, number>()
  for (const row of packs) {
    const month = (row.purchasedOn ?? '').slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(month)) continue
    trendMap.set(month, (trendMap.get(month) ?? 0) + (row.priceCents ?? 0) + row.travelFeeCents)
  }
  for (const row of sessions) {
    if (!row.travelFeeCents || sessionCanceled(row.status)) continue
    const month = sessionDay(row.startsAt, zone).slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(month)) continue
    trendMap.set(month, (trendMap.get(month) ?? 0) + row.travelFeeCents)
  }

  const byClient = new Map<string, { clientId: string; name: string; salesCents: number; packages: number }>()
  for (const row of periodPacks) {
    const currentRow = byClient.get(row.clientId) ?? { clientId: row.clientId, name: names.get(row.clientId) ?? 'Client', salesCents: 0, packages: 0 }
    currentRow.salesCents += (row.priceCents ?? 0) + row.travelFeeCents
    currentRow.packages += 1
    byClient.set(row.clientId, currentRow)
  }
  for (const row of periodSessions) {
    if (!row.travelFeeCents) continue
    const currentRow = byClient.get(row.clientId) ?? { clientId: row.clientId, name: names.get(row.clientId) ?? 'Client', salesCents: 0, packages: 0 }
    currentRow.salesCents += row.travelFeeCents
    byClient.set(row.clientId, currentRow)
  }

  const book = outreach ? await clinicBook(db, tenantId, outreach.id, now) : null
  const orders = book?.orders ?? []
  const periodOrders = orders.filter((row) => inPeriod(row.orderDate, period, current, previous, year))
  const clinicById = new Map((book?.clinics ?? []).map((clinic) => [clinic.id, clinic]))
  let grossCents = 0
  let commissionCents = 0
  let partnerCents = 0
  let mineCents = 0
  let paidCents = 0
  let pendingCents = 0
  const repleteTrend = new Map<string, number>()
  for (const order of orders) {
    const month = (order.orderDate ?? '').slice(0, 7)
    if (/^\d{4}-\d{2}$/.test(month)) repleteTrend.set(month, (repleteTrend.get(month) ?? 0) + order.earnedCents)
  }
  const orderRows = periodOrders
    .slice()
    .sort((a, b) => (b.orderDate ?? '').localeCompare(a.orderDate ?? ''))
    .map((order) => {
      const clinic = order.clinicId ? clinicById.get(order.clinicId) : undefined
      const split = splitCommission(order.earnedCents, clinic?.shareGroup?.partnerPercent ?? 0)
      grossCents += order.orderTotalCents
      commissionCents += order.earnedCents
      partnerCents += split.partner
      mineCents += split.mine
      paidCents += order.paidCents
      pendingCents += order.pendingCents
      return {
        id: order.id,
        clinicId: order.clinicId,
        clinic: clinic?.name ?? 'Unmatched',
        orderNumber: order.orderNumber,
        orderDate: order.orderDate,
        source: order.source,
        commissionStatus: order.commissionStatus,
        orderTotalCents: order.orderTotalCents,
        earnedCents: order.earnedCents,
        partnerCents: split.partner,
        mineCents: split.mine,
        partnerPercent: clinic?.shareGroup?.partnerPercent ?? 0,
      }
    })

  const groups = new Map<string, { id: string; name: string; partnerLabel: string; partnerPercent: number; commissionCents: number; partnerCents: number; mineCents: number }>()
  let ungroupedCommission = 0
  let ungroupedMine = 0
  for (const row of orderRows) {
    const clinic = row.clinicId ? clinicById.get(row.clinicId) : undefined
    const group = clinic?.shareGroup
    if (!group) {
      ungroupedCommission += row.earnedCents
      ungroupedMine += row.mineCents
      continue
    }
    const currentGroup = groups.get(group.id) ?? {
      id: group.id, name: group.name, partnerLabel: group.partnerLabel, partnerPercent: group.partnerPercent,
      commissionCents: 0, partnerCents: 0, mineCents: 0,
    }
    currentGroup.commissionCents += row.earnedCents
    currentGroup.partnerCents += row.partnerCents
    currentGroup.mineCents += row.mineCents
    groups.set(group.id, currentGroup)
  }

  return {
    period,
    currentPeriod: current,
    previousPeriod: previous,
    year,
    rvltn: practice ? {
      name: practice.name,
      salesCents: sales.salesCents,
      packageSalesCents: sales.packageSalesCents,
      travelCents: sales.travelCents,
      collectedCents: sales.collectedCents,
      unknownPriceCount: sales.unknownPriceCount,
      packageCount: sales.packageCount,
      completedSessions: sales.completedSessions,
      trend: [...trendMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, value]) => ({ period: month, value })),
      packages: periodPacks
        .slice()
        .sort((a, b) => (b.purchasedOn ?? '').localeCompare(a.purchasedOn ?? ''))
        .map((row) => ({
          id: row.id,
          clientId: row.clientId,
          client: names.get(row.clientId) ?? 'Client',
          sessionType: row.sessionType,
          priceCents: row.priceCents,
          travelFeeCents: row.travelFeeCents,
          purchasedOn: row.purchasedOn,
        })),
      payments: sales.payments
        .slice()
        .sort((a, b) => (b.paidOn ?? '').localeCompare(a.paidOn ?? ''))
        .map((row) => ({
          id: row.id,
          client: names.get(row.clientId) ?? 'Client',
          label: row.label,
          paidCents: row.paidCents,
          paidOn: row.paidOn,
          method: row.method ?? null,
        })),
      travel: [
        ...periodPacks.filter((row) => row.travelFeeCents > 0).map((row) => ({
          id: `pack:${row.id}`,
          client: names.get(row.clientId) ?? 'Client',
          travelFeeCents: row.travelFeeCents,
          on: row.purchasedOn,
          kind: 'package' as const,
        })),
        ...periodSessions.filter((row) => row.travelFeeCents > 0).map((row) => ({
          id: `session:${row.id}`,
          client: names.get(row.clientId) ?? 'Client',
          travelFeeCents: row.travelFeeCents,
          on: sessionDay(row.startsAt, zone),
          kind: 'session' as const,
        })),
      ],
      byClient: [...byClient.values()].sort((a, b) => b.salesCents - a.salesCents || a.name.localeCompare(b.name)),
    } : null,
    replete: outreach && book ? {
      name: outreach.name,
      grossCents,
      commissionCents,
      partnerCents,
      mineCents,
      paidCents,
      pendingCents,
      orderCount: periodOrders.length,
      lifetime: book.overview.lifetime,
      ytd: book.overview.ytd,
      partnerOwedCents: book.overview.partnerOwedCents,
      trend: [...repleteTrend.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, value]) => ({ period: month, value })),
      orders: orderRows,
      groups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)),
      ungrouped: { commissionCents: ungroupedCommission, mineCents: ungroupedMine },
      partnerPayouts: book.partnerPayouts,
    } : null,
  }
}
