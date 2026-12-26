import { and, eq } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from '../db.ts'
import { id } from '../lib.ts'
import { clinics, clinicTouchpoints, commissionOrderItems, commissionOrders, partnerPayouts, revenueShareGroups } from '../schema.ts'
import { splitCommission } from './revenue.ts'

export type ShareRef = { id: string; name: string; partnerLabel: string; partnerPercent: number }

export type MoneyTotals = {
  grossCents: number
  earnedCents: number
  paidCents: number
  pendingCents: number
  partnerCents: number
  mineCents: number
  orderCount: number
}

export type ClinicSales = {
  grossCents: number
  earnedCents: number
  partnerCents: number
  mineCents: number
  orderCount: number
  lastOrderDate: string | null
  topMover: { product: string; qty: number; spendCents: number } | null
}

export type Mover = {
  product: string
  sku: string | null
  totalQty: number
  spendCents: number
  orderCount: number
  lastOrdered: string | null
}

export type TrendPoint = { period: string; grossCents: number; orderCount: number; commissionCents: number }

export type Insight = { id: string; tone: 'alert' | 'idea'; title: string; text: string }

export type PayoutMonth = {
  period: string
  shareGroupId: string
  shareGroupName: string
  partnerLabel: string
  partnerPercent: number
  grossCents: number
  earnedCents: number
  partnerOwedCents: number
  myShareCents: number
  status: 'pending' | 'paid'
  paidAt: string | null
  note: string | null
}

export type PartnerPayoutSummary = {
  unpaidTotalCents: number
  paidTotalCents: number
  months: PayoutMonth[]
}

type OrderRow = typeof commissionOrders.$inferSelect
type ItemRow = typeof commissionOrderItems.$inferSelect
type GroupRow = typeof revenueShareGroups.$inferSelect
type ClinicRow = typeof clinics.$inferSelect
type PayoutRow = typeof partnerPayouts.$inferSelect

function dayKey(value: string | null | undefined): string | null {
  if (!value) return null
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value)
  return match?.[1] ?? null
}

function monthKey(value: string | null | undefined): string | null {
  const day = dayKey(value)
  return day ? day.slice(0, 7) : null
}

function daysBetween(earlier: string, later: string): number {
  const left = DateTime.fromISO(earlier, { zone: 'utc' })
  const right = DateTime.fromISO(later, { zone: 'utc' })
  return Math.round(right.diff(left, 'days').days)
}

function daysSince(day: string | null, now: Date): number | null {
  if (!day) return null
  const today = DateTime.fromJSDate(now, { zone: 'utc' }).toISODate()
  if (!today) return null
  return Math.max(0, daysBetween(day, today))
}

function averageGap(days: string[]): number | null {
  const unique = [...new Set(days)].sort()
  if (unique.length < 2) return null
  let total = 0
  for (let index = 1; index < unique.length; index += 1) total += daysBetween(unique[index - 1]!, unique[index]!)
  return Math.round(total / (unique.length - 1))
}

