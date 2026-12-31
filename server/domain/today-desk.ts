import { and, eq } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from '../db.ts'
import { civilDate, id, sha256Hex } from '../lib.ts'
import { businesses, clients, deskStates, packages, practiceSessions, tenants, textDrafts, watchItems } from '../schema.ts'
import { clinicBook } from './clinic-orders.ts'
import { loadQueue } from './queue.ts'
import { practiceRevenue } from './practice-revenue.ts'
import { outreachBusiness } from './revenue.ts'
import { etDate } from './session-texts.ts'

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

function sessionCard(row: typeof practiceSessions.$inferSelect, names: Map<string, string>, zone: string) {
  return {
    id: row.id,
    clientId: row.clientId,
    name: names.get(row.clientId) ?? 'Session',
    startsAt: row.startsAt.toISOString(),
    when: DateTime.fromJSDate(row.startsAt, { zone }).toFormat('ccc h:mm a'),
    sessionType: row.sessionType,
    status: row.status,
    location: row.location,
    confirmationReply: row.confirmationReply,
    confirmationRescheduleNote: row.confirmationRescheduleNote,
    past: row.startsAt.getTime() < Date.now(),
  }
}

export async function todayDesk(db: Db, tenantId: string, now = new Date()) {
  const practice = await practiceOf(db, tenantId)
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]
  const zone = tenant?.timezone ?? 'America/New_York'
  const hidden = await hiddenKeys(db, tenantId, now)
  const queue = await loadQueue(db, tenantId, now)
  const clientRows = await db.select().from(clients).where(eq(clients.tenantId, tenantId))
  const names = new Map(clientRows.map((row) => [row.id, row.name]))
  const phones = new Map(clientRows.map((row) => [row.id, row.phone]))
  const sessions = practice
    ? await db.select().from(practiceSessions).where(and(eq(practiceSessions.tenantId, tenantId), eq(practiceSessions.businessId, practice.id)))
    : []
  const packs = practice
    ? await db.select().from(packages).where(and(eq(packages.tenantId, tenantId), eq(packages.businessId, practice.id)))
    : []
  const drafts = await db.select().from(textDrafts).where(eq(textDrafts.tenantId, tenantId))
  const today = civilDate(now, zone)
  const yesterday = DateTime.fromJSDate(now, { zone }).minus({ days: 1 }).toISODate() ?? ''
  const tomorrow = DateTime.fromJSDate(now, { zone }).plus({ days: 1 }).toISODate() ?? ''
  const confirmations = sessions
    .filter((row) => row.status === 'scheduled' && row.startsAt.getTime() >= now.getTime() - 6 * 3600000)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((row) => sessionCard(row, names, zone))
  const completions = sessions
    .filter((row) => OPEN.has(row.status) && row.startsAt.getTime() < now.getTime())
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((row) => ({
      ...sessionCard(row, names, zone),
      title: `Did ${names.get(row.clientId) ?? 'the client'}'s ${DateTime.fromJSDate(row.startsAt, { zone }).toFormat('h:mm a')} session happen?`,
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
  const renewalDue = renewals.filter((row) => row.left <= 0)
  const missingNotes = sessions
    .filter((row) => row.status === 'completed' && !row.notesSubmittedAt && (row.notesDelivery === 'pending' || row.notesDelivery === 'failed'))
    .map((row) => ({
      key: `notes:${row.id}`,
      title: `Notes missing for ${names.get(row.clientId) ?? 'Client'}, ${etDate(row.startsAt, zone)}`,
      detail: `${practice?.name ?? 'RVLTN Performance'} · ${row.sessionType}`,
      href: `/clients/${row.clientId}`,
      kind: 'notes' as const,
      sessionId: row.id,
      clientId: row.clientId,
      clientName: names.get(row.clientId) ?? 'Client',
    }))
  const noPhoneDayAfter = sessions
    .filter((row) => row.status === 'completed' && etDate(row.startsAt, zone) === yesterday && !phones.get(row.clientId))
    .map((row) => ({
      key: `nophone-dayafter:${row.id}`,
      title: `${names.get(row.clientId) ?? 'Client'} has no phone for the day-after check-in`,
      detail: practice?.name ?? 'RVLTN Performance',
      href: `/clients/${row.clientId}`,
      kind: 'nophone' as const,
      clientId: row.clientId,
    }))
  const noPhoneConfirm = sessions
    .filter((row) => OPEN.has(row.status) && (etDate(row.startsAt, zone) === tomorrow || etDate(row.startsAt, zone) === today) && !phones.get(row.clientId))
    .map((row) => ({
      key: `nophone-confirm:${row.id}`,
      title: `${names.get(row.clientId) ?? 'Client'} has no phone for the confirmation text`,
      detail: practice?.name ?? 'RVLTN Performance',
      href: `/clients/${row.clientId}`,
      kind: 'nophone' as const,
      clientId: row.clientId,
    }))
  const followUps = sessions.flatMap((row) => {
    const draft = drafts.find((item) => item.draftKey === `confirm-${row.id}`)
    if (!draft) return []
    const changed = row.status === 'canceled' || row.status === 'no_show'
    if (!changed) return []
    if (draft.status === 'pending' || draft.status === 'withdrawn') return []
    return [{
      key: `confirm-follow:${row.id}`,
      title: `${names.get(row.clientId) ?? 'Client'}'s confirmation needs a follow-up`,
      detail: 'The session changed after the confirmation text was approved or sent.',
      href: `/clients/${row.clientId}`,
      kind: 'followup' as const,
      clientId: row.clientId,
      sessionId: row.id,
    }]
  })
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
      title: row.left <= 0 ? `Did ${row.name} renew?` : `${row.name} has ${row.left} session${row.left === 1 ? '' : 's'} left`,
      detail: `${practice?.name ?? 'RVLTN Performance'} · ${row.sessionType} package`,
      href: `/clients/${row.clientId}`,
      kind: 'renewal' as const,
      clientId: row.clientId,
      packageId: row.packageId,
    })),
    ...missingNotes,
    ...noPhoneDayAfter,
    ...noPhoneConfirm,
    ...followUps,
  ]
  const outreach = await outreachBusiness(db, tenantId)
  const replete = outreach ? await clinicBook(db, tenantId, outreach.id, now) : null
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
  const watchRows = outreach
    ? await db.select().from(watchItems).where(and(eq(watchItems.tenantId, tenantId), eq(watchItems.businessId, outreach.id)))
    : []
  const watchFocus = watchRows.slice(0, 4).map((row) => ({
    key: `watch-item:${row.id}`,
    title: row.title,
    detail: `${outreach?.name ?? 'Replete RX'} · ${row.category ?? row.watch}`,
    href: '/watches',
    kind: 'watch' as const,
  }))
  const visibleFocus = [...focus, ...clinicFocus, ...watchFocus].filter((item) => !hidden.has(item.key))
  const board = await practiceRevenue(db, tenantId, now, 'this')
  const rvltn = board.rvltn
  const month = board.currentPeriod
  const repleteMonth = replete
    ? replete.orders.filter((row) => (row.orderDate ?? '').startsWith(month)).reduce((sum, row) => sum + row.earnedCents, 0)
    : 0
  return {
    practiceName: practice?.name ?? 'RVLTN Performance',
    confirmations: confirmations.filter((row) => !hidden.has(`session:${row.id}`)),
    completions: completions.filter((row) => !hidden.has(`complete:${row.id}`)),
    focus: visibleFocus,
    cards: {
      revenueCents: rvltn?.salesCents ?? 0,
      travelCents: rvltn?.travelCents ?? 0,
      sessions: sessions.filter((row) => OPEN.has(row.status) && row.startsAt.getTime() >= now.getTime()).length,
      renewals: renewals.length,
    },
    revenue: {
      practiceName: practice?.name ?? 'RVLTN Performance',
      salesCents: rvltn?.salesCents ?? 0,
      paidCents: rvltn?.collectedCents ?? 0,
      packageSalesCents: rvltn?.packageSalesCents ?? 0,
      travelCents: rvltn?.travelCents ?? 0,
      unknownPriceCount: rvltn?.unknownPriceCount ?? 0,
      payments: (rvltn?.payments ?? []).slice(0, 12).map((row) => ({
        id: row.id, client: row.client, label: row.label, paidCents: row.paidCents, paidOn: row.paidOn,
      })),
      packages: (rvltn?.packages ?? []).map((row) => ({
        id: row.id, client: row.client, sessionType: row.sessionType, priceCents: row.priceCents, purchasedOn: row.purchasedOn,
      })),
      completedSessions: rvltn?.completedSessions ?? 0,
    },
    replete: replete ? {
      name: outreach?.name ?? 'Replete RX',
      commissionCents: replete.overview.ytd.earnedCents,
      monthCommissionCents: repleteMonth,
    } : null,
    travel: {
      totalCents: rvltn?.travelCents ?? 0,
      packages: packs.filter((row) => (rvltn?.packages ?? []).some((pack) => pack.id === row.id) && row.travelFeeCents > 0).map((row) => ({ id: row.id, client: names.get(row.clientId) ?? 'Client', travelFeeCents: row.travelFeeCents, sessionType: row.sessionType })),
      sessions: sessions.filter((row) => (rvltn?.travel ?? []).some((item) => item.id === `session:${row.id}`)).map((row) => ({ id: row.id, client: names.get(row.clientId) ?? 'Client', travelFeeCents: row.travelFeeCents, startsAt: row.startsAt.toISOString() })),
    },
    sessions: {
      upcoming: sessions.filter((row) => OPEN.has(row.status) && row.startsAt.getTime() >= now.getTime() - 3600000).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).slice(0, 12).map((row) => sessionView(row, names, zone)),
      recent: sessions.filter((row) => row.status === 'completed' || row.status === 'canceled' || row.status === 'no_show').sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime()).slice(0, 8).map((row) => sessionView(row, names, zone)),
    },
    renewals,
    renewalDue,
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
    location: row.location,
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

