import { and, desc, eq, gte, lte } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { Db } from '../db.ts'
import { quoteForDay } from '../../shared/quote.ts'
import { civilDate, greetingFor, iso } from '../lib.ts'
import {
  actionItems, bots, briefs, briefDismissals, businesses, clientNotes, clients, clinics,
  clinicTouchpoints, documents, gatewayStatus, leads, nidoItems, nidoLog, packages, payments, practiceSessions,
  quotes, tenants, tradingSnapshots, users, watchBriefs, watchItems, weeklyReports,
} from '../schema.ts'
import { loadQueue } from './queue.ts'
import { clinicBook } from './clinic-orders.ts'
import { channelStory, numericMetrics, socialStory } from './numbers-story.ts'
import { revenueBoard } from './revenue.ts'
import { secretIsSet } from './records.ts'

export async function todayPayload(db: Db, userId: string, tenantId: string, now = new Date()) {
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]
  const user = (await db.select().from(users).where(eq(users.id, userId)))[0]
  const zone = tenant.timezone
  const queue = await loadQueue(db, tenantId, now)
  const quoteRows = await db.select().from(quotes).where(and(eq(quotes.tenantId, tenantId), eq(quotes.active, true))).orderBy(quotes.id)
  const quote = quoteForDay(quoteRows, civilDate(now, zone))
  const briefRows = await db.select().from(briefs).where(and(eq(briefs.tenantId, tenantId), eq(briefs.kind, 'morning'), eq(briefs.briefDate, civilDate(now, zone))))
  const brief = briefRows[0]
  const dismissed = brief ? (await db.select().from(briefDismissals).where(and(eq(briefDismissals.briefId, brief.id), eq(briefDismissals.userId, userId))))[0] : null
  const start = DateTime.fromJSDate(now, { zone }).startOf('day').toJSDate()
  const end = DateTime.fromJSDate(now, { zone }).endOf('day').toJSDate()
  const sessions = await db.select().from(practiceSessions).where(and(eq(practiceSessions.tenantId, tenantId), gte(practiceSessions.startsAt, start), lte(practiceSessions.startsAt, end)))
  const clientRows = await db.select().from(clients).where(eq(clients.tenantId, tenantId))
  const names = new Map(clientRows.map((row) => [row.id, row.name]))
  const bizRows = await db.select().from(businesses).where(eq(businesses.tenantId, tenantId))
  const pulse = []
  for (const biz of bizRows.sort((a, b) => a.sortOrder - b.sortOrder)) {
    if (biz.kind === 'practice') {
      const active = clientRows.filter((row) => row.businessId === biz.id && row.status === 'active').length
      const weekStart = DateTime.fromJSDate(now, { zone }).startOf('week').toJSDate()
      const weekSessions = (await db.select().from(practiceSessions).where(and(eq(practiceSessions.businessId, biz.id), gte(practiceSessions.startsAt, weekStart))))
      pulse.push({ businessId: biz.id, name: biz.name, glyph: biz.glyph, hue: biz.hue, slug: biz.slug, primary: String(active), primaryLabel: 'Active clients', secondary: `${weekSessions.filter((row) => row.status === 'completed').length} completed · ${weekSessions.filter((row) => row.status === 'scheduled' || row.status === 'confirmed').length} scheduled` })
    } else if (biz.kind === 'outreach') {
      const leadRows = await db.select().from(leads).where(eq(leads.businessId, biz.id))
      pulse.push({ businessId: biz.id, name: biz.name, glyph: biz.glyph, hue: biz.hue, slug: biz.slug, primary: String(leadRows.length), primaryLabel: 'Clinics in motion', secondary: `${leadRows.filter((row) => row.status === 'hot_opportunity' || row.status === 'call_ready').length} hot` })
    }
  }
  const gateway = (await db.select().from(gatewayStatus).where(eq(gatewayStatus.tenantId, tenantId)))[0]
  const mode = await secretIsSet(db, tenantId, 'sms_password')
  return {
    greeting: greetingFor(now, zone),
    displayName: user.displayName,
    productName: tenant.productName,
    dateLabel: DateTime.fromJSDate(now, { zone }).toFormat('cccc, d LLLL'),
    quote: quote ? { text: quote.body, tone: quote.tone, attribution: quote.attribution } : null,
    brief: brief && !dismissed ? { id: brief.id, body: brief.body } : null,
    badge: queue.badge,
    preview: queue.cards.slice(0, 4),
    timeline: sessions.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).map((row) => ({
      id: row.id, time: DateTime.fromJSDate(row.startsAt, { zone }).toFormat('h:mm a'), name: names.get(row.clientId) ?? 'Session',
      type: row.sessionType, status: row.status, location: row.location,
    })),
    pulse,
    gateway: {
      mode: gateway?.mode ?? (mode ? 'cloud' : 'stub'),
      server: gateway?.serverStatus ?? (mode ? 'unknown' : 'pass'),
      device: gateway?.deviceStatus ?? (mode ? 'unknown' : 'demo'),
      detail: gateway?.detail ?? (mode ? 'Not checked yet.' : 'Demo gateway. No phone is connected.'),
      lastSeen: iso(gateway?.lastSeen ?? null),
    },
  }
}

