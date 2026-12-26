import { and, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { id } from '../lib.ts'
import { clinics, commissionAliases, commissionOrderItems, commissionOrders } from '../schema.ts'

const REQUIRED = ['order number', 'customer', 'order date', 'commission status', 'order total', 'earned']

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
}

function splitCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { cell += '"'; i += 1 }
      else if (ch === '"') quoted = false
      else cell += ch
      continue
    }
    if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (ch !== '\r') cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((entry) => entry.some((value) => value.trim()))
}

function moneyCents(raw: string | undefined): number {
  if (!raw) return 0
  const cleaned = raw.replace(/[$,\s]/g, '')
  if (!cleaned) return 0
  const value = Number(cleaned)
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 100)
}

function day(raw: string | undefined): string | null {
  if (!raw) return null
  const value = raw.trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value.slice(0, 32)
  return parsed.toISOString().slice(0, 10)
}

export async function importPathCsv(db: Db, tenantId: string, businessId: string, csv: string) {
  const table = splitCsv(csv)
  if (table.length < 2) return { ok: false as const, error: 'empty_csv' }
  const headers = table[0].map(norm)
  const missing = REQUIRED.filter((name) => !headers.includes(name))
  if (missing.length) return { ok: false as const, error: 'bad_headers', missing }
  const rows = table.slice(1)
  if (rows.length > 1000) return { ok: false as const, error: 'too_many_rows' }
  const col = (name: string) => headers.indexOf(name)
  const clinicRows = await db.select().from(clinics).where(and(eq(clinics.tenantId, tenantId), eq(clinics.businessId, businessId)))
  const aliases = await db.select().from(commissionAliases).where(and(eq(commissionAliases.tenantId, tenantId), eq(commissionAliases.businessId, businessId)))
  const clinicByName = new Map(clinicRows.map((clinic) => [clinic.name.trim().toLowerCase(), clinic.id]))
  const clinicByAlias = new Map(aliases.map((alias) => [alias.label.trim().toLowerCase(), alias.clinicId]))
  const matchClinic = (customer: string) => clinicByName.get(customer.trim().toLowerCase()) ?? clinicByAlias.get(customer.trim().toLowerCase()) ?? null

  type Line = { product: string; sku: string | null; qty: number; unitPriceCents: number; lineTotalCents: number }
  const grouped = new Map<string, {
    customer: string
    orderDate: string | null
    commissionStatus: string | null
    orderStatus: string | null
    orderTotalCents: number
    earnedCents: number
    paidCents: number
    pendingCents: number
    lines: Line[]
  }>()
  const hasProduct = headers.includes('product') || headers.includes('item') || headers.includes('sku')
  for (const row of rows) {
    const orderNumber = (row[col('order number')] ?? '').trim()
    const customer = (row[col('customer')] ?? '').trim()
    if (!orderNumber || !customer) continue
    const current = grouped.get(orderNumber) ?? {
      customer,
      orderDate: day(row[col('order date')]),
      commissionStatus: (row[col('commission status')] ?? '').trim() || null,
      orderStatus: col('order status') >= 0 ? (row[col('order status')] ?? '').trim() || null : null,
      orderTotalCents: moneyCents(row[col('order total')]),
      earnedCents: moneyCents(row[col('earned')]),
      paidCents: col('paid') >= 0 ? moneyCents(row[col('paid')]) : 0,
      pendingCents: col('pending') >= 0 ? moneyCents(row[col('pending')]) : 0,
      lines: [],
    }
    if (hasProduct) {
      const product = (row[col('product')] ?? row[col('item')] ?? '').trim()
      if (product) {
        const qty = Math.max(1, Number.parseInt(row[col('qty')] ?? row[col('quantity')] ?? '1', 10) || 1)
        const listed = moneyCents(row[col('unit price')] ?? row[col('price')])
        const lineTotal = col('line total') >= 0 ? moneyCents(row[col('line total')]) : listed * qty
        const unit = listed || (qty ? Math.round(lineTotal / qty) : 0)
        current.lines.push({ product, sku: (row[col('sku')] ?? '').trim() || null, qty, unitPriceCents: unit, lineTotalCents: lineTotal })
      }
    }
    grouped.set(orderNumber, current)
  }

  let orders = 0
  let items = 0
  const unmatched: string[] = []
  for (const [orderNumber, order] of grouped) {
    const clinicId = matchClinic(order.customer)
    if (!clinicId && !unmatched.includes(order.customer)) unmatched.push(order.customer)
    const existing = (await db.select().from(commissionOrders).where(and(eq(commissionOrders.tenantId, tenantId), eq(commissionOrders.orderNumber, orderNumber))))[0]
    const orderId = existing?.id ?? id()
    const values = {
      businessId,
      clinicId,
      customer: order.customer,
      orderDate: order.orderDate,
      source: 'path',
      commissionStatus: order.commissionStatus,
      orderStatus: order.orderStatus,
      orderTotalCents: order.orderTotalCents,
      earnedCents: order.earnedCents,
      paidCents: order.paidCents,
      pendingCents: order.pendingCents,
    }
    if (existing) await db.update(commissionOrders).set(values).where(eq(commissionOrders.id, existing.id))
    else await db.insert(commissionOrders).values({ id: orderId, tenantId, orderNumber, ...values })
    orders += 1
    if (order.lines.length) {
      await db.delete(commissionOrderItems).where(and(eq(commissionOrderItems.tenantId, tenantId), eq(commissionOrderItems.orderId, orderId)))
      for (const line of order.lines) {
        await db.insert(commissionOrderItems).values({
          id: id(), tenantId, businessId, orderId, clinicId, source: 'path',
          product: line.product, sku: line.sku, qty: line.qty, unitPriceCents: line.unitPriceCents, lineTotalCents: line.lineTotalCents,
        })
        items += 1
      }
    }
  }
  return { ok: true as const, orders, items, unmatched }
}