function dollars(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString('en-US')}`
}

function emptyTotals(): MoneyTotals {
  return { grossCents: 0, earnedCents: 0, paidCents: 0, pendingCents: 0, partnerCents: 0, mineCents: 0, orderCount: 0 }
}

function emptySales(): ClinicSales {
  return { grossCents: 0, earnedCents: 0, partnerCents: 0, mineCents: 0, orderCount: 0, lastOrderDate: null, topMover: null }
}

function shareRef(group: GroupRow | undefined): ShareRef | null {
  if (!group) return null
  return { id: group.id, name: group.name, partnerLabel: group.partnerLabel, partnerPercent: group.partnerPercent }
}

function addMoney(totals: MoneyTotals, order: OrderRow, split: { partner: number; mine: number }) {
  totals.grossCents += order.orderTotalCents
  totals.earnedCents += order.earnedCents
  totals.paidCents += order.paidCents
  totals.pendingCents += order.pendingCents
  totals.partnerCents += split.partner
  totals.mineCents += split.mine
  totals.orderCount += 1
}

export function buildInsights(input: {
  cadenceDays: number
  daysSinceLastOrder: number | null
  averageDaysBetween: number | null
  orders: OrderRow[]
  movers: Mover[]
  products: string[]
}): Insight[] {
  if (!input.orders.length) {
    return [{ id: 'empty', tone: 'idea', title: 'No orders yet', text: 'Nothing has been recorded for this clinic.' }]
  }
  const notes: Insight[] = []
  const usual = input.averageDaysBetween ?? input.cadenceDays
  if (input.daysSinceLastOrder != null && (input.daysSinceLastOrder > 30 || input.daysSinceLastOrder > usual * 1.5)) {
    notes.push({
      id: 'quiet',
      tone: 'alert',
      title: 'Reorder is quiet',
      text: `Last order was ${input.daysSinceLastOrder} days ago. The usual gap is about ${usual} days.`,
    })
  }
  const open = input.orders.filter((order) => order.commissionStatus === 'pending' || order.pendingCents > 0)
  if (open.length) {
    const pending = open.reduce((sum, order) => sum + (order.pendingCents > 0 ? order.pendingCents : order.earnedCents), 0)
    notes.push({
      id: 'pending',
      tone: 'alert',
      title: 'Commission still open',
      text: `${open.length} order${open.length === 1 ? '' : 's'} still pending, ${dollars(pending)} waiting to be collected.`,
    })
  }
  const top = input.movers[0]
  if (top) {
    notes.push({
      id: 'restock',
      tone: 'idea',
      title: `Restock ${top.product}`,
      text: `${top.product} is the biggest line, ${top.totalQty} units and ${dollars(top.spendCents)}. Ask if they need another case.`,
    })
  }
  if (input.products.length > 0 && input.products.length <= 2) {
    notes.push({
      id: 'variety',
      tone: 'idea',
      title: 'Room for another product',
      text: `They only order ${input.products.join(' and ')}. A second product is an easy ask.`,
    })
  }
  return notes
}

type BookInput = {
  clinicRows: ClinicRow[]
  groups: GroupRow[]
  orders: OrderRow[]
  items: ItemRow[]
  payouts: PayoutRow[]
  now: Date
}

export function assembleClinicBook(input: BookInput) {
  const year = DateTime.fromJSDate(input.now, { zone: 'America/New_York' }).year
  const groupById = new Map(input.groups.map((group) => [group.id, group]))
  const clinicById = new Map(input.clinicRows.map((clinic) => [clinic.id, clinic]))
  const orderById = new Map(input.orders.map((order) => [order.id, order]))
  const lifetime = emptyTotals()
  const ytd = emptyTotals()
  const sales = new Map<string, ClinicSales>()
  const monthBuckets = new Map<string, Omit<PayoutMonth, 'status' | 'paidAt' | 'note'>>()
  let undatedPartner = 0

  for (const clinic of input.clinicRows) sales.set(clinic.id, emptySales())

  for (const order of input.orders) {
    const clinic = order.clinicId ? clinicById.get(order.clinicId) : undefined
    const group = clinic?.shareGroupId ? groupById.get(clinic.shareGroupId) : undefined
    const split = splitCommission(order.earnedCents, group?.partnerPercent ?? 0)
    addMoney(lifetime, order, split)
    const day = dayKey(order.orderDate)
    if (day?.startsWith(String(year))) addMoney(ytd, order, split)
    const month = monthKey(order.orderDate)
    if (group && month) {
      const key = `${group.id}:${month}`
      const bucket = monthBuckets.get(key) ?? {
        period: month,
        shareGroupId: group.id,
        shareGroupName: group.name,
        partnerLabel: group.partnerLabel,
        partnerPercent: group.partnerPercent,
        grossCents: 0,
        earnedCents: 0,
        partnerOwedCents: 0,
        myShareCents: 0,
      }
      bucket.grossCents += order.orderTotalCents
      bucket.earnedCents += order.earnedCents
      bucket.partnerOwedCents += split.partner
      bucket.myShareCents += split.mine
      monthBuckets.set(key, bucket)
    } else if (group && split.partner > 0) {
      undatedPartner += split.partner
    }
    if (!clinic) continue
    const card = sales.get(clinic.id) ?? emptySales()
    card.grossCents += order.orderTotalCents
    card.earnedCents += order.earnedCents
    card.partnerCents += split.partner
    card.mineCents += split.mine
    card.orderCount += 1
    if (day && (!card.lastOrderDate || day > card.lastOrderDate)) card.lastOrderDate = day
    sales.set(clinic.id, card)
  }

  const movers = moversByClinic(input.items, orderById)
  for (const [clinicId, rows] of movers) {
    const card = sales.get(clinicId)
    const top = rows[0]
    if (card && top) card.topMover = { product: top.product, qty: top.totalQty, spendCents: top.spendCents }
  }

  const payoutByKey = new Map(input.payouts.map((row) => [`${row.shareGroupId}:${row.period}`, row]))
  const months: PayoutMonth[] = [...monthBuckets.values()].map((bucket): PayoutMonth => {
    const saved = payoutByKey.get(`${bucket.shareGroupId}:${bucket.period}`)
    const status: 'pending' | 'paid' = saved?.status === 'paid' ? 'paid' : 'pending'
    return { ...bucket, status, paidAt: saved?.paidAt ? saved.paidAt.toISOString() : null, note: saved?.note ?? null }
  }).sort((a, b) => b.period.localeCompare(a.period) || a.shareGroupName.localeCompare(b.shareGroupName))

  const paidTotalCents = months.filter((row) => row.status === 'paid').reduce((sum, row) => sum + row.partnerOwedCents, 0)
  const unpaidTotalCents = months.filter((row) => row.status !== 'paid').reduce((sum, row) => sum + row.partnerOwedCents, 0) + undatedPartner

  return {
    lifetime,
    ytd,
    overview: { lifetime, ytd, partnerOwedCents: unpaidTotalCents },
    sales,
    movers,
    partnerPayouts: { unpaidTotalCents, paidTotalCents, months } satisfies PartnerPayoutSummary,
    groupById,
    clinicById,
    orderById,
  }
}

function moversByClinic(items: ItemRow[], orderById: Map<string, OrderRow>): Map<string, Mover[]> {
  const buckets = new Map<string, Mover & { orders: Set<string> }>()
  for (const item of items) {
    const order = orderById.get(item.orderId)
    const clinicId = item.clinicId ?? order?.clinicId ?? null
    if (!clinicId) continue
    const key = `${clinicId}\u0000${item.product}\u0000${item.sku ?? ''}`
    const current = buckets.get(key) ?? {
      product: item.product,
      sku: item.sku,
      totalQty: 0,
      spendCents: 0,
      orderCount: 0,
      lastOrdered: null,
      orders: new Set<string>(),
    }
    current.totalQty += item.qty
    current.spendCents += item.lineTotalCents
    current.orders.add(item.orderId)
    const day = dayKey(order?.orderDate)
    if (day && (!current.lastOrdered || day > current.lastOrdered)) current.lastOrdered = day
    buckets.set(key, current)
  }
  const grouped = new Map<string, Mover[]>()
  for (const [key, row] of buckets) {
    const clinicId = key.split('\u0000')[0] ?? ''
    const list = grouped.get(clinicId) ?? []
    list.push({ product: row.product, sku: row.sku, totalQty: row.totalQty, spendCents: row.spendCents, orderCount: row.orders.size, lastOrdered: row.lastOrdered })
    grouped.set(clinicId, list)
  }
  for (const list of grouped.values()) {
    list.sort((a, b) => b.spendCents - a.spendCents || b.totalQty - a.totalQty || a.product.localeCompare(b.product))
  }
  return grouped
}

async function loadBook(db: Db, tenantId: string, businessId: string, now: Date) {
  const [clinicRows, groups, orders, items, payouts] = await Promise.all([
    db.select().from(clinics).where(and(eq(clinics.tenantId, tenantId), eq(clinics.businessId, businessId))),
    db.select().from(revenueShareGroups).where(and(eq(revenueShareGroups.tenantId, tenantId), eq(revenueShareGroups.businessId, businessId))),
    db.select().from(commissionOrders).where(and(eq(commissionOrders.tenantId, tenantId), eq(commissionOrders.businessId, businessId))),
    db.select().from(commissionOrderItems).where(and(eq(commissionOrderItems.tenantId, tenantId), eq(commissionOrderItems.businessId, businessId))),
    db.select().from(partnerPayouts).where(and(eq(partnerPayouts.tenantId, tenantId), eq(partnerPayouts.businessId, businessId))),
  ])
  return { clinicRows, groups, orders, items, payouts, book: assembleClinicBook({ clinicRows, groups, orders, items, payouts, now }) }
}

export async function clinicBook(db: Db, tenantId: string, businessId: string, now = new Date()) {
  const loaded = await loadBook(db, tenantId, businessId, now)
  return {
    orders: loaded.orders,
    overview: loaded.book.overview,
    partnerPayouts: loaded.book.partnerPayouts,
    clinics: loaded.clinicRows.map((clinic) => ({
      ...clinic,
      shareGroup: shareRef(clinic.shareGroupId ? loaded.book.groupById.get(clinic.shareGroupId) : undefined),
      sales: loaded.book.sales.get(clinic.id) ?? emptySales(),
    })),
  }
}

export async function clinicDetail(db: Db, tenantId: string, clinicId: string, now = new Date()) {
  const clinic = (await db.select().from(clinics).where(and(eq(clinics.id, clinicId), eq(clinics.tenantId, tenantId))))[0]
  if (!clinic) return null
  const loaded = await loadBook(db, tenantId, clinic.businessId, now)
  const group = clinic.shareGroupId ? loaded.book.groupById.get(clinic.shareGroupId) : undefined
  const sales = loaded.book.sales.get(clinic.id) ?? emptySales()
  const clinicOrders = loaded.orders
    .filter((order) => order.clinicId === clinic.id)
    .sort((a, b) => (b.orderDate ?? '').localeCompare(a.orderDate ?? '') || b.createdAt.getTime() - a.createdAt.getTime())
  const items = loaded.items.filter((item) => item.clinicId === clinic.id || clinicOrders.some((order) => order.id === item.orderId))
  const movers = loaded.book.movers.get(clinic.id) ?? []
  const trends = new Map<string, TrendPoint>()
  for (const order of clinicOrders) {
    const period = monthKey(order.orderDate)
    if (!period) continue
    const point = trends.get(period) ?? { period, grossCents: 0, orderCount: 0, commissionCents: 0 }
    point.grossCents += order.orderTotalCents
    point.orderCount += 1
    point.commissionCents += order.earnedCents
    trends.set(period, point)
  }
  const orderedDays = clinicOrders.map((order) => dayKey(order.orderDate)).filter((day): day is string => Boolean(day))
  const averageDaysBetween = averageGap(orderedDays)
  const daysSinceLastOrder = daysSince(sales.lastOrderDate, now)
  const products = [...new Set(items.map((item) => item.product))].sort((a, b) => a.localeCompare(b))
  const touchpoints = (await db.select().from(clinicTouchpoints).where(and(eq(clinicTouchpoints.tenantId, tenantId), eq(clinicTouchpoints.clinicId, clinic.id))))
    .sort((a, b) => b.happenedOn.localeCompare(a.happenedOn) || b.createdAt.getTime() - a.createdAt.getTime())
  const percent = group?.partnerPercent ?? 0
  return {
    clinic: {
      id: clinic.id,
      name: clinic.name,
      contactName: clinic.contactName,
      phone: clinic.phone,
      email: clinic.email,
      address: clinic.address,
      scopeOfPractice: clinic.scopeOfPractice,
      cadenceDays: clinic.cadenceDays,
      status: clinic.status,
      relationshipSummary: clinic.relationshipSummary,
    },
    shareGroup: shareRef(group),
    shareGroups: loaded.groups.map((row) => shareRef(row)!),
    summary: {
      grossCents: sales.grossCents,
      earnedCents: sales.earnedCents,
      partnerCents: sales.partnerCents,
      mineCents: sales.mineCents,
      orderCount: sales.orderCount,
      avgOrderCents: sales.orderCount ? Math.round(sales.grossCents / sales.orderCount) : 0,
      daysSinceLastOrder,
      lastOrderDate: sales.lastOrderDate,
    },
    orders: clinicOrders.map((order) => {
      const split = splitCommission(order.earnedCents, percent)
      return {
        id: order.id,
        orderNumber: order.orderNumber,
        orderDate: order.orderDate,
        source: order.source,
        orderStatus: order.orderStatus,
        commissionStatus: order.commissionStatus,
        orderTotalCents: order.orderTotalCents,
        earnedCents: order.earnedCents,
        partnerCents: split.partner,
        mineCents: split.mine,
        items: items.filter((item) => item.orderId === order.id).map((item) => ({
          product: item.product,
          sku: item.sku,
          qty: item.qty,
          unitPriceCents: item.unitPriceCents,
          lineTotalCents: item.lineTotalCents,
        })),
      }
    }),
    movers,
    trends: [...trends.values()].sort((a, b) => a.period.localeCompare(b.period)),
    averageDaysBetween,
    insights: buildInsights({ cadenceDays: clinic.cadenceDays, daysSinceLastOrder, averageDaysBetween, orders: clinicOrders, movers, products }),
    touchpoints: touchpoints.map((row) => ({
      id: row.id,
      kind: row.kind,
      happenedOn: row.happenedOn,
      summary: row.notes,
      nextFollowUp: row.nextFollowUp,
      source: row.source,
    })),
  }
}

const TOUCH_KINDS = new Set(['call', 'email', 'visit', 'text', 'note'])

export async function updateClinicProfile(db: Db, tenantId: string, clinicId: string, input: {
  name?: unknown
  contactName?: unknown
  phone?: unknown
  email?: unknown
  address?: unknown
  scopeOfPractice?: unknown
  cadenceDays?: unknown
  status?: unknown
  relationshipSummary?: unknown
}) {
  const clinic = (await db.select().from(clinics).where(and(eq(clinics.id, clinicId), eq(clinics.tenantId, tenantId))))[0]
  if (!clinic) return { ok: false as const, error: 'not_found' }
  const name = typeof input.name === 'string' ? input.name.trim() : clinic.name
  if (!name || name.length > 200) return { ok: false as const, error: 'bad_name' }
  const status = typeof input.status === 'string' ? input.status : clinic.status
  if (status !== 'active' && status !== 'inactive') return { ok: false as const, error: 'bad_status' }
  const cadence = input.cadenceDays == null || input.cadenceDays === '' ? clinic.cadenceDays : Number(input.cadenceDays)
  if (!Number.isInteger(cadence) || cadence < 1 || cadence > 365) return { ok: false as const, error: 'bad_cadence' }
  const text = (value: unknown, max: number, fallback: string | null) => {
    if (value === undefined) return fallback
    if (value == null) return null
    if (typeof value !== 'string') return fallback
    const trimmed = value.trim()
    return trimmed ? trimmed.slice(0, max) : null
  }
  await db.update(clinics).set({
    name,
    contactName: text(input.contactName, 200, clinic.contactName),
    phone: text(input.phone, 40, clinic.phone),
    email: text(input.email, 200, clinic.email),
    address: text(input.address, 300, clinic.address),
    scopeOfPractice: text(input.scopeOfPractice, 500, clinic.scopeOfPractice),
    cadenceDays: cadence,
    status,
    relationshipSummary: text(input.relationshipSummary, 1000, clinic.relationshipSummary),
  }).where(eq(clinics.id, clinic.id))
  return { ok: true as const }
}

export async function logClinicTouch(db: Db, tenantId: string, clinicId: string, input: { kind?: unknown; notes?: unknown; summary?: unknown; happenedOn?: unknown; nextFollowUp?: unknown }) {
  const clinic = (await db.select().from(clinics).where(and(eq(clinics.id, clinicId), eq(clinics.tenantId, tenantId))))[0]
  if (!clinic) return { ok: false as const, error: 'not_found' }
  const kind = typeof input.kind === 'string' && TOUCH_KINDS.has(input.kind) ? input.kind : 'note'
  const summary = typeof input.summary === 'string' ? input.summary : typeof input.notes === 'string' ? input.notes : ''
  const happenedOn = typeof input.happenedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.happenedOn) ? input.happenedOn : new Date().toISOString().slice(0, 10)
  const nextFollowUp = typeof input.nextFollowUp === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.nextFollowUp) ? input.nextFollowUp : null
  await db.insert(clinicTouchpoints).values({
    id: id(), tenantId, clinicId: clinic.id, happenedOn, kind, notes: summary.slice(0, 500), nextFollowUp, source: 'manual',
  })
  await db.update(clinics).set({ lastTouchAt: new Date(`${happenedOn}T12:00:00Z`) }).where(eq(clinics.id, clinic.id))
  return { ok: true as const }
}

export async function setClinicShare(db: Db, tenantId: string, clinicId: string, input: { shareGroupId?: string | null; split50?: boolean }) {
  const clinic = (await db.select().from(clinics).where(and(eq(clinics.id, clinicId), eq(clinics.tenantId, tenantId))))[0]
  if (!clinic) return { ok: false as const, error: 'not_found' }
  let next: string | null
  if (typeof input.split50 === 'boolean') {
    if (!input.split50) next = null
    else {
      const groups = await db.select().from(revenueShareGroups).where(and(eq(revenueShareGroups.tenantId, tenantId), eq(revenueShareGroups.businessId, clinic.businessId)))
      let group = groups.find((row) => row.partnerPercent === 50)
      if (!group) {
        const created = { id: id(), tenantId, businessId: clinic.businessId, name: 'Partner split', partnerLabel: 'Partner', partnerPercent: 50 }
        await db.insert(revenueShareGroups).values(created)
        group = { ...created, createdAt: new Date() }
      }
      next = group.id
    }
  } else if (input.shareGroupId === null) next = null
  else if (typeof input.shareGroupId === 'string' && input.shareGroupId) {
    const group = (await db.select().from(revenueShareGroups).where(and(
      eq(revenueShareGroups.id, input.shareGroupId),
      eq(revenueShareGroups.tenantId, tenantId),
      eq(revenueShareGroups.businessId, clinic.businessId),
    )))[0]
    if (!group) return { ok: false as const, error: 'unknown_group' }
    next = group.id
  } else return { ok: false as const, error: 'bad_body' }
  await db.update(clinics).set({ shareGroupId: next }).where(eq(clinics.id, clinic.id))
  return { ok: true as const, shareGroupId: next }
}

export async function setPartnerPayout(
  db: Db,
  tenantId: string,
  businessId: string,
  period: string,
  input: { shareGroupId?: string; status?: string; amountCents?: number; note?: string | null },
  now = new Date(),
) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return { ok: false as const, error: 'bad_period' }
  if (input.status !== 'paid' && input.status !== 'pending') return { ok: false as const, error: 'bad_status' }
  if (!input.shareGroupId) return { ok: false as const, error: 'bad_body' }
  if (input.amountCents != null && (!Number.isInteger(input.amountCents) || input.amountCents < 0)) return { ok: false as const, error: 'bad_amount' }
  const group = (await db.select().from(revenueShareGroups).where(and(
    eq(revenueShareGroups.id, input.shareGroupId),
    eq(revenueShareGroups.tenantId, tenantId),
    eq(revenueShareGroups.businessId, businessId),
  )))[0]
  if (!group) return { ok: false as const, error: 'unknown_group' }
  const loaded = await loadBook(db, tenantId, businessId, now)
  const computed = loaded.book.partnerPayouts.months.find((row) => row.period === period && row.shareGroupId === group.id)?.partnerOwedCents ?? 0
  const existing = (await db.select().from(partnerPayouts).where(and(
    eq(partnerPayouts.tenantId, tenantId),
    eq(partnerPayouts.businessId, businessId),
    eq(partnerPayouts.shareGroupId, group.id),
    eq(partnerPayouts.period, period),
  )))[0]
  const amountCents = input.amountCents ?? computed
  const note = input.note === undefined ? existing?.note ?? null : input.note == null ? null : String(input.note).slice(0, 500)
  const paidAt = input.status === 'paid' ? now : null
  await db.insert(partnerPayouts).values({
    id: existing?.id ?? id(),
    tenantId,
    businessId,
    shareGroupId: group.id,
    period,
    amountCents,
    status: input.status,
    paidAt,
    note,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: [partnerPayouts.tenantId, partnerPayouts.businessId, partnerPayouts.shareGroupId, partnerPayouts.period],
    set: { amountCents, status: input.status, paidAt, note, updatedAt: now },
  })
  return { ok: true as const }
}
