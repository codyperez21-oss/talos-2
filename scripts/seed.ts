import { and, eq } from 'drizzle-orm'
import { writeFileSync } from 'node:fs'
import { DateTime } from 'luxon'
import type { Db } from '../server/db'
import { getDatabase, migrate } from '../server/db'
import { id, isDemoBuild, isProd, mintApiKey, sha256Hex } from '../server/lib'
import {
  actionItems, apiKeys, appointmentProposals, blockedAddresses, botMessages, bots, briefs, businesses,
  clientNotes, clients, clinicTouchpoints, clinics, commissionOrderItems, commissionOrders, draftRecipients, gatewayStatus,
  leadEvents, leads, nidoItems, nidoLog, packages, payments, practiceSessions, quotes, smsLedger, socialBatches,
  socialItems, tenants, textDrafts, tradingSnapshots, users, watchBriefs, watchItems, weeklyReports,
  outreachBatches, outreachDrafts, partnerPayouts, revenueShareGroups, revenueSnapshots,
} from '../server/schema'
import type { WeeklyMetric } from '../server/schema'

const EMAIL = 'cody@example.com'

const QUOTE_LINES = [
  { body: 'We suffer more often in imagination than in reality.', tone: 'calm', attribution: 'Seneca' },
  { body: 'No longer talk at all about the kind of man that a good man ought to be, but be such.', tone: 'focus', attribution: 'Marcus Aurelius' },
  { body: 'That which is an obstacle on the road helps us on this road.', tone: 'motivate', attribution: 'Marcus Aurelius' },
  { body: 'Men are disturbed not by things, but by the views which they take of them.', tone: 'calm', attribution: 'Epictetus' },
  { body: 'While thou livest, while it is in thy power, be good.', tone: 'motivate', attribution: 'Marcus Aurelius' },
]

const BUSINESS_COPY = [
  { slug: 'rvltn', epithet: 'Clients and sessions', deityName: 'Practice' },
  { slug: 'replete', epithet: 'Clinics and outreach', deityName: 'Clinics' },
  { slug: 'social', epithet: 'Public posts', deityName: 'Social' },
  { slug: 'docket', epithet: 'The channel', deityName: 'Channel' },
  { slug: 'tyche', epithet: 'Paper only', deityName: 'Trading' },
  { slug: 'nido', epithet: 'A project, still forming', deityName: 'Project' },
]

const BOT_COPY = [
  { slug: 'hermes', name: 'Coordinator', epithet: 'Routes the day' },
  { slug: 'chiron', name: 'Practice', epithet: 'Clients and sessions' },
  { slug: 'apollo', name: 'Clinics', epithet: 'Clinics and outreach' },
  { slug: 'pheme', name: 'Social', epithet: 'Public posts' },
  { slug: 'endeavour', name: 'Channel', epithet: 'The channel' },
  { slug: 'tyche', name: 'Trading', epithet: 'Paper only' },
]

async function insertQuotes(db: Db, tenantId: string) {
  await db.insert(quotes).values(QUOTE_LINES.map((row) => ({
    id: sha256Hex(`quote:${row.body}`).slice(0, 32),
    tenantId,
    body: row.body,
    tone: row.tone,
    attribution: row.attribution,
    active: true,
  })))
}

async function refreshDemoCopy(db: Db, tenantId: string) {
  await db.update(tenants).set({ name: 'Talos', tagline: 'Private command center' }).where(eq(tenants.id, tenantId))
  await db.delete(quotes).where(eq(quotes.tenantId, tenantId))
  await insertQuotes(db, tenantId)
  for (const row of BUSINESS_COPY) {
    await db.update(businesses).set({ epithet: row.epithet, deityName: row.deityName }).where(and(eq(businesses.tenantId, tenantId), eq(businesses.slug, row.slug)))
  }
  for (const row of BOT_COPY) {
    await db.update(bots).set({ displayName: row.name, epithet: row.epithet }).where(and(eq(bots.tenantId, tenantId), eq(bots.slug, row.slug)))
  }
  await ensureDemoClinicOrders(db, tenantId)
  await ensureDemoNumberStories(db, tenantId)
}

