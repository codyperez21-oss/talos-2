import { and, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { bots, businesses } from '../schema.ts'

export type Principal = {
  keyId: string
  tenantId: string
  botId: string | null
  botSlug: string | null
  scopes: string[]
  businessIds: string[] | null
  coordinator: boolean
}

export function isCoordinator(principal: Principal): boolean {
  return principal.coordinator || principal.scopes.includes('coordinator')
}

export function canBusiness(principal: Principal, businessId: string): boolean {
  if (isCoordinator(principal)) return true
  return principal.businessIds?.includes(businessId) ?? false
}

export async function visibleBusinesses(db: Db, principal: Principal) {
  const rows = await db.select().from(businesses).where(eq(businesses.tenantId, principal.tenantId))
  if (isCoordinator(principal)) return rows
  return rows.filter((row) => principal.businessIds?.includes(row.id))
}

export async function pickBusiness(db: Db, principal: Principal, kind: string, slug: unknown) {
  const rows = await visibleBusinesses(db, principal)
  if (typeof slug === 'string' && slug.trim()) {
    return rows.find((row) => row.slug === slug.trim()) ?? null
  }
  const matches = rows.filter((row) => row.kind === kind)
  return matches.length === 1 ? matches[0] : null
}

export async function botForBusiness(db: Db, tenantId: string, businessId: string): Promise<string | null> {
  const rows = await db.select().from(bots).where(and(eq(bots.tenantId, tenantId), eq(bots.businessId, businessId)))
  return rows.find((row) => !row.coordinator)?.slug ?? rows[0]?.slug ?? null
}

export async function coordinatorSlug(db: Db, tenantId: string): Promise<string | null> {
  const rows = await db.select().from(bots).where(and(eq(bots.tenantId, tenantId), eq(bots.coordinator, true)))
  return rows[0]?.slug ?? null
}

export async function touchBot(db: Db, tenantId: string, slug: string | null, kind: 'activity' | 'report'): Promise<void> {
  if (!slug) return
  const now = new Date()
  await db.update(bots).set(kind === 'report'
    ? { lastActivityAt: now, lastReportAt: now }
    : { lastActivityAt: now }).where(and(eq(bots.tenantId, tenantId), eq(bots.slug, slug)))
}