export async function clientList(db: Db, tenantId: string, businessId: string) {
  const rows = await db.select().from(clients).where(and(eq(clients.tenantId, tenantId), eq(clients.businessId, businessId)))
  const packs = await db.select().from(packages).where(eq(packages.businessId, businessId))
  const sessions = await db.select().from(practiceSessions).where(eq(practiceSessions.businessId, businessId))
  const owed = await db.select().from(payments).where(eq(payments.businessId, businessId))
  return rows.map((client) => {
    const active = packs.find((row) => row.clientId === client.id && row.renewalStatus === 'active')
    const done = sessions.filter((row) => row.clientId === client.id && row.status === 'completed')
    const last = done.sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0]
    const due = owed.filter((row) => row.clientId === client.id).reduce((sum, row) => sum + Math.max(0, row.amountCents - row.paidCents), 0)
    return {
      id: client.id, name: client.name, status: client.status, clientType: client.clientType, billingMode: client.billingMode,
      phone: client.phone, email: client.email,
      package: active ? { purchased: active.sessionsPurchased, used: active.sessionsUsed, left: active.sessionsPurchased - active.sessionsUsed, sessionType: active.sessionType } : null,
      completed: done.length, lastSession: last ? last.startsAt.toISOString() : null, owedCents: due,
    }
  }).sort((a, b) => a.name.localeCompare(b.name))
}

export async function clientDetail(db: Db, tenantId: string, clientId: string) {
  const client = (await db.select().from(clients).where(and(eq(clients.id, clientId), eq(clients.tenantId, tenantId))))[0]
  if (!client) return null
  const notes = await db.select().from(clientNotes).where(eq(clientNotes.clientId, clientId)).orderBy(desc(clientNotes.createdAt))
  const packs = await db.select().from(packages).where(eq(packages.clientId, clientId))
  const sessions = await db.select().from(practiceSessions).where(eq(practiceSessions.clientId, clientId)).orderBy(desc(practiceSessions.startsAt))
  const owed = await db.select().from(payments).where(eq(payments.clientId, clientId))
  const docs = await db.select().from(documents).where(and(eq(documents.tenantId, tenantId), eq(documents.ownerId, clientId)))
  const business = (await db.select().from(businesses).where(eq(businesses.id, client.businessId)))[0]
  return {
    client: { ...client, createdAt: client.createdAt.toISOString(), updatedAt: client.updatedAt.toISOString() },
    rates: business?.config ?? {},
    notes: notes.map((row) => ({ id: row.id, body: row.body, createdAt: row.createdAt.toISOString() })),
    packages: packs.map((row) => ({ ...row, left: row.sessionsPurchased - row.sessionsUsed })),
    sessions: sessions.map((row) => ({ ...row, startsAt: row.startsAt.toISOString(), endsAt: iso(row.endsAt) })),
    payments: owed.map((row) => ({ ...row, owedCents: row.amountCents - row.paidCents })),
    documents: docs.map((row) => ({
      id: row.id, bucket: row.bucket, category: row.category, fileName: row.fileName, mime: row.mime, byteSize: row.byteSize, createdAt: row.createdAt.toISOString(),
    })),
  }
}

