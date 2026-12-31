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
  packageId?: string | null
  sessionType?: string
}

export type RvltnPaymentRow = {
  id: string
  clientId: string
  label: string
  paidCents: number
  paidOn: string | null
  method?: string | null
  amountCents?: number
  packageId?: string | null
  sessionId?: string | null
  dueOn?: string | null
  createdAt?: Date | null
}

export type RvltnClientInfo = {
  id: string
  name: string
  clientType: string
  billingMode: string
}

export type RvltnLineItem = {
  id: string
  on: string | null
  kind: 'package' | 'session' | 'travel' | 'price_needed'
  label: string
  amountCents: number | null
}

export type RvltnClientSales = {
  clientId: string
  name: string
  serviceType: string
  billingMode: string
  count: number
  countLabel: 'packages' | 'sessions'
  serviceCents: number
  travelCents: number
  salesCents: number
  packages: number
  sessions: number
  priceNeededCount: number
  lines: RvltnLineItem[]
}

export type RvltnSales = {
  packageSalesCents: number
  sessionSalesCents: number
  travelCents: number
  salesCents: number
  collectedCents: number
  unknownPriceCount: number
  priceNeededCount: number
  packageCount: number
  completedSessions: number
  packages: RvltnPackageRow[]
  sessions: RvltnSessionRow[]
  payments: RvltnPaymentRow[]
  sessionCharges: RvltnPaymentRow[]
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

function createdDay(value: Date | null | undefined, zone: string): string | null {
  if (!value) return null
  return DateTime.fromJSDate(value, { zone: zone || 'America/New_York' }).toISODate()
}

export function parseRevenuePeriod(value: string | null | undefined): RevenuePeriod {
  if (value === 'last' || value === 'ytd' || value === 'this') return value
  return 'this'
}

export function paymentTiedToPackage(row: RvltnPaymentRow, sessionById: Map<string, RvltnSessionRow>): boolean {
  if (row.packageId) return true
  if (!row.sessionId) return false
  return Boolean(sessionById.get(row.sessionId)?.packageId)
}

export function isSessionCharge(row: RvltnPaymentRow, billingByClient: Map<string, string>, sessionById: Map<string, RvltnSessionRow>): boolean {
  if (paymentTiedToPackage(row, sessionById)) return false
  if (row.sessionId) return true
  return billingByClient.get(row.clientId) === 'per_session'
}

export function sessionChargeCents(row: RvltnPaymentRow): number {
  if (typeof row.amountCents === 'number') return row.amountCents
  return row.paidCents
}

export function sessionChargeDay(row: RvltnPaymentRow, sessionById: Map<string, RvltnSessionRow>, zone: string): string | null {
  if (row.paidOn) return row.paidOn
  if (row.dueOn) return row.dueOn
  const session = row.sessionId ? sessionById.get(row.sessionId) : undefined
  if (session && !sessionCanceled(session.status)) return sessionDay(session.startsAt, zone) || null
  return createdDay(row.createdAt ?? null, zone)
}

function billingMap(clients: RvltnClientInfo[] | undefined): Map<string, string> {
  return new Map((clients ?? []).map((row) => [row.id, row.billingMode]))
}

function serviceTypeOf(client: RvltnClientInfo | undefined, packs: RvltnPackageRow[], sessions: RvltnSessionRow[]): string {
  if (client?.clientType === 'training' || client?.clientType === 'recovery') return client.clientType
  const fromPack = packs.find((row) => row.sessionType === 'training' || row.sessionType === 'recovery')?.sessionType
  if (fromPack) return fromPack
  const fromSession = sessions.find((row) => row.sessionType === 'training' || row.sessionType === 'recovery')?.sessionType
  return fromSession ?? 'recovery'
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
  clients?: RvltnClientInfo[]
}): RvltnSales {
  const periodPacks = input.packages.filter((row) => inPeriod(row.purchasedOn, input.period, input.current, input.previous, input.year))
  const periodSessions = input.sessions.filter((row) => !sessionCanceled(row.status) && inPeriod(sessionDay(row.startsAt, input.zone), input.period, input.current, input.previous, input.year))
  const periodPayments = input.payments.filter((row) => inPeriod(row.paidOn, input.period, input.current, input.previous, input.year))
  const sessionById = new Map(input.sessions.map((row) => [row.id, row]))
  const billingByClient = billingMap(input.clients)
  const sessionCharges = input.payments.filter((row) => isSessionCharge(row, billingByClient, sessionById) && inPeriod(sessionChargeDay(row, sessionById, input.zone), input.period, input.current, input.previous, input.year))
  const packageSalesCents = periodPacks.reduce((sum, row) => sum + (row.priceCents ?? 0), 0)
  const sessionSalesCents = sessionCharges.reduce((sum, row) => sum + sessionChargeCents(row), 0)
  const travelCents = periodPacks.reduce((sum, row) => sum + row.travelFeeCents, 0) + periodSessions.reduce((sum, row) => sum + row.travelFeeCents, 0)
  const paidSessionIds = new Set(input.payments.map((row) => row.sessionId).filter((value): value is string => Boolean(value)))
  const priceNeededCount = periodSessions.filter((row) => row.status === 'completed' && billingByClient.get(row.clientId) === 'per_session' && !paidSessionIds.has(row.id)).length
  return {
    packageSalesCents,
    sessionSalesCents,
    travelCents,
    salesCents: packageSalesCents + sessionSalesCents + travelCents,
    collectedCents: periodPayments.reduce((sum, row) => sum + row.paidCents, 0),
    unknownPriceCount: periodPacks.filter((row) => row.priceCents == null).length,
    priceNeededCount,
    packageCount: periodPacks.length,
    completedSessions: periodSessions.filter((row) => row.status === 'completed').length,
    packages: periodPacks,
    sessions: periodSessions,
    payments: periodPayments,
    sessionCharges,
  }
}

