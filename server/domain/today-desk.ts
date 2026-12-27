import { and, eq } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from '../db.ts'
import { id, sha256Hex } from '../lib.ts'
import { businesses, clients, deskStates, packages, payments, practiceSessions, tenants, textDrafts, watchItems } from '../schema.ts'
import { clinicBook } from './clinic-orders.ts'
import { loadQueue } from './queue.ts'
import { outreachBusiness } from './revenue.ts'

const OPEN = new Set(['scheduled', 'confirmed'])

async function practiceOf(db: Db, tenantId: string) {
  return (await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.kind, 'practice'))))[0] ?? null
}

async function hiddenKeys(db: Db, tenantId: string, now: Date) {
  const rows = await db.select().from(deskStates).where(eq(deskStates.tenantId, tenantId))
  return new Set(rows.filter((row) => row.state !== 'snoozed' || (row.snoozeUntil && row.snoozeUntil.getTime() > now.getTime())).map((row) => row.itemKey))
}

export async function setDeskState(db: Db, tenantId: string, itemKey: string, action: string, now = new Date()) {
  if (!itemKey || itemKey.length > 180) return { ok: false as const, error: 'bad_key' }
  if (action !== 'handled' && action !== 'dismiss' && action !== 'snooze' && action !== 'done') return { ok: false as const, error: 'bad_action' }
  const state = action === 'snooze' ? 'snoozed' : action === 'dismiss' ? 'dismissed' : 'done'
  const snoozeUntil = action === 'snooze' ? new Date(now.getTime() + 86400000) : null
  const existing = (await db.select().from(deskStates).where(and(eq(deskStates.tenantId, tenantId), eq(deskStates.itemKey, itemKey))))[0]
  if (existing) await db.update(deskStates).set({ state, snoozeUntil, updatedAt: now }).where(eq(deskStates.id, existing.id))
  else await db.insert(deskStates).values({ id: id(), tenantId, itemKey, state, snoozeUntil, updatedAt: now })
  return { ok: true as const }
}

