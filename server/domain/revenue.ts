import { and, eq } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from '../db.ts'
import { businesses, clinics, packages, payments, practiceSessions, revenueShareGroups, revenueSnapshots, tenants } from '../schema.ts'

export const DEFAULT_TENANT_ZONE = 'America/New_York'

export type PracticeMonthPackage = {
  id: string
  clientId: string
  sessionType: string
  priceCents: number | null
  travelFeeCents: number
  purchasedOn: string | null
}

export type PracticeMonthSession = {
  id: string
  clientId: string
  startsAt: Date
  status: string
  travelFeeCents: number
}

export type PracticeMonthPayment = {
  id: string
  clientId: string
  label: string
  paidCents: number
  paidOn: string | null
}

export type PracticeMonthSales = {
  month: string
  zone: string
  packageSalesCents: number
  packageTravelCents: number
  sessionTravelCents: number
  travelCents: number
  salesCents: number
  collectedCents: number
  unknownPriceCount: number
  packages: PracticeMonthPackage[]
  travelPackages: PracticeMonthPackage[]
  travelSessions: PracticeMonthSession[]
  payments: PracticeMonthPayment[]
}

export function tenantMonth(now: Date, zone: string): string {
  return DateTime.fromJSDate(now, { zone: zone || DEFAULT_TENANT_ZONE }).toFormat('yyyy-MM')
}

export function civilMonth(value: string | null | undefined): string | null {
  if (!value) return null
  const match = /^(\d{4}-\d{2})/.exec(value)
  return match?.[1] ?? null
}

export function instantMonth(at: Date, zone: string): string {
  return DateTime.fromJSDate(at, { zone: zone || DEFAULT_TENANT_ZONE }).toFormat('yyyy-MM')
}

function sessionCanceled(status: string): boolean {
  return status === 'canceled' || status === 'cancelled'
}

export function summarizePracticeMonth(input: {
  now: Date
  zone: string
  packages: PracticeMonthPackage[]
  sessions: PracticeMonthSession[]
  payments: PracticeMonthPayment[]
}): PracticeMonthSales {
  const zone = input.zone || DEFAULT_TENANT_ZONE
  const month = tenantMonth(input.now, zone)
  const monthPackages = input.packages.filter((row) => civilMonth(row.purchasedOn) === month)
  const unknownPriceCount = monthPackages.filter((row) => row.priceCents == null).length
  const packageSalesCents = monthPackages.reduce((sum, row) => sum + (row.priceCents ?? 0), 0)
  const packageTravelCents = monthPackages.reduce((sum, row) => sum + row.travelFeeCents, 0)
  const monthSessions = input.sessions.filter((row) => !sessionCanceled(row.status) && instantMonth(row.startsAt, zone) === month)
  const sessionTravelCents = monthSessions.reduce((sum, row) => sum + row.travelFeeCents, 0)
  const travelCents = packageTravelCents + sessionTravelCents
  const monthPayments = input.payments.filter((row) => civilMonth(row.paidOn) === month)
  return {
    month,
    zone,
    packageSalesCents,
    packageTravelCents,
    sessionTravelCents,
    travelCents,
    salesCents: packageSalesCents + travelCents,
    collectedCents: monthPayments.reduce((sum, row) => sum + row.paidCents, 0),
    unknownPriceCount,
    packages: monthPackages,
    travelPackages: monthPackages.filter((row) => row.travelFeeCents > 0),
    travelSessions: monthSessions.filter((row) => row.travelFeeCents > 0),
    payments: monthPayments,
  }
}

export async function practiceBusiness(db: Db, tenantId: string) {
  return (await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.kind, 'practice'))))[0] ?? null
}

export async function practiceMonthSales(db: Db, tenantId: string, now = new Date()): Promise<PracticeMonthSales & { practiceId: string | null; practiceName: string | null }> {
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]
  const zone = tenant?.timezone || DEFAULT_TENANT_ZONE
  const practice = await practiceBusiness(db, tenantId)
  if (!practice) {
    return { practiceId: null, practiceName: null, ...summarizePracticeMonth({ now, zone, packages: [], sessions: [], payments: [] }) }
  }
  const [packs, sessions, payRows] = await Promise.all([
    db.select().from(packages).where(and(eq(packages.tenantId, tenantId), eq(packages.businessId, practice.id))),
    db.select().from(practiceSessions).where(and(eq(practiceSessions.tenantId, tenantId), eq(practiceSessions.businessId, practice.id))),
    db.select().from(payments).where(and(eq(payments.tenantId, tenantId), eq(payments.businessId, practice.id))),
  ])
  return {
    practiceId: practice.id,
    practiceName: practice.name,
    ...summarizePracticeMonth({ now, zone, packages: packs, sessions, payments: payRows }),
  }
}

export type ShareClinic = {
  clinicId: string
  name: string
  grossCents: number
  commissionCents: number
  mineCents: number
  partnerCents: number
  currency: string
}

export type ShareGroup = {
  id: string
  name: string
  partnerLabel: string
  partnerPercent: number
  grossCents: number
  commissionCents: number
  mineCents: number
  partnerCents: number
  clinics: ShareClinic[]
}