export async function confirmRenewal(db: Db, tenantId: string, packageId: string, input: { sessions?: unknown; priceCents?: unknown; travelFeeCents?: unknown }, now = new Date()) {
  const pack = (await db.select().from(packages).where(and(eq(packages.id, packageId), eq(packages.tenantId, tenantId))))[0]
  if (!pack) return { ok: false as const, error: 'not_found' }
  const sessions = Number(input.sessions)
  if (!Number.isInteger(sessions) || sessions < 1) return { ok: false as const, error: 'bad_sessions' }
  const price = input.priceCents == null || input.priceCents === '' ? null : Number(input.priceCents)
  if (price != null && (!Number.isFinite(price) || price < 0)) return { ok: false as const, error: 'bad_price' }
  const travel = Number(input.travelFeeCents ?? 0)
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]
  const zone = tenant?.timezone ?? 'America/New_York'
  await db.update(packages).set({ renewalStatus: 'archived' }).where(eq(packages.id, pack.id))
  const nextId = id()
  await db.insert(packages).values({
    id: nextId, tenantId, businessId: pack.businessId, clientId: pack.clientId,
    sessionType: pack.sessionType, sessionsPurchased: sessions, sessionsUsed: 0,
    priceCents: price == null ? null : Math.round(price), travelFeeCents: Number.isInteger(travel) && travel > 0 ? travel : 0,
    purchasedOn: civilDate(now, zone), renewalStatus: 'active',
  })
  return { ok: true as const, id: nextId }
}