export async function todayDesk(db: Db, tenantId: string, now = new Date()) {
  const practice = await practiceOf(db, tenantId)
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]
  const zone = tenant?.timezone ?? 'America/New_York'
  const hidden = await hiddenKeys(db, tenantId, now)
  const queue = await loadQueue(db, tenantId, now)
  const names = new Map((await db.select().from(clients).where(eq(clients.tenantId, tenantId))).map((row) => [row.id, row.name]))
  const sessions = practice
    ? await db.select().from(practiceSessions).where(and(eq(practiceSessions.tenantId, tenantId), eq(practiceSessions.businessId, practice.id)))
    : []
  const packs = practice
    ? await db.select().from(packages).where(and(eq(packages.tenantId, tenantId), eq(packages.businessId, practice.id)))
    : []
  const confirmations = sessions
    .filter((row) => row.status === 'scheduled' && row.startsAt.getTime() >= now.getTime() - 6 * 3600000)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((row) => ({
      id: row.id,
      clientId: row.clientId,
      name: names.get(row.clientId) ?? 'Session',
      startsAt: row.startsAt.toISOString(),
      when: DateTime.fromJSDate(row.startsAt, { zone }).toFormat('ccc h:mm a'),
      sessionType: row.sessionType,
      status: row.status,
      location: row.location,
    }))
  const renewals = packs
    .filter((row) => row.renewalStatus === 'active' && row.sessionsPurchased - row.sessionsUsed <= 2)
    .map((row) => ({
      packageId: row.id,
      clientId: row.clientId,
      name: names.get(row.clientId) ?? 'Client',
      left: row.sessionsPurchased - row.sessionsUsed,
      purchased: row.sessionsPurchased,
      sessionType: row.sessionType,
    }))
  const focus = [
    ...queue.cards.slice(0, 6).map((card) => ({
      key: `approval:${card.id}`,
      title: card.title,
      detail: card.businessName,
      href: '/approvals',
      kind: 'approval' as const,
    })),
    ...confirmations.map((row) => ({
      key: `session:${row.id}`,
      title: `Confirm ${row.name}`,
      detail: `${practice?.name ?? 'RVLTN Performance'} · ${row.when} · ${row.sessionType}`,
      href: `/clients/${row.clientId}`,
      kind: 'session' as const,
      sessionId: row.id,
    })),
    ...renewals.map((row) => ({
      key: `renewal:${row.packageId}`,
      title: `${row.name} has ${row.left} session${row.left === 1 ? '' : 's'} left`,
      detail: `${practice?.name ?? 'RVLTN Performance'} · ${row.sessionType} package`,
      href: `/clients/${row.clientId}`,
      kind: 'renewal' as const,
      clientId: row.clientId,
      packageId: row.packageId,
    })),
  ]
  const outreach = await outreachBusiness(db, tenantId)
  const replete = outreach ? await clinicBook(db, tenantId, outreach.id, now) : null
  const watchRows = outreach
    ? await db.select().from(watchItems).where(and(eq(watchItems.tenantId, tenantId), eq(watchItems.businessId, outreach.id)))
    : []
  const clinicFocus = (replete?.clinics ?? []).flatMap((clinic) => {
    if (clinic.status !== 'active') return []
    const age = clinic.lastTouchAt ? Math.floor((now.getTime() - clinic.lastTouchAt.getTime()) / 86400000) : null
    if (age != null && age < clinic.cadenceDays) return []
    return [{
      key: `clinic:${clinic.id}`,
      title: `${clinic.name} is due for a touch`,
      detail: outreach?.name ?? 'Replete RX',
      href: `/clinics/${clinic.id}`,
      kind: 'clinic' as const,
    }]
  })
  const watchFocus = watchRows.slice(0, 4).map((row) => ({
    key: `watch-item:${row.id}`,
    title: row.title,
    detail: `${outreach?.name ?? 'Replete RX'} · ${row.category ?? row.watch}`,
    href: '/watches',
    kind: 'watch' as const,
  }))
  const visibleFocus = [...focus, ...clinicFocus, ...watchFocus].filter((item) => !hidden.has(item.key))
  const month = DateTime.fromJSDate(now, { zone }).toFormat('yyyy-MM')
  const payRows = practice ? await db.select().from(payments).where(and(eq(payments.tenantId, tenantId), eq(payments.businessId, practice.id))) : []
  const paidThisMonth = payRows.filter((row) => (row.paidOn ?? '').startsWith(month)).reduce((sum, row) => sum + row.paidCents, 0)
  const packageSales = packs.filter((row) => (row.purchasedOn ?? '').startsWith(month)).reduce((sum, row) => sum + (row.priceCents ?? 0), 0)
  const travelPackages = packs.reduce((sum, row) => sum + row.travelFeeCents, 0)
  const travelSessions = sessions.reduce((sum, row) => sum + row.travelFeeCents, 0)
  const repleteMonth = replete
    ? replete.orders.filter((row) => (row.orderDate ?? '').startsWith(month)).reduce((sum, row) => sum + row.earnedCents, 0)
    : 0
  return {
    practiceName: practice?.name ?? 'RVLTN Performance',
    confirmations: confirmations.filter((row) => !hidden.has(`session:${row.id}`)),
    focus: visibleFocus,
    cards: {
      revenueCents: paidThisMonth,
      travelCents: travelPackages + travelSessions,
      sessions: sessions.filter((row) => OPEN.has(row.status) && row.startsAt.getTime() >= now.getTime()).length,
      renewals: renewals.length,
    },
    revenue: {
      practiceName: practice?.name ?? 'RVLTN Performance',
      paidCents: paidThisMonth,
      packageSalesCents: packageSales,
      payments: payRows.slice().sort((a, b) => (b.paidOn ?? '').localeCompare(a.paidOn ?? '')).slice(0, 12).map((row) => ({
        id: row.id, client: names.get(row.clientId) ?? 'Client', label: row.label, paidCents: row.paidCents, paidOn: row.paidOn,
      })),
      packages: packs.filter((row) => (row.purchasedOn ?? '').startsWith(month)).map((row) => ({
        id: row.id, client: names.get(row.clientId) ?? 'Client', sessionType: row.sessionType, priceCents: row.priceCents ?? 0, purchasedOn: row.purchasedOn,
      })),
      completedSessions: sessions.filter((row) => row.status === 'completed' && DateTime.fromJSDate(row.startsAt, { zone }).toFormat('yyyy-MM') === month).length,
    },
    replete: replete ? {
      name: outreach?.name ?? 'Replete RX',
      commissionCents: replete.overview.ytd.earnedCents,
      monthCommissionCents: repleteMonth,
    } : null,
    travel: {
      totalCents: travelPackages + travelSessions,
      packages: packs.filter((row) => row.travelFeeCents > 0).map((row) => ({ id: row.id, client: names.get(row.clientId) ?? 'Client', travelFeeCents: row.travelFeeCents, sessionType: row.sessionType })),
      sessions: sessions.filter((row) => row.travelFeeCents > 0).map((row) => ({ id: row.id, client: names.get(row.clientId) ?? 'Client', travelFeeCents: row.travelFeeCents, startsAt: row.startsAt.toISOString() })),
    },
    sessions: {
      upcoming: sessions.filter((row) => OPEN.has(row.status) && row.startsAt.getTime() >= now.getTime() - 3600000).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).slice(0, 12).map((row) => sessionView(row, names, zone)),
      recent: sessions.filter((row) => row.status === 'completed' || row.status === 'canceled' || row.status === 'no_show').sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime()).slice(0, 8).map((row) => sessionView(row, names, zone)),
    },
    renewals,
  }
}

function sessionView(row: typeof practiceSessions.$inferSelect, names: Map<string, string>, zone: string) {
  return {
    id: row.id,
    clientId: row.clientId,
    name: names.get(row.clientId) ?? 'Session',
    startsAt: row.startsAt.toISOString(),
    when: DateTime.fromJSDate(row.startsAt, { zone }).toFormat('ccc, LLL d · h:mm a'),
    sessionType: row.sessionType,
    status: row.status,
  }
}

export async function queueRenewalDraft(db: Db, tenantId: string, packageId: string) {
  const pack = (await db.select().from(packages).where(and(eq(packages.id, packageId), eq(packages.tenantId, tenantId))))[0]
  if (!pack) return { ok: false as const, error: 'not_found' }
  const client = (await db.select().from(clients).where(and(eq(clients.id, pack.clientId), eq(clients.tenantId, tenantId))))[0]
  if (!client) return { ok: false as const, error: 'not_found' }
  const practice = await practiceOf(db, tenantId)
  if (!practice || client.businessId !== practice.id) return { ok: false as const, error: 'wrong_business' }
  const text = `Your ${pack.sessionType} package is nearly finished. Want me to set up the next one?`
  const draftKey = `renewal_${id()}`
  await db.insert(textDrafts).values({
    id: id(), tenantId, businessId: client.businessId, draftKey, clientId: client.id,
    recipientMode: 'single', purpose: 'renewal', draftText: text, draftHash: sha256Hex(text), status: 'pending',
    expiresAt: new Date(Date.now() + 7 * 86400000), testMode: false,
  })
  return { ok: true as const, id: draftKey }
}
