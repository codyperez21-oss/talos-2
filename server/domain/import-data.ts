import { and, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { id, toE164 } from '../lib.ts'
import { businesses, clientNotes, clients, clinics, leads, packages, payments, practiceSessions } from '../schema.ts'

type Row = Record<string, unknown>

function text(row: Row, keys: string[]): string | null {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number') return String(value)
  }
  return null
}

function num(row: Row, keys: string[]): number | null {
  const value = text(row, keys)
  if (value == null) return null
  const parsed = Number(value.replace(/[$,]/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}

function cents(row: Row, keys: string[]): number | null {
  const value = num(row, keys)
  if (value == null) return null
  return value > 1000 ? Math.round(value) : Math.round(value * 100)
}

export type ImportPayload = {
  businessSlug?: string
  clients?: Row[]
  sessions?: Row[]
  packages?: Row[]
  clinics?: Row[]
  leads?: Row[]
  payments?: Row[]
}

export type ImportPreview = {
  clients: number
  sessions: number
  packages: number
  clinics: number
  leads: number
  payments: number
  warnings: string[]
}

export async function importWorkspace(db: Db, tenantId: string, payload: ImportPayload, dryRun: boolean): Promise<ImportPreview | { error: string }> {
  const slug = payload.businessSlug
  if (!slug) return { error: 'business_required' }
  const business = (await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.slug, slug))))[0]
  if (!business) return { error: 'unknown_business' }
  const warnings: string[] = []
  const run = async (tx: Db): Promise<ImportPreview> => {
    const clientIds = new Map<string, string>()
    const existingClients = await tx.select().from(clients).where(eq(clients.businessId, business.id))
    for (const row of existingClients) if (row.externalId) clientIds.set(row.externalId, row.id)
    let clientCount = 0
    for (const row of payload.clients ?? []) {
      const externalId = text(row, ['id', 'client_id', 'external_id'])
      const name = text(row, ['name', 'full_name', 'client_name'])
      if (!name) { warnings.push('client_missing_name'); continue }
      const phone = toE164(text(row, ['phone', 'mobile', 'phone_number']) ?? '')
      const notes = text(row, ['notes', 'nonclinical_notes'])
      const values = {
        name, phone, email: text(row, ['email']),
        clientType: text(row, ['client_type', 'type']) === 'training' ? 'training' : 'recovery',
        billingMode: text(row, ['billing_mode', 'billing']) === 'package' ? 'package' : 'per_session',
        status: text(row, ['status']) === 'inactive' ? 'inactive' : 'active',
        address: text(row, ['address']),
        statusSummary: text(row, ['status_summary']),
        updatedAt: new Date(),
      }
      let clientId = externalId ? clientIds.get(externalId) : undefined
      if (clientId) {
        await tx.update(clients).set(values).where(eq(clients.id, clientId))
      } else {
        clientId = id()
        await tx.insert(clients).values({ id: clientId, tenantId, businessId: business.id, externalId, ...values })
        if (externalId) clientIds.set(externalId, clientId)
      }
      if (notes) await tx.insert(clientNotes).values({ id: id(), tenantId, clientId, body: notes })
      clientCount += 1
    }
    let packageCount = 0
    for (const row of payload.packages ?? []) {
      const clientKey = text(row, ['client_id', 'client'])
      const clientId = clientKey ? clientIds.get(clientKey) : null
      if (!clientId) { warnings.push('package_unknown_client'); continue }
      const externalId = text(row, ['id', 'package_id'])
      const values = {
        sessionType: text(row, ['session_type', 'type']) === 'training' ? 'training' : 'recovery',
        sessionsPurchased: num(row, ['sessions_purchased', 'purchased']) ?? 1,
        sessionsUsed: num(row, ['sessions_used', 'used']) ?? 0,
        priceCents: cents(row, ['price_cents', 'price']),
        travelFeeCents: cents(row, ['travel_fee_cents', 'travel_fee']) ?? 0,
        purchasedOn: text(row, ['purchased_on', 'date']),
        renewalStatus: text(row, ['renewal_status', 'status']) === 'active' ? 'active' : 'ended',
      }
      const existing = externalId ? (await tx.select().from(packages).where(and(eq(packages.businessId, business.id), eq(packages.externalId, externalId))))[0] : null
      if (existing) await tx.update(packages).set(values).where(eq(packages.id, existing.id))
      else await tx.insert(packages).values({ id: id(), tenantId, businessId: business.id, clientId, externalId, ...values })
      packageCount += 1
    }
    let sessionCount = 0
    for (const row of payload.sessions ?? []) {
      const clientKey = text(row, ['client_id', 'client'])
      const clientId = clientKey ? clientIds.get(clientKey) : null
      if (!clientId) { warnings.push('session_unknown_client'); continue }
      const start = text(row, ['starts_at', 'start', 'date'])
      if (!start) { warnings.push('session_missing_time'); continue }
      const externalId = text(row, ['id', 'session_id'])
      const values = {
        sessionType: text(row, ['session_type', 'type']) === 'training' ? 'training' : 'recovery',
        startsAt: new Date(start),
        status: text(row, ['status']) === 'completed' ? 'completed' : text(row, ['status']) === 'cancelled' ? 'cancelled' : 'scheduled',
        location: text(row, ['location']),
        nonclinicalNote: text(row, ['note', 'notes']),
      }
      const existing = externalId ? (await tx.select().from(practiceSessions).where(and(eq(practiceSessions.businessId, business.id), eq(practiceSessions.externalId, externalId))))[0] : null
      if (existing) await tx.update(practiceSessions).set(values).where(eq(practiceSessions.id, existing.id))
      else await tx.insert(practiceSessions).values({ id: id(), tenantId, businessId: business.id, clientId, externalId, ...values })
      sessionCount += 1
    }
    let clinicCount = 0
    for (const row of payload.clinics ?? []) {
      const name = text(row, ['name', 'clinic_name'])
      if (!name) continue
      const externalId = text(row, ['id', 'clinic_id'])
      const city = text(row, ['city'])
      const state = text(row, ['state'])
      const values = {
        name,
        address: text(row, ['address']) ?? ([city, state].filter(Boolean).join(', ') || null),
        status: text(row, ['status']) === 'inactive' ? 'inactive' : 'active',
      }
      const existing = externalId ? (await tx.select().from(clinics).where(and(eq(clinics.businessId, business.id), eq(clinics.externalId, externalId))))[0] : null
      if (existing) await tx.update(clinics).set(values).where(eq(clinics.id, existing.id))
      else await tx.insert(clinics).values({ id: id(), tenantId, businessId: business.id, externalId, ...values })
      clinicCount += 1
    }
    let leadCount = 0
    for (const row of payload.leads ?? []) {
      const externalId = text(row, ['id', 'lead_id', 'external_id'])
      const name = text(row, ['name', 'clinic_name'])
      if (!externalId || !name) { warnings.push('lead_missing_id'); continue }
      const values = {
        practiceName: name, city: text(row, ['city']), status: text(row, ['status']) ?? 'cold',
        publicEmail: text(row, ['email', 'public_email']), updatedAt: new Date(),
      }
      const existing = (await tx.select().from(leads).where(and(eq(leads.businessId, business.id), eq(leads.externalId, externalId))))[0]
      if (existing) await tx.update(leads).set(values).where(eq(leads.id, existing.id))
      else await tx.insert(leads).values({ id: id(), tenantId, businessId: business.id, externalId, ...values })
      leadCount += 1
    }
    let paymentCount = 0
    for (const row of payload.payments ?? []) {
      const clientKey = text(row, ['client_id', 'client'])
      const clientId = clientKey ? clientIds.get(clientKey) : null
      if (!clientId) continue
      const externalId = text(row, ['id', 'payment_id'])
      const values = {
        label: text(row, ['label', 'note']) ?? 'Balance',
        amountCents: cents(row, ['amount_cents', 'amount']) ?? 0,
        paidCents: cents(row, ['paid_cents', 'paid']) ?? 0,
      }
      const existing = externalId ? (await tx.select().from(payments).where(and(eq(payments.businessId, business.id), eq(payments.externalId, externalId))))[0] : null
      if (existing) await tx.update(payments).set(values).where(eq(payments.id, existing.id))
      else await tx.insert(payments).values({ id: id(), tenantId, businessId: business.id, clientId, externalId, ...values })
      paymentCount += 1
    }
    return { clients: clientCount, sessions: sessionCount, packages: packageCount, clinics: clinicCount, leads: leadCount, payments: paymentCount, warnings }
  }
  if (dryRun) {
    let preview: ImportPreview | null = null
    try {
      await db.transaction(async (tx) => {
        preview = await run(tx as unknown as Db)
        throw new Error('dry_run')
      })
    } catch (error) {
      if (error instanceof Error && error.message === 'dry_run' && preview) return preview
      throw error
    }
  }
  return run(db)
}