export function buildRvltnByClient(input: {
  clients: RvltnClientInfo[]
  packages: RvltnPackageRow[]
  sessions: RvltnSessionRow[]
  sessionCharges: RvltnPaymentRow[]
  allSessions: RvltnSessionRow[]
  allPayments: RvltnPaymentRow[]
  zone: string
}): RvltnClientSales[] {
  const clientById = new Map(input.clients.map((row) => [row.id, row]))
  const sessionById = new Map(input.allSessions.map((row) => [row.id, row]))
  const paidSessionIds = new Set(input.allPayments.map((row) => row.sessionId).filter((value): value is string => Boolean(value)))
  const byClient = new Map<string, RvltnClientSales>()

  const ensure = (clientId: string): RvltnClientSales => {
    const existing = byClient.get(clientId)
    if (existing) return existing
    const client = clientById.get(clientId)
    const billingMode = client?.billingMode === 'per_session' ? 'per_session' : 'package'
    const row: RvltnClientSales = {
      clientId,
      name: client?.name ?? 'Client',
      serviceType: serviceTypeOf(client, [], []),
      billingMode,
      count: 0,
      countLabel: billingMode === 'per_session' ? 'sessions' : 'packages',
      serviceCents: 0,
      travelCents: 0,
      salesCents: 0,
      packages: 0,
      sessions: 0,
      priceNeededCount: 0,
      lines: [],
    }
    byClient.set(clientId, row)
    return row
  }

  for (const client of input.clients) ensure(client.id)

  for (const pack of input.packages) {
    const row = ensure(pack.clientId)
    row.packages += 1
    row.serviceCents += pack.priceCents ?? 0
    row.lines.push({
      id: `pack:${pack.id}`,
      on: pack.purchasedOn,
      kind: 'package',
      label: `${pack.sessionType} package`,
      amountCents: pack.priceCents,
    })
    if (pack.travelFeeCents > 0) {
      row.travelCents += pack.travelFeeCents
      row.lines.push({
        id: `pack-travel:${pack.id}`,
        on: pack.purchasedOn,
        kind: 'travel',
        label: 'Package travel',
        amountCents: pack.travelFeeCents,
      })
    }
  }

  for (const session of input.sessions) {
    const row = ensure(session.clientId)
    if (session.status === 'completed') row.sessions += 1
    if (session.travelFeeCents > 0) {
      row.travelCents += session.travelFeeCents
      row.lines.push({
        id: `session-travel:${session.id}`,
        on: sessionDay(session.startsAt, input.zone),
        kind: 'travel',
        label: 'Session travel',
        amountCents: session.travelFeeCents,
      })
    }
    const client = clientById.get(session.clientId)
    if (session.status === 'completed' && client?.billingMode === 'per_session' && !paidSessionIds.has(session.id)) {
      row.priceNeededCount += 1
      row.lines.push({
        id: `price-needed:${session.id}`,
        on: sessionDay(session.startsAt, input.zone),
        kind: 'price_needed',
        label: 'price needed',
        amountCents: null,
      })
    }
  }

  for (const charge of input.sessionCharges) {
    const row = ensure(charge.clientId)
    const session = charge.sessionId ? sessionById.get(charge.sessionId) : undefined
    row.serviceCents += sessionChargeCents(charge)
    row.lines.push({
      id: `pay:${charge.id}`,
      on: sessionChargeDay(charge, sessionById, input.zone),
      kind: 'session',
      label: session ? `${session.sessionType ?? 'session'} session` : (charge.label || 'Session'),
      amountCents: sessionChargeCents(charge),
    })
  }

  for (const row of byClient.values()) {
    const client = clientById.get(row.clientId)
    const packs = input.packages.filter((pack) => pack.clientId === row.clientId)
    const sessions = input.sessions.filter((session) => session.clientId === row.clientId)
    row.serviceType = serviceTypeOf(client, packs, sessions)
    if (row.billingMode === 'per_session') {
      row.countLabel = 'sessions'
      row.count = row.sessions
    } else {
      row.countLabel = 'packages'
      row.count = row.packages
    }
    row.salesCents = row.serviceCents + row.travelCents
    row.lines.sort((a, b) => (b.on ?? '').localeCompare(a.on ?? '') || a.label.localeCompare(b.label))
  }

  return [...byClient.values()].sort((a, b) => {
    const aZero = a.salesCents === 0
    const bZero = b.salesCents === 0
    if (aZero !== bZero) return aZero ? 1 : -1
    return b.salesCents - a.salesCents || a.name.localeCompare(b.name)
  })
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

  const clientRows = practice
    ? (await db.select().from(clients).where(and(eq(clients.tenantId, tenantId), eq(clients.businessId, practice.id)))).map((row) => ({
      id: row.id, name: row.name, clientType: row.clientType, billingMode: row.billingMode,
    }))
    : []
  const names = new Map(clientRows.map((row) => [row.id, row.name]))
  const packs = practice
    ? await db.select().from(packages).where(and(eq(packages.tenantId, tenantId), eq(packages.businessId, practice.id)))
    : []
  const sessions = practice
    ? await db.select().from(practiceSessions).where(and(eq(practiceSessions.tenantId, tenantId), eq(practiceSessions.businessId, practice.id)))
    : []
  const payRows = practice
    ? await db.select().from(payments).where(and(eq(payments.tenantId, tenantId), eq(payments.businessId, practice.id)))
    : []

  const sales = summarizeRvltnSales({ period, current, previous, year, zone, packages: packs, sessions, payments: payRows, clients: clientRows })
  const periodPacks = sales.packages
  const periodSessions = sales.sessions
  const byClient = buildRvltnByClient({
    clients: clientRows,
    packages: periodPacks,
    sessions: periodSessions,
    sessionCharges: sales.sessionCharges,
    allSessions: sessions,
    allPayments: payRows,
    zone,
  })

  const trendMap = new Map<string, number>()
  for (const row of packs) {
    const month = (row.purchasedOn ?? '').slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(month)) continue
    trendMap.set(month, (trendMap.get(month) ?? 0) + (row.priceCents ?? 0) + row.travelFeeCents)
  }
  const sessionById = new Map(sessions.map((row) => [row.id, row]))
  const billingByClient = billingMap(clientRows)
  for (const row of payRows) {
    if (!isSessionCharge(row, billingByClient, sessionById)) continue
    const month = (sessionChargeDay(row, sessionById, zone) ?? '').slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(month)) continue
    trendMap.set(month, (trendMap.get(month) ?? 0) + sessionChargeCents(row))
  }
  for (const row of sessions) {
    if (!row.travelFeeCents || sessionCanceled(row.status)) continue
    const month = sessionDay(row.startsAt, zone).slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(month)) continue
    trendMap.set(month, (trendMap.get(month) ?? 0) + row.travelFeeCents)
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
      sessionSalesCents: sales.sessionSalesCents,
      travelCents: sales.travelCents,
      collectedCents: sales.collectedCents,
      unknownPriceCount: sales.unknownPriceCount,
      priceNeededCount: sales.priceNeededCount,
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
      byClient,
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