export type Shares = {
  period: string
  currentPeriod: string
  previousPeriod: string
  groups: ShareGroup[]
  ungrouped: {
    grossCents: number
    commissionCents: number
    mineCents: number
    partnerCents: number
    clinics: ShareClinic[]
  }
  totals: { grossCents: number; commissionCents: number; mineCents: number; partnerCents: number }
}

export type ClinicRevenue = {
  grossCents: number
  commissionCents: number
  mineCents: number
  partnerCents: number
  currency: string
  groupName: string | null
  partnerLabel: string | null
  partnerPercent: number
}

export function splitCommission(cents: number, percent: number): { mine: number; partner: number } {
  const bounded = Math.min(100, Math.max(0, Math.round(percent)))
  const partner = Math.round((cents * bounded) / 100)
  return { partner, mine: cents - partner }
}

export function periodParts(period: string | null | undefined, timezone: string, now: Date): { period: string; current: string; previous: string } {
  const local = DateTime.fromJSDate(now, { zone: timezone })
  const current = local.toFormat('yyyy-MM')
  const previous = local.minus({ months: 1 }).toFormat('yyyy-MM')
  const chosen = period && /^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? period : current
  return { period: chosen, current, previous }
}

export async function outreachBusiness(db: Db, tenantId: string) {
  const found = await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.kind, 'outreach')))
  return found.sort((a, b) => a.sortOrder - b.sortOrder)[0] ?? null
}

export async function revenueBoard(db: Db, tenantId: string, businessId: string, now = new Date(), periodQuery?: string | null): Promise<{ shares: Shares; byClinic: Map<string, ClinicRevenue> }> {
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]
  const zone = tenant?.timezone || 'America/New_York'
  const parts = periodParts(periodQuery, zone, now)
  const groups = await db.select().from(revenueShareGroups).where(and(eq(revenueShareGroups.tenantId, tenantId), eq(revenueShareGroups.businessId, businessId)))
  const clinicRows = await db.select().from(clinics).where(and(eq(clinics.tenantId, tenantId), eq(clinics.businessId, businessId)))
  const snaps = await db.select().from(revenueSnapshots).where(and(
    eq(revenueSnapshots.tenantId, tenantId),
    eq(revenueSnapshots.businessId, businessId),
    eq(revenueSnapshots.period, parts.period),
  ))
  const byClinic = new Map<string, ClinicRevenue>()
  const shareGroups: ShareGroup[] = groups
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((group) => ({
      id: group.id,
      name: group.name,
      partnerLabel: group.partnerLabel,
      partnerPercent: group.partnerPercent,
      grossCents: 0,
      commissionCents: 0,
      mineCents: 0,
      partnerCents: 0,
      clinics: [],
    }))
  const ungroupedClinics: ShareClinic[] = []
  for (const clinic of clinicRows) {
    const rows = snaps.filter((row) => row.clinicId === clinic.id)
    if (!rows.length) continue
    const grossCents = rows.reduce((sum, row) => sum + row.grossCents, 0)
    const commissionCents = rows.reduce((sum, row) => sum + row.commissionCents, 0)
    const group = groups.find((item) => item.id === clinic.shareGroupId) ?? null
    const split = splitCommission(commissionCents, group?.partnerPercent ?? 0)
    const currency = rows[0]?.currency ?? 'USD'
    const line: ShareClinic = { clinicId: clinic.id, name: clinic.name, grossCents, commissionCents, mineCents: split.mine, partnerCents: split.partner, currency }
    byClinic.set(clinic.id, {
      grossCents, commissionCents, mineCents: split.mine, partnerCents: split.partner, currency,
      groupName: group?.name ?? null, partnerLabel: group?.partnerLabel ?? null, partnerPercent: group?.partnerPercent ?? 0,
    })
    const bucket = group ? shareGroups.find((item) => item.id === group.id) : null
    if (bucket) bucket.clinics.push(line)
    else ungroupedClinics.push(line)
  }
  for (const group of shareGroups) {
    group.grossCents = group.clinics.reduce((sum, row) => sum + row.grossCents, 0)
    group.commissionCents = group.clinics.reduce((sum, row) => sum + row.commissionCents, 0)
    group.mineCents = group.clinics.reduce((sum, row) => sum + row.mineCents, 0)
    group.partnerCents = group.clinics.reduce((sum, row) => sum + row.partnerCents, 0)
  }
  const ungrouped = {
    grossCents: ungroupedClinics.reduce((sum, row) => sum + row.grossCents, 0),
    commissionCents: ungroupedClinics.reduce((sum, row) => sum + row.commissionCents, 0),
    mineCents: ungroupedClinics.reduce((sum, row) => sum + row.mineCents, 0),
    partnerCents: ungroupedClinics.reduce((sum, row) => sum + row.partnerCents, 0),
    clinics: ungroupedClinics,
  }
  const everyone = [...shareGroups, { ...ungrouped, clinics: ungroupedClinics }]
  return {
    byClinic,
    shares: {
      period: parts.period,
      currentPeriod: parts.current,
      previousPeriod: parts.previous,
      groups: shareGroups,
      ungrouped,
      totals: {
        grossCents: everyone.reduce((sum, row) => sum + row.grossCents, 0),
        commissionCents: everyone.reduce((sum, row) => sum + row.commissionCents, 0),
        mineCents: everyone.reduce((sum, row) => sum + row.mineCents, 0),
        partnerCents: everyone.reduce((sum, row) => sum + row.partnerCents, 0),
      },
    },
  }
}