export async function weeklyPayload(db: Db, tenantId: string, week: string | null, now = new Date()) {
  const tenant = (await db.select().from(tenants).where(eq(tenants.id, tenantId)))[0]
  const reports = await db.select().from(weeklyReports).where(and(eq(weeklyReports.tenantId, tenantId), eq(weeklyReports.testMode, false)))
  const weeks = [...new Set(reports.map((row) => row.weekOf))].sort().reverse()
  const weekOf = week && weeks.includes(week) ? week : weeks[0] ?? DateTime.fromJSDate(now, { zone: tenant.timezone }).startOf('week').toISODate()
  const botsExpected = await db.select().from(bots).where(eq(bots.tenantId, tenantId))
  const items = await db.select().from(actionItems).where(and(eq(actionItems.tenantId, tenantId), eq(actionItems.weekOf, weekOf ?? '')))
  const deadline = DateTime.fromISO(weekOf ?? '', { zone: tenant.timezone }).plus({ days: tenant.weeklyDeadlineDow - 1 }).set({ hour: tenant.weeklyDeadlineHour, minute: 0 })
  const passed = DateTime.fromJSDate(now, { zone: tenant.timezone }) > deadline
  const forWeek = reports.filter((row) => row.weekOf === weekOf)
  const cards = botsExpected.filter((bot) => bot.expectsWeekly || bot.coordinator || forWeek.some((row) => row.botSlug === bot.slug)).map((bot) => {
    const report = forWeek.find((row) => row.botSlug === bot.slug)
    return {
      slug: bot.slug, name: bot.displayName, glyph: bot.glyph, hue: bot.hue, epithet: bot.epithet, role: bot.roleLabel,
      coordinator: bot.coordinator, missing: !report, title: report?.title ?? '', summary: report?.summary ?? '',
      metrics: numericMetrics(report?.metrics), prev: numericMetrics(report?.prevMetrics), series: report?.series ?? [],
      links: report?.links ?? [], upcoming: report?.upcoming ?? [],
      items: items.filter((item) => item.sourceBot === bot.slug).map((item) => ({
        id: item.id, text: item.text, kind: item.kind, decision: item.decision, status: item.status, statusNote: item.statusNote, options: item.options,
      })),
    }
  })
  return { weekOf, weeks, deadlinePassed: passed, deadlineLabel: deadline.toFormat('ccc h:mm a'), reports: cards }
}