export async function seed(db: Db): Promise<{ created: boolean }> {
  if (isProd() && !isDemoBuild() && process.env.SEED_CONFIRM !== 'yes') {
    throw new Error('Refusing to seed a production database without SEED_CONFIRM=yes')
  }
  const existing = (await db.select().from(users).where(eq(users.email, EMAIL)))[0]
  if (existing) {
    if (isDemoBuild()) await refreshDemoCopy(db, existing.tenantId)
    return { created: false }
  }

  const now = DateTime.now().setZone('America/New_York')
  const weekOf = now.startOf('week').toISODate() ?? '2026-12-14'
  const prevWeek = now.startOf('week').minus({ weeks: 1 }).toISODate() ?? '2026-12-07'
  const tenantId = id()
  await db.insert(tenants).values({
    id: tenantId, name: 'Talos', productName: 'Talos', tagline: 'Private command center',
    timezone: 'America/New_York', quietStart: 8, quietEnd: 21, undoMs: 8000,
  })
  const userId = id()
  await db.insert(users).values({
    id: userId, tenantId, email: EMAIL, displayName: 'Cody Perez', phoneE164: '+15555550199', role: 'owner',
  })

  const practiceId = id()
  const outreachId = id()
  const socialId = id()
  const channelId = id()
  const tradingId = id()
  const ventureId = id()
  await db.insert(businesses).values([
    { id: practiceId, tenantId, slug: 'rvltn', name: 'RVLTN Performance', kind: 'practice', epithet: 'Clients and sessions', deityName: 'Practice', glyph: 'Χ', hue: 32, sortOrder: 1, expectsWeekly: true, config: { initial_cents: 25000, initial_minutes: 90, session_cents: 20000, session_minutes: 60, checkin_template: 'Checking in the day after. How did the session sit with you?', review_line: 'If it helped, a short review helps the next person find the work: https://example.com/review', auto_send_day_before: true } },
    { id: outreachId, tenantId, slug: 'replete', name: 'Replete RX', kind: 'outreach', epithet: 'Clinics and outreach', deityName: 'Clinics', glyph: 'Α', hue: 198, sortOrder: 2, expectsWeekly: true, config: {} },
    { id: socialId, tenantId, slug: 'social', name: 'Social', kind: 'social', epithet: 'Public posts', deityName: 'Social', glyph: 'Φ', hue: 278, sortOrder: 3, expectsWeekly: true, config: {} },
    { id: channelId, tenantId, slug: 'docket', name: 'White Collar Docket', kind: 'channel', epithet: 'The channel', deityName: 'Channel', glyph: 'Ε', hue: 18, sortOrder: 4, expectsWeekly: true, config: {} },
    { id: tradingId, tenantId, slug: 'tyche', name: 'Paper book', kind: 'trading', epithet: 'Paper only', deityName: 'Trading', glyph: 'Τ', hue: 152, sortOrder: 5, expectsWeekly: false, config: {} },
    { id: ventureId, tenantId, slug: 'nido', name: 'Nido', kind: 'venture', epithet: 'A project, still forming', deityName: 'Project', glyph: 'Η', hue: 348, sortOrder: 6, expectsWeekly: false, config: { phase: 'deal_formation' } },
  ])

  const botRows = [
    { slug: 'hermes', name: 'Coordinator', epithet: 'Routes the day', glyph: 'Ψ', hue: 42, role: 'Coordinator', businessId: null as string | null, coordinator: true, order: 0 },
    { slug: 'chiron', name: 'Practice', epithet: 'Clients and sessions', glyph: 'Χ', hue: 32, role: 'Practice', businessId: practiceId, coordinator: false, order: 1 },
    { slug: 'apollo', name: 'Clinics', epithet: 'Clinics and outreach', glyph: 'Α', hue: 198, role: 'Clinics', businessId: outreachId, coordinator: false, order: 2 },
    { slug: 'pheme', name: 'Social', epithet: 'Public posts', glyph: 'Φ', hue: 278, role: 'Social', businessId: socialId, coordinator: false, order: 3 },
    { slug: 'endeavour', name: 'Channel', epithet: 'The channel', glyph: 'Ε', hue: 18, role: 'Channel', businessId: channelId, coordinator: false, order: 4 },
    { slug: 'tyche', name: 'Trading', epithet: 'Paper only', glyph: 'Τ', hue: 152, role: 'Paper trading', businessId: tradingId, coordinator: false, order: 5 },
  ]
  const botIds: Record<string, string> = {}
  for (const bot of botRows) {
    const botId = id()
    botIds[bot.slug] = botId
    await db.insert(bots).values({
      id: botId, tenantId, businessId: bot.businessId, slug: bot.slug, displayName: bot.name, epithet: bot.epithet,
      glyph: bot.glyph, hue: bot.hue, roleLabel: bot.role, coordinator: bot.coordinator, expectsWeekly: bot.slug !== 'tyche',
      sortOrder: bot.order, lastActivityAt: now.toJSDate(), lastReportAt: bot.slug === 'tyche' ? null : now.toJSDate(),
    })
  }

  const lines = ['Demo API keys. Shown once. These open only the seeded workspace.', '']
  for (const bot of botRows) {
    const minted = mintApiKey()
    await db.insert(apiKeys).values({
      id: id(), tenantId, botId: botIds[bot.slug], label: bot.name, prefix: minted.prefix, hash: minted.hash,
      scopes: bot.coordinator ? ['coordinator', 'ingest'] : ['ingest'],
      businessIds: bot.businessId ? [bot.businessId] : null,
    })
    lines.push(`${bot.slug} ${minted.token}`)
  }
  if (!isDemoBuild()) {
    writeFileSync('.demo-keys', `${lines.join('\n')}\n`)
    console.log(lines.join('\n'))
  }

  const lena = id()
  const chris = id()
  const priya = id()
  const owen = id()
  const maya = id()
  await db.insert(clients).values([
    { id: lena, tenantId, businessId: practiceId, externalId: 'demo-lena', name: 'Lena Ortiz', phone: '+15555550110', email: 'lena@example.com', address: '14 Cedar Court', status: 'active', clientType: 'recovery', billingMode: 'package', statusSummary: 'Afternoon arrivals' },
    { id: chris, tenantId, businessId: practiceId, externalId: 'demo-chris', name: 'Chris Adeyemi', phone: '+15555550111', email: 'chris@example.com', address: 'Studio', status: 'active', clientType: 'training', billingMode: 'per_session', statusSummary: 'Trains at the studio' },
    { id: priya, tenantId, businessId: practiceId, externalId: 'demo-priya', name: 'Priya Shah', phone: '+15555550112', email: 'priya@example.com', address: '88 Market Street', status: 'active', clientType: 'recovery', billingMode: 'package' },
    { id: owen, tenantId, businessId: practiceId, externalId: 'demo-owen', name: 'Owen Blake', phone: '+15555550113', status: 'inactive', clientType: 'recovery', billingMode: 'package' },
    { id: maya, tenantId, businessId: practiceId, externalId: 'demo-maya', name: 'Maya Chen', phone: '+15555550114', email: 'maya@example.com', address: '2 River Road', status: 'active', clientType: 'recovery', billingMode: 'per_session' },
  ])
  await db.insert(clientNotes).values([
    { id: id(), tenantId, clientId: lena, body: 'Prefers the side door. Building code is on the lockbox. Parking is on the street.' },
    { id: id(), tenantId, clientId: chris, body: 'Studio sessions. Bring the second mat when the floor is cold.' },
  ])
  await db.insert(packages).values([
    { id: id(), tenantId, businessId: practiceId, clientId: lena, externalId: 'demo-pack-lena', sessionType: 'recovery', sessionsPurchased: 8, sessionsUsed: 3, priceCents: 160000, travelFeeCents: 2500, purchasedOn: now.toISODate(), renewalStatus: 'active' },
    { id: id(), tenantId, businessId: practiceId, clientId: priya, externalId: 'demo-pack-priya', sessionType: 'recovery', sessionsPurchased: 4, sessionsUsed: 3, priceCents: 80000, travelFeeCents: 1500, purchasedOn: now.minus({ weeks: 2 }).toISODate(), renewalStatus: 'active' },
  ])
  const completed = now.minus({ hours: 30 }).toJSDate()
  const upcoming = now.plus({ hours: 3 }).startOf('hour').toJSDate()
  const sessionId = id()
  await db.insert(practiceSessions).values([
    { id: sessionId, tenantId, businessId: practiceId, clientId: lena, externalId: 'demo-session-lena', startsAt: completed, endsAt: new Date(completed.getTime() + 60 * 60 * 1000), location: '14 Cedar Court', sessionType: 'recovery', status: 'completed', nonclinicalNote: 'Arrived on time. Left with the usual homework.' },
    { id: id(), tenantId, businessId: practiceId, clientId: chris, externalId: 'demo-session-chris', startsAt: upcoming, endsAt: new Date(upcoming.getTime() + 60 * 60 * 1000), location: 'Studio', sessionType: 'training', status: 'scheduled', travelFeeCents: 2000 },
    { id: id(), tenantId, businessId: practiceId, clientId: priya, startsAt: now.minus({ days: 6 }).toJSDate(), location: '88 Market Street', sessionType: 'recovery', status: 'completed' },
  ])
  await db.insert(payments).values([
    { id: id(), tenantId, businessId: practiceId, clientId: maya, externalId: 'demo-pay-maya', label: 'Session balance', amountCents: 20000, paidCents: 0 },
    { id: id(), tenantId, businessId: practiceId, clientId: lena, externalId: 'demo-pay-lena', label: 'Recovery package', amountCents: 160000, paidCents: 160000, paidOn: now.toISODate(), method: 'card' },
  ])

  const confirm = 'Your session is confirmed for tomorrow. Reply if you need a different time.'
  const group = 'You are both on the calendar for Thursday. Reply if that time no longer works.'
  const checkin = 'Checking in the day after. How did the session sit with you?\n\nIf it helped, a short review helps the next person find the work: https://example.com/review'
  const failed = 'This note is waiting on a retry. Nothing new was added.'
  const singleId = id()
  const groupId = id()
  const checkId = id()
  const failId = id()
  await db.insert(textDrafts).values([
    { id: singleId, tenantId, businessId: practiceId, draftKey: 'demo-confirm', clientId: chris, recipientMode: 'single', purpose: 'session_confirmation', threadRef: 'session:upcoming', draftText: confirm, draftHash: sha256Hex(confirm), status: 'pending', expiresAt: now.plus({ hours: 20 }).toJSDate() },
    { id: groupId, tenantId, businessId: practiceId, draftKey: 'demo-group', recipientMode: 'group', purpose: 'schedule_note', threadRef: 'group:thursday', draftText: group, draftHash: sha256Hex(group), status: 'pending', expiresAt: now.plus({ hours: 30 }).toJSDate() },
    { id: checkId, tenantId, businessId: practiceId, draftKey: `dayafter-${sessionId}`, clientId: lena, recipientMode: 'single', purpose: 'day_after_checkin', threadRef: `session:${sessionId}`, draftText: checkin, draftHash: sha256Hex(checkin), status: 'pending', expiresAt: now.plus({ hours: 36 }).toJSDate() },
    { id: failId, tenantId, businessId: practiceId, draftKey: 'demo-failed', clientId: maya, recipientMode: 'single', purpose: 'session_confirmation', threadRef: 'session:retry', draftText: failed, draftHash: sha256Hex(failed), finalText: failed, finalHash: sha256Hex(failed), status: 'approved', sendState: 'failed', sendError: 'not_sent:gateway_rejected', decidedAt: now.minus({ hours: 2 }).toJSDate() },
  ])
  await db.insert(draftRecipients).values([{ draftId: groupId, clientId: lena, sortOrder: 0 }, { draftId: groupId, clientId: chris, sortOrder: 1 }])
  await db.insert(smsLedger).values({
    id: id(), tenantId, businessId: practiceId, draftId: failId, clientId: maya, purpose: 'session_confirmation',
    toPhone: '+15555550114', bodyText: failed, bodyHash: sha256Hex(failed), status: 'failed', error: 'not_sent:gateway_rejected',
    idempotencyKey: `demo-fail:${failId}`, attempt: 1,
  })
  const proposalStart = now.plus({ days: 1 }).set({ hour: 10, minute: 0, second: 0, millisecond: 0 })
  await db.insert(appointmentProposals).values({
    id: id(), tenantId, businessId: practiceId, proposalKey: 'demo-thursday', clientId: priya,
    startAt: proposalStart.toJSDate(), endAt: proposalStart.plus({ minutes: 60 }).toJSDate(), location: '88 Market Street',
    sessionType: 'recovery', sourceSnippet: 'Thursday morning still works on my side.', status: 'pending', startKey: proposalStart.toUTC().toISO() ?? 'demo',
  })

  const harbor = id()
  const north = id()
  const elm = id()
  await db.insert(leads).values([
    { id: harbor, tenantId, businessId: outreachId, externalId: 'demo-harbor', practiceName: 'Harbor Spine', city: 'Savannah', territory: 'Georgia coast', status: 'hot_opportunity', publicEmail: 'front@harbor.example', phone: '9125550101', website: 'https://harbor.example', notes: 'Asked for a Thursday call.', needsDecision: true, lastTouchAt: now.minus({ days: 1 }).toJSDate() },
    { id: north, tenantId, businessId: outreachId, externalId: 'demo-north', practiceName: 'North Clinic', city: 'Charleston', territory: 'Lowcountry', status: 'call_ready', publicEmail: 'desk@north.example', needsDecision: true, lastTouchAt: now.minus({ hours: 6 }).toJSDate() },
    { id: elm, tenantId, businessId: outreachId, externalId: 'demo-elm', practiceName: 'Elm Street Practice', city: 'Augusta', territory: 'Inland', status: 'replied', publicEmail: 'hello@elm.example' },
    { id: id(), tenantId, businessId: outreachId, externalId: 'demo-quiet', practiceName: 'Quiet Hour Wellness', city: 'Macon', territory: 'Inland', status: 'cold', publicEmail: 'info@quiet.example' },
    { id: id(), tenantId, businessId: outreachId, externalId: 'demo-bounce', practiceName: 'Riverbend Rehab', city: 'Savannah', territory: 'Georgia coast', status: 'bounced', publicEmail: 'old@riverbend.example', notes: 'The last address bounced.' },
  ])
  const batchId = id()
  const letterA = 'Hello from the road. I work with clinics that want a cleaner recovery handoff, and I would like ten minutes this month.'
  const letterB = 'Following the note from last week. If a short call is useful, I can take Thursday or Friday.'
  await db.insert(leadEvents).values([
    { id: id(), tenantId, leadId: harbor, eventType: 'reply_received', summary: 'Asked for a Thursday call.', replyText: 'Thursday afternoon works if you can do 3.', source: 'apollo', createdAt: now.minus({ days: 1 }).toJSDate() },
    { id: id(), tenantId, leadId: elm, eventType: 'email_sent', summary: 'Introduction sent.', source: 'apollo', createdAt: now.minus({ days: 3 }).toJSDate() },
  ])
  await db.insert(outreachBatches).values({ id: batchId, tenantId, businessId: outreachId, batchKey: 'demo-tuesday', label: 'Tuesday clinics', status: 'pending', regions: ['Georgia coast'] })
  await db.insert(outreachDrafts).values([
    { id: id(), batchId, tenantId, leadId: elm, draftKey: 'elm-1', subject: 'A short introduction', draftText: letterA, draftHash: sha256Hex(letterA), status: 'pending', firstLine: letterA.slice(0, 80) },
    { id: id(), batchId, tenantId, leadId: harbor, draftKey: 'harbor-1', subject: 'Thursday or Friday', draftText: letterB, draftHash: sha256Hex(letterB), status: 'pending', firstLine: letterB.slice(0, 80) },
  ])
  await db.insert(blockedAddresses).values({ id: id(), tenantId, businessId: outreachId, email: 'bounce@example.com', reason: 'Mailbox rejected the last note' })

  const clinicA = id()
  const clinicB = id()
  const clinicC = id()
  const coast = id()
  const inland = id()
  await db.insert(revenueShareGroups).values([
    { id: coast, tenantId, businessId: outreachId, name: 'Coast', partnerLabel: 'Harbor Partners', partnerPercent: 30 },
    { id: inland, tenantId, businessId: outreachId, name: 'Inland', partnerLabel: 'West Share', partnerPercent: 40 },
  ])
  await db.insert(clinics).values([
    { id: clinicA, tenantId, businessId: outreachId, externalId: 'demo-clinic-lumen', name: 'Lumen Physical', contactName: 'Dr. I. Santos', address: 'Savannah', cadenceDays: 14, status: 'active', relationshipSummary: 'Sends a steady few people each month.', lastTouchAt: now.minus({ days: 4 }).toJSDate(), shareGroupId: coast },
    { id: clinicB, tenantId, businessId: outreachId, externalId: 'demo-clinic-west', name: 'West End Clinic', contactName: 'Front desk', address: 'Augusta', cadenceDays: 14, status: 'active', relationshipSummary: 'Went quiet after the summer.', lastTouchAt: now.minus({ days: 40 }).toJSDate(), shareGroupId: inland },
    { id: clinicC, tenantId, businessId: outreachId, externalId: 'demo-clinic-ridge', name: 'Ridge Therapy', contactName: 'Desk', address: 'Macon', cadenceDays: 21, status: 'active', relationshipSummary: 'A small clinic with no partner on the commission.', lastTouchAt: now.minus({ days: 9 }).toJSDate() },
  ])
  await db.insert(clinicTouchpoints).values({ id: id(), tenantId, clinicId: clinicA, happenedOn: now.minus({ days: 4 }).toISODate() ?? '2026-12-11', kind: 'visit', notes: 'Dropped off cards. They asked for the evening sheet.', nextFollowUp: now.plus({ days: 10 }).toISODate(), source: 'manual' })
  await db.insert(commissionOrders).values({ id: id(), tenantId, businessId: outreachId, clinicId: clinicA, orderNumber: 'DEMO-1008', customer: 'Walk-in referral', orderDate: now.toISODate(), source: 'path', commissionStatus: 'pending', orderStatus: 'paid', orderTotalCents: 18000, earnedCents: 2700, paidCents: 0, pendingCents: 2700 })
  const month = now.toFormat('yyyy-MM')
  const prevMonth = now.minus({ months: 1 }).toFormat('yyyy-MM')
  const snapshot = (clinicId: string, source: string, period: string, gross: number, commission: number, asOf: Date) => ({
    id: id(), tenantId, businessId: outreachId, clinicId, source, period, grossCents: gross * 100, commissionCents: commission * 100, currency: 'USD', asOf,
  })
  await db.insert(revenueSnapshots).values([
    snapshot(clinicA, 'everest', month, 12000, 1800, now.minus({ days: 1 }).toJSDate()),
    snapshot(clinicA, 'path', month, 4000, 600, now.minus({ days: 1 }).toJSDate()),
    snapshot(clinicA, 'everest', prevMonth, 9000, 1350, now.minus({ months: 1 }).toJSDate()),
    snapshot(clinicB, 'everest', month, 6000, 900, now.minus({ hours: 12 }).toJSDate()),
    snapshot(clinicB, 'path', prevMonth, 5000, 750, now.minus({ months: 1 }).toJSDate()),
    snapshot(clinicC, 'path', month, 2000, 300, now.minus({ days: 2 }).toJSDate()),
  ])

  const socialIdBatch = id()
  const comment = 'This is a clear explanation. Saving it for the people who ask the same question.'
  await db.insert(socialBatches).values({ id: socialIdBatch, tenantId, businessId: socialId, batchKey: 'demo-thursday', label: 'Thursday comments', status: 'pending', expiresAt: now.plus({ days: 2 }).toJSDate() })
  await db.insert(socialItems).values([
    { id: id(), batchId: socialIdBatch, tenantId, itemNo: 1, platform: 'instagram', action: 'comment', targetHandle: '@example.clinic', draftText: comment, draftHash: sha256Hex(comment) },
    { id: id(), batchId: socialIdBatch, tenantId, itemNo: 2, platform: 'instagram', action: 'follow', targetHandle: '@example.studio', draftText: '', draftHash: sha256Hex('') },
  ])

  const report = async (slug: string, businessId: string, title: string, summary: string, metrics: Record<string, WeeklyMetric>, prev: Record<string, WeeklyMetric>) => {
    const reportId = id()
    const numeric = Object.fromEntries(Object.entries(metrics).filter((entry): entry is [string, number] => typeof entry[1] === 'number'))
    const prevNumeric = Object.fromEntries(Object.entries(prev).filter((entry): entry is [string, number] => typeof entry[1] === 'number'))
    await db.insert(weeklyReports).values({
      id: reportId, tenantId, businessId, botSlug: slug, weekOf, title, summary, metrics, prevMetrics: prev,
      series: Object.keys(numeric).map((label) => ({ label, points: [{ date: prevWeek, value: prevNumeric[label] ?? 0 }, { date: weekOf, value: numeric[label] ?? 0 }] })),
      upcoming: [{ at: now.plus({ days: 2 }).toISO() ?? '', label: 'Next check-in' }],
    })
    await db.insert(weeklyReports).values({
      id: id(), tenantId, businessId, botSlug: slug, weekOf: prevWeek, title: `${title} (prior)`, summary: 'Prior week, seeded so the trend has a second point.', metrics: prev, prevMetrics: {},
    })
    return reportId
  }
  await report('chiron', practiceId, 'Sessions', 'Three people on the books, one balance still open, one day-after note waiting.', { Sessions: 6, Revenue: 1200 }, { Sessions: 4, Revenue: 800 })
  const apolloReport = await report('apollo', outreachId, 'Clinics', 'Two clinics are hot enough to need you. The Tuesday batch is waiting.', { Emails: 40, Replies: 6 }, { Emails: 28, Replies: 3 })
  await report('pheme', socialId, 'Social', 'The Thursday batch is short and ready.', {
    Posts: 8,
    Saves: 120,
    platforms: [
      { platform: 'Instagram', handle: '@rvltn', followers: 1840, delta: 36 },
      { platform: 'LinkedIn', handle: 'RVLTN', followers: 620, delta: 12 },
      { platform: 'TikTok', handle: '@rvltn', followers: 2400, delta: -8 },
      { platform: 'Threads', handle: '@rvltn', followers: 410, delta: 5 },
      { platform: 'X', handle: '@rvltn', followers: 980, delta: 2, note: 'Quiet week' },
    ],
    next_moves: ['Reply to the three clinic comments from Thursday.', 'Post the session clip on TikTok before Friday.'],
  }, { Posts: 6, Saves: 90 })
  await report('endeavour', channelId, 'Channel', 'A draft outline is the only thing moving this week.', {
    Views: 2400,
    Subscribers: 640,
    WatchHours: 180,
    PublicVideos: 42,
    watch_hours_365d: 2100,
    shorts_views_90d: 1_200_000,
    next_moves: ['Cut the filing-week short this Thursday.', 'Pin the explainer on the channel home.'],
  }, { Views: 2100, WatchHours: 160, Subscribers: 610, PublicVideos: 41 })
  await report('hermes', practiceId, 'Week', 'The queue is real. Nothing in it is a guess.', { OpenItems: 8 }, { OpenItems: 5 })
  await db.insert(actionItems).values({
    id: id(), tenantId, businessId: outreachId, reportId: apolloReport, itemKey: 'call-ready', sourceBot: 'apollo', weekOf,
    kind: 'decision', text: 'Call the two clinics marked ready before Friday.', options: [{ id: 'thu', label: 'Thursday afternoon' }, { id: 'fri', label: 'Friday morning' }],
  })

  await db.insert(tradingSnapshots).values({
    id: id(), tenantId, businessId: tradingId, updatedAt: now.toJSDate(),
    payload: {
      plans: [{
        name: 'Core sleeve', cash: 100000, dayPnl: 420, benchmark: 'A stand-in index',
        positions: [{ symbol: 'DEMO', side: 'long', qty: 10, note: 'Paper only. This page never places an order.' }],
      }],
    },
  })
  await db.insert(nidoItems).values([
    { id: id(), tenantId, businessId: ventureId, category: 'Deal', text: 'Confirm the letter of intent is the current copy', status: 'pending', sortOrder: 1 },
    { id: id(), tenantId, businessId: ventureId, category: 'Site', text: 'Walk the second space before the month ends', status: 'waiting', sortOrder: 2 },
    { id: id(), tenantId, businessId: ventureId, category: 'Brand', text: 'Name is settled. Mark is not.', status: 'pending', sortOrder: 3 },
  ])
  await db.insert(nidoLog).values({ id: id(), tenantId, businessId: ventureId, category: 'Deal', happenedOn: now.minus({ days: 3 }).toISODate() ?? '', contact: 'Counsel', notes: 'Asked for the cleaner draft. No numbers changed.' })
  await db.insert(watchBriefs).values([
    { id: id(), tenantId, businessId: outreachId, watch: 'peptide', weekOf, briefText: 'Two papers worth a slow read. Source: https://example.com/paper. Nothing here is a protocol.', actions: ['Skim the methods, ignore the headlines'] },
    { id: id(), tenantId, businessId: outreachId, watch: 'recovery', weekOf, briefText: 'A quiet week in the recovery literature. Source: https://example.com/recovery.', actions: ['Note the evening hour before the next clinic visit'] },
  ])
  await db.insert(watchItems).values([
    { id: id(), tenantId, businessId: outreachId, watch: 'peptide', category: 'Paper', title: 'A dosing review with a small sample', summary: 'Useful for the question it asks, not for a recommendation.', sourceUrl: 'https://example.com/paper', foundDate: weekOf },
    { id: id(), tenantId, businessId: outreachId, watch: 'recovery', category: 'Clinic', title: 'Evening recovery blocks are filling', summary: 'Three clinics mentioned the same hour.', sourceUrl: 'https://example.com/recovery', foundDate: weekOf },
  ])
  await insertQuotes(db, tenantId)
  await db.insert(briefs).values({ id: id(), tenantId, kind: 'morning', briefDate: now.toISODate() ?? '', body: 'Two clinics need a decision, one text failed to leave the phone, and the day-after note is in the queue.' })
  await db.insert(botMessages).values({
    id: id(), tenantId, userId, toBot: 'hermes', text: 'What is waiting on me?', status: 'done', clientMsgId: 'demo-hello',
    reply: 'A confirmation, a day-after note, a group message, and two clinics. The failed text can be retried from the queue.',
    createdAt: now.minus({ minutes: 40 }).toJSDate(), updatedAt: now.minus({ minutes: 39 }).toJSDate(),
  })
  await db.insert(gatewayStatus).values({ tenantId, mode: 'stub', serverStatus: 'pass', deviceStatus: 'demo', detail: 'Demo gateway. No phone is connected.', checkedAt: now.toJSDate() })
  await ensureDemoClinicOrders(db, tenantId)
  return { created: true }
}

