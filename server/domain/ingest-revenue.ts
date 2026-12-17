import { and, eq } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from '../db.ts'
import { id } from '../lib.ts'
import { clinics, revenueSnapshots } from '../schema.ts'
import { canBusiness, pickBusiness, type Principal } from './access.ts'
import type { Outcome } from './ingest-types.ts'

const SOURCE = /^[a-z][a-z0-9_-]{0,39}$/
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/
const CURRENCY = /^[A-Z]{3}$/

export function dollarsToCents(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1_000_000_000) return null
  const cents = Math.round(value * 100)
  if (Math.abs(value * 100 - cents) > 1e-6) return null
  return cents
}

function asOf(value: unknown): Date | null {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value.trim())) return null
  const parsed = DateTime.fromISO(value, { setZone: true })
  if (!parsed.isValid) return null
  return parsed.toUTC().toJSDate()
}

export async function revenueSnapshot(db: Db, principal: Principal, event: Record<string, unknown>): Promise<Outcome> {
  const business = await pickBusiness(db, principal, 'outreach', event.business)
  if (!business) return { kind: 'rejected', error: 'business_required' }
  if (!canBusiness(principal, business.id)) return { kind: 'rejected', error: 'business_required' }
  if (business.kind !== 'outreach') return { kind: 'rejected', error: 'revenue_workspace_only' }
  if (typeof event.source !== 'string' || !SOURCE.test(event.source)) return { kind: 'rejected', error: 'bad_source' }
  if (typeof event.period !== 'string' || !PERIOD.test(event.period)) return { kind: 'rejected', error: 'bad_period' }
  const gross = dollarsToCents(event.gross)
  if (gross == null) return { kind: 'rejected', error: 'bad_gross' }
  const commission = dollarsToCents(event.commission)
  if (commission == null) return { kind: 'rejected', error: 'bad_commission' }
  const when = asOf(event.as_of)
  if (!when) return { kind: 'rejected', error: 'bad_as_of' }
  const currency = event.currency == null || event.currency === '' ? 'USD' : event.currency
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) return { kind: 'rejected', error: 'bad_currency' }
  const external = typeof event.clinic_external_id === 'string' ? event.clinic_external_id : ''
  if (!external) return { kind: 'rejected', error: 'bad_clinic' }
  const clinic = (await db.select().from(clinics).where(and(
    eq(clinics.tenantId, principal.tenantId),
    eq(clinics.businessId, business.id),
    eq(clinics.externalId, external),
  )))[0]
  if (!clinic) return { kind: 'rejected', error: 'unknown_clinic' }
  const existing = (await db.select().from(revenueSnapshots).where(and(
    eq(revenueSnapshots.businessId, business.id),
    eq(revenueSnapshots.clinicId, clinic.id),
    eq(revenueSnapshots.source, event.source),
    eq(revenueSnapshots.period, event.period),
  )))[0]
  if (existing && existing.grossCents === gross && existing.commissionCents === commission && existing.currency === currency && existing.asOf.getTime() === when.getTime()) {
    return { kind: 'duplicate', id: existing.id }
  }
  if (existing) {
    await db.update(revenueSnapshots).set({ grossCents: gross, commissionCents: commission, currency, asOf: when }).where(eq(revenueSnapshots.id, existing.id))
    return { kind: 'accepted', id: existing.id, alerts: ['snapshot_updated'] }
  }
  const rowId = id()
  await db.insert(revenueSnapshots).values({
    id: rowId, tenantId: principal.tenantId, businessId: business.id, clinicId: clinic.id,
    source: event.source, period: event.period, grossCents: gross, commissionCents: commission, currency, asOf: when,
  })
  return { kind: 'accepted', id: rowId }
}