export async function numbersPayload(db: Db, tenantId: string, now = new Date(), period?: string | null) {
  const bizRows = await db.select().from(businesses).where(eq(businesses.tenantId, tenantId))
  const reports = await db.select().from(weeklyReports).where(eq(weeklyReports.tenantId, tenantId))
  const cards = []
  for (const biz of bizRows.sort((a, b) => a.sortOrder - b.sortOrder)) {
    const metrics: { label: string; value: number; unit?: string; prev?: number; points?: { date: string; value: number }[] }[] = []
    if (biz.kind === 'practice') {
      const clientRows = await db.select().from(clients).where(eq(clients.businessId, biz.id))
      const packs = await db.select().from(packages).where(eq(packages.businessId, biz.id))
      const month = new Date().toISOString().slice(0, 7)
      const revenue = packs.filter((row) => (row.purchasedOn ?? '').startsWith(month)).reduce((sum, row) => sum + (row.priceCents ?? 0) + row.travelFeeCents, 0)
      metrics.push({ label: 'Active clients', value: clientRows.filter((row) => row.status === 'active').length })
      metrics.push({ label: 'Revenue this month', value: Math.round(revenue / 100), unit: 'usd' })
    }
    if (biz.kind === 'outreach') {
      const leadRows = await db.select().from(leads).where(eq(leads.businessId, biz.id))
      const clinicRows = await db.select().from(clinics).where(eq(clinics.businessId, biz.id))
      metrics.push({ label: 'Leads', value: leadRows.length })
      metrics.push({ label: 'Relationship clinics', value: clinicRows.filter((row) => row.status === 'active').length })
    }
    const related = reports.filter((row) => row.businessId === biz.id).sort((a, b) => a.weekOf.localeCompare(b.weekOf))
    const latest = related[related.length - 1]
    if (latest) {
      for (const [label, value] of Object.entries(numericMetrics(latest.metrics))) {
        if (['watch_hours_365d', 'shorts_views_90d'].includes(label.toLowerCase())) continue
        const points = related.map((row) => ({ date: row.weekOf, value: numericMetrics(row.metrics)[label] ?? 0 }))
        const previous = numericMetrics(latest.prevMetrics)[label]
        metrics.push({ label, value, prev: previous, points })
      }
    }
    if (!metrics.length && !latest && (biz.kind === 'trading' || biz.kind === 'venture')) continue
    cards.push({
      id: biz.id, slug: biz.slug, name: biz.name, glyph: biz.glyph, hue: biz.hue, kind: biz.kind, metrics,
      channel: channelStory(biz, latest?.metrics),
      social: socialStory(biz, latest?.metrics),
    })
  }
  const outreach = bizRows.filter((biz) => biz.kind === 'outreach').sort((a, b) => a.sortOrder - b.sortOrder)[0]
  const shares = outreach ? (await revenueBoard(db, tenantId, outreach.id, now, period)).shares : null
  const book = outreach ? await clinicBook(db, tenantId, outreach.id, now) : null
  return {
    businesses: cards,
    shares,
    clinicTotals: book ? { overview: book.overview, partnerPayouts: book.partnerPayouts } : null,
  }
}

export async function tradingPayload(db: Db, tenantId: string, now = new Date()) {
  const biz = (await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.kind, 'trading'))))[0]
  if (!biz) return { plans: [], updatedAt: null, stale: false, paper: true }
  const snap = (await db.select().from(tradingSnapshots).where(eq(tradingSnapshots.businessId, biz.id)))[0]
  const local = DateTime.fromJSDate(now, { zone: 'America/New_York' })
  const market = local.weekday <= 5 && local.hour * 60 + local.minute >= 9 * 60 + 30 && local.hour < 16
  const stale = Boolean(market && snap && now.getTime() - snap.updatedAt.getTime() > 30 * 60 * 1000)
  return { paper: true, business: { name: biz.name, glyph: biz.glyph, hue: biz.hue }, updatedAt: snap ? snap.updatedAt.toISOString() : null, stale, ...(snap?.payload ?? { plans: [] }) }
}

export async function nidoPayload(db: Db, tenantId: string) {
  const biz = (await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.kind, 'venture'))))[0]
  if (!biz) return null
  const items = await db.select().from(nidoItems).where(eq(nidoItems.businessId, biz.id))
  const log = await db.select().from(nidoLog).where(eq(nidoLog.businessId, biz.id)).orderBy(desc(nidoLog.happenedOn))
  const groups = new Map<string, typeof items>()
  for (const item of items.sort((a, b) => a.sortOrder - b.sortOrder)) {
    const list = groups.get(item.category) ?? []
    list.push(item)
    groups.set(item.category, list)
  }
  return {
    name: biz.name, glyph: biz.glyph, hue: biz.hue, phase: biz.config.phase ?? 'deal_formation',
    categories: [...groups.entries()].map(([category, rows]) => ({ category, items: rows.map((row) => ({ id: row.id, text: row.text, status: row.status })) })),
    log: log.map((row) => ({ id: row.id, category: row.category, date: row.happenedOn, contact: row.contact, notes: row.notes })),
  }
}