async function ensureDemoClinicOrders(db: Db, tenantId: string) {
  const now = DateTime.now().setZone('America/New_York')
  const biz = (await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.slug, 'replete'))))[0]
  if (!biz) return
  const clinicRows = await db.select().from(clinics).where(eq(clinics.businessId, biz.id))
  const byExternal = new Map(clinicRows.map((row) => [row.externalId, row]))
  const day = (ago: number) => now.minus({ days: ago }).toISODate() ?? '2026-10-01'
  const specs: {
    orderNumber: string
    externalId: string
    source: string
    orderDate: string
    customer: string
    commissionStatus: string
    orderStatus: string
    orderTotalCents: number
    earnedCents: number
    paidCents: number
    pendingCents: number
    items: { product: string; sku: string; qty: number; unitPriceCents: number; lineTotalCents: number }[]
  }[] = [
    {
      orderNumber: 'DEMO-1008', externalId: 'demo-clinic-lumen', source: 'path', orderDate: day(0), customer: 'Walk-in referral',
      commissionStatus: 'pending', orderStatus: 'paid', orderTotalCents: 18000, earnedCents: 2700, paidCents: 0, pendingCents: 2700,
      items: [
        { product: 'Recovery cream', sku: 'RC-8', qty: 2, unitPriceCents: 6000, lineTotalCents: 12000 },
        { product: 'Kinesiology tape', sku: 'KT-2', qty: 1, unitPriceCents: 6000, lineTotalCents: 6000 },
      ],
    },
    {
      orderNumber: 'DEMO-2044', externalId: 'demo-clinic-lumen', source: 'everest', orderDate: day(40), customer: 'Lumen Physical',
      commissionStatus: 'paid', orderStatus: 'paid', orderTotalCents: 40000, earnedCents: 8000, paidCents: 8000, pendingCents: 0,
      items: [
        { product: 'Recovery cream', sku: 'RC-8', qty: 4, unitPriceCents: 6000, lineTotalCents: 24000 },
        { product: 'Clinic wipes', sku: 'CW-1', qty: 8, unitPriceCents: 2000, lineTotalCents: 16000 },
      ],
    },
    {
      orderNumber: 'DEMO-1880', externalId: 'demo-clinic-lumen', source: 'path', orderDate: day(75), customer: 'Lumen Physical',
      commissionStatus: 'paid', orderStatus: 'paid', orderTotalCents: 22000, earnedCents: 4400, paidCents: 4400, pendingCents: 0,
      items: [{ product: 'Recovery cream', sku: 'RC-8', qty: 3, unitPriceCents: 6000, lineTotalCents: 18000 }],
    },
    {
      orderNumber: 'DEMO-3102', externalId: 'demo-clinic-west', source: 'everest', orderDate: day(50), customer: 'West End Clinic',
      commissionStatus: 'pending', orderStatus: 'open', orderTotalCents: 9000, earnedCents: 1800, paidCents: 0, pendingCents: 1800,
      items: [{ product: 'Compression sleeve', sku: 'CS-4', qty: 3, unitPriceCents: 3000, lineTotalCents: 9000 }],
    },
    {
      orderNumber: 'DEMO-4401', externalId: 'demo-clinic-ridge', source: 'path', orderDate: day(6), customer: 'Ridge Therapy',
      commissionStatus: 'paid', orderStatus: 'paid', orderTotalCents: 7000, earnedCents: 1400, paidCents: 1400, pendingCents: 0,
      items: [
        { product: 'Balance tape', sku: 'BT-1', qty: 2, unitPriceCents: 2500, lineTotalCents: 5000 },
        { product: 'Clinic wipes', sku: 'CW-1', qty: 1, unitPriceCents: 2000, lineTotalCents: 2000 },
      ],
    },
  ]
  for (const spec of specs) {
    const clinic = byExternal.get(spec.externalId)
    if (!clinic) continue
    const existing = (await db.select().from(commissionOrders).where(and(eq(commissionOrders.tenantId, tenantId), eq(commissionOrders.orderNumber, spec.orderNumber))))[0]
    const orderId = existing?.id ?? id()
    if (!existing) {
      await db.insert(commissionOrders).values({
        id: orderId, tenantId, businessId: biz.id, clinicId: clinic.id, orderNumber: spec.orderNumber, customer: spec.customer,
        orderDate: spec.orderDate, source: spec.source, commissionStatus: spec.commissionStatus, orderStatus: spec.orderStatus,
        orderTotalCents: spec.orderTotalCents, earnedCents: spec.earnedCents, paidCents: spec.paidCents, pendingCents: spec.pendingCents,
      })
    }
    const lines = await db.select().from(commissionOrderItems).where(eq(commissionOrderItems.orderId, orderId))
    if (lines.length) continue
    await db.insert(commissionOrderItems).values(spec.items.map((item) => ({
      id: id(), tenantId, businessId: biz.id, orderId, clinicId: clinic.id, source: spec.source, ...item,
    })))
  }
  const coast = (await db.select().from(revenueShareGroups).where(and(eq(revenueShareGroups.businessId, biz.id), eq(revenueShareGroups.name, 'Coast'))))[0]
  if (!coast) return
  const period = now.minus({ days: 75 }).toFormat('yyyy-MM')
  const marked = (await db.select().from(partnerPayouts).where(and(eq(partnerPayouts.tenantId, tenantId), eq(partnerPayouts.shareGroupId, coast.id), eq(partnerPayouts.period, period))))[0]
  if (!marked) {
    await db.insert(partnerPayouts).values({
      id: id(), tenantId, businessId: biz.id, shareGroupId: coast.id, period, amountCents: 0, status: 'paid', paidAt: now.toJSDate(), note: 'Paid by transfer',
    })
  }
}

async function ensureDemoNumberStories(db: Db, tenantId: string) {
  const rows = await db.select().from(weeklyReports).where(eq(weeklyReports.tenantId, tenantId))
  const businessesRows = await db.select().from(businesses).where(eq(businesses.tenantId, tenantId))
  const social = businessesRows.find((row) => row.slug === 'social')
  const docket = businessesRows.find((row) => row.slug === 'docket')
  const latest = (businessId: string | undefined) => rows.filter((row) => row.businessId === businessId).sort((a, b) => b.weekOf.localeCompare(a.weekOf))[0]
  const socialReport = latest(social?.id)
  if (socialReport && !Array.isArray(socialReport.metrics.platforms)) {
    await db.update(weeklyReports).set({
      metrics: {
        ...socialReport.metrics,
        platforms: [
          { platform: 'Instagram', handle: '@rvltn', followers: 1840, delta: 36 },
          { platform: 'LinkedIn', handle: 'RVLTN', followers: 620, delta: 12 },
          { platform: 'TikTok', handle: '@rvltn', followers: 2400, delta: -8 },
          { platform: 'Threads', handle: '@rvltn', followers: 410, delta: 5 },
          { platform: 'X', handle: '@rvltn', followers: 980, delta: 2, note: 'Quiet week' },
        ],
        next_moves: ['Reply to the three clinic comments from Thursday.', 'Post the session clip on TikTok before Friday.'],
      },
    }).where(eq(weeklyReports.id, socialReport.id))
  }
  const channelReport = latest(docket?.id)
  if (channelReport && channelReport.metrics.Subscribers == null && channelReport.metrics.subscribers == null) {
    await db.update(weeklyReports).set({
      metrics: {
        ...channelReport.metrics,
        Subscribers: 640,
        PublicVideos: 42,
        watch_hours_365d: 2100,
        shorts_views_90d: 1_200_000,
        next_moves: ['Cut the filing-week short this Thursday.', 'Pin the explainer on the channel home.'],
      },
    }).where(eq(weeklyReports.id, channelReport.id))
  }
}

const invoked = typeof process !== 'undefined' && Array.isArray(process.argv) && process.argv.some((arg) => /(?:^|[\\/])seed(?:\.ts)?$/.test(arg))
if (invoked) {
  const database = await getDatabase()
  await migrate(database)
  const result = await seed(database.db)
  console.log(result.created ? 'Seeded.' : 'Already seeded.')
  await database.close()
}