export async function botCards(db: Db, tenantId: string, now = new Date()) {
  const rows = await db.select().from(bots).where(eq(bots.tenantId, tenantId)).orderBy(bots.sortOrder)
  const reports = await db.select().from(weeklyReports).where(eq(weeklyReports.tenantId, tenantId))
  return rows.map((bot) => {
    const latest = reports.filter((row) => row.botSlug === bot.slug).sort((a, b) => b.weekOf.localeCompare(a.weekOf))[0]
    const activity = bot.lastActivityAt
    const age = activity ? now.getTime() - activity.getTime() : null
    const health = age == null ? 'quiet' : age < 8 * 24 * 60 * 60 * 1000 ? 'steady' : 'quiet'
    return {
      slug: bot.slug, name: bot.displayName, epithet: bot.epithet, glyph: bot.glyph, hue: bot.hue, role: bot.roleLabel,
      coordinator: bot.coordinator, health, lastActivityAt: activity?.toISOString() ?? null, lastReportAt: bot.lastReportAt?.toISOString() ?? null,
      lastReport: latest ? { weekOf: latest.weekOf, title: latest.title, summary: latest.summary } : null,
    }
  })
}

export async function clinicBoard(db: Db, tenantId: string, businessId: string, now = new Date(), period?: string | null) {
  const book = await clinicBook(db, tenantId, businessId, now)
  const touches = await db.select().from(clinicTouchpoints).where(eq(clinicTouchpoints.tenantId, tenantId))
  const revenue = await revenueBoard(db, tenantId, businessId, now, period)
  const year = String(now.getFullYear())
  const ytd = book.orders.filter((row) => (row.orderDate ?? '').startsWith(year))
  return {
    clinics: book.clinics.map((clinic) => {
      const history = touches.filter((row) => row.clinicId === clinic.id).sort((a, b) => b.happenedOn.localeCompare(a.happenedOn))
      const last = clinic.lastTouchAt
      const age = last ? Math.floor((now.getTime() - last.getTime()) / 86400000) : null
      return {
        ...clinic,
        lastTouchAt: iso(last),
        ageDays: age,
        overdue: age != null && age >= clinic.cadenceDays,
        touchpoints: history.slice(0, 8),
        lastTouch: history[0]?.happenedOn ?? null,
        revenue: revenue.byClinic.get(clinic.id) ?? null,
      }
    }).sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active')),
    commissions: {
      earned: ytd.reduce((sum, row) => sum + row.earnedCents, 0),
      paid: ytd.reduce((sum, row) => sum + row.paidCents, 0),
      pending: ytd.reduce((sum, row) => sum + row.pendingCents, 0),
      orders: ytd.length,
    },
    shares: revenue.shares,
    overview: book.overview,
    partnerPayouts: book.partnerPayouts,
  }
}

export async function watchPayload(db: Db, tenantId: string, businessId: string, watch: string) {
  const brief = (await db.select().from(watchBriefs).where(and(eq(watchBriefs.tenantId, tenantId), eq(watchBriefs.businessId, businessId), eq(watchBriefs.watch, watch))).orderBy(desc(watchBriefs.weekOf)))[0]
  const items = await db.select().from(watchItems).where(and(eq(watchItems.tenantId, tenantId), eq(watchItems.businessId, businessId), eq(watchItems.watch, watch)))
  return {
    brief: brief ? { id: brief.id, weekOf: brief.weekOf, text: brief.briefText, actions: brief.actions } : null,
    items: items.map((row) => ({ id: row.id, category: row.category, title: row.title, summary: row.summary, sourceUrl: row.sourceUrl, foundDate: row.foundDate })),
  }
}
