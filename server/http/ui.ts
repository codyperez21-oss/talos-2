import { and, asc, desc, eq, gte, lte } from 'drizzle-orm'
import type { Context } from 'hono'
import { Hono } from 'hono'
import type { Db } from '../db.ts'
import { containsContact, id, isDemoBuild, mintApiKey, sha256Hex, toE164 } from '../lib.ts'
import { readRuntimeEnv } from '../runtime-env.ts'
import { decide, undoApproval } from '../domain/approvals.ts'
import { listChat, postChat } from '../domain/chat.ts'
import { importWorkspace, type ImportPayload } from '../domain/import-data.ts'
import { loadQueue } from '../domain/queue.ts'
import { clinicBook, clinicDetail, setClinicShare, setPartnerPayout } from '../domain/clinic-orders.ts'
import { botCards, clientDetail, clientList, clinicBoard, nidoPayload, numbersPayload, todayPayload, tradingPayload, watchPayload, weeklyPayload } from '../domain/read.ts'
import { outreachBusiness } from '../domain/revenue.ts'
import { audit, putSecret, secretIsSet } from '../domain/records.ts'
import { reopenLead } from '../domain/ingest-outreach.ts'
import { releaseDue, sendOperatorTest } from '../domain/sms.ts'
import { apiKeys, appointmentProposals, blockedAddresses, bots, briefDismissals, businesses, clientNotes, clients, clinics, clinicTouchpoints, gatewayStatus, leads, nidoItems, outreachBatches, outreachDrafts, packages, payments, practiceSessions, pushSubscriptions, tenants } from '../schema.ts'
import { MemoryGateway } from '../domain/gateway.ts'
import { csrfOk, currentUser, gatewayFor } from './context.ts'

type Actor = NonNullable<Awaited<ReturnType<typeof currentUser>>>

async function actor(db: Db, c: Context, allowLocked = false): Promise<Actor | Response> {
  if (!csrfOk(c)) return c.json({ ok: false, error: 'forbidden' }, 403)
  const found = await currentUser(db, c)
  if (!found) return c.json({ ok: false, error: 'unauthorized' }, 401)
  if (found.locked && !allowLocked) return c.json({ ok: false, error: 'locked', hasPin: found.hasPin }, 423)
  return found
}

function isResponse(value: Actor | Response): value is Response {
  return value instanceof Response
}

async function practiceBusiness(db: Db, tenantId: string, slug?: string | null) {
  const rows = await db.select().from(businesses).where(and(eq(businesses.tenantId, tenantId), eq(businesses.kind, 'practice')))
  if (slug) return rows.find((row) => row.slug === slug) ?? null
  return rows[0] ?? null
}

export function registerUiRoutes(app: Hono, getDb: () => Promise<Db>): void {
  app.get('/api/ui/badge', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const gateway = await gatewayFor(db, who.user.tenantId)
    await releaseDue(db, gateway, new Date())
    const queue = await loadQueue(db, who.user.tenantId)
    return c.json({ badge: queue.badge })
  })

  app.get('/api/ui/today', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    return c.json(await todayPayload(db, who.user.id, who.user.tenantId))
  })

  app.post('/api/ui/briefs/:id/dismiss', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    await db.insert(briefDismissals).values({ briefId: c.req.param('id'), userId: who.user.id }).onConflictDoNothing()
    return c.json({ ok: true })
  })

  app.get('/api/ui/approvals', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const queue = await loadQueue(db, who.user.tenantId)
    return c.json(queue)
  })

  app.post('/api/ui/decide', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body.family !== 'string' || typeof body.id !== 'string' || typeof body.action !== 'string') {
      return c.json({ ok: false, error: 'bad_body' }, 400)
    }
    const result = await decide(db, {
      tenantId: who.user.tenantId,
      userId: who.user.id,
      family: body.family,
      id: body.id,
      action: body.action,
      text: typeof body.text === 'string' ? body.text : null,
      note: typeof body.note === 'string' ? body.note : null,
      seen: typeof body.seen === 'string' ? body.seen : null,
      seenMap: body.seenMap && typeof body.seenMap === 'object' ? body.seenMap as Record<string, string> : null,
      confirm: body.confirm === true,
      start: typeof body.start === 'string' ? body.start : null,
      end: typeof body.end === 'string' ? body.end : null,
      location: typeof body.location === 'string' ? body.location : null,
      type: typeof body.type === 'string' ? body.type : null,
      optionId: typeof body.optionId === 'string' ? body.optionId : null,
      comment: typeof body.comment === 'string' ? body.comment : null,
      items: Array.isArray(body.items) ? body.items as { item_no: number; decision: string; text?: string | null }[] : null,
    })
    if (!result.ok) return c.json(result, result.error === 'not_found' ? 404 : 409)
    if (result.calendar && readRuntimeEnv('CALENDAR_WEBHOOK_URL') && !isDemoBuild()) {
      try {
        const response = await fetch(readRuntimeEnv('CALENDAR_WEBHOOK_URL')!, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Talos-Signature': sha256Hex(`${readRuntimeEnv('CALENDAR_WEBHOOK_SECRET') ?? ''}:${result.calendar.sessionId}`) },
          body: JSON.stringify({ event: 'session.approved', session_id: result.calendar.sessionId, start: result.calendar.start, end: result.calendar.end, session_type: result.calendar.sessionType }),
          signal: AbortSignal.timeout(8000),
        })
        if (!response.ok) await db.update(appointmentProposals).set({ writeError: 'calendar_webhook' }).where(eq(appointmentProposals.id, result.calendar.proposalId))
      } catch {
        await db.update(appointmentProposals).set({ writeError: 'calendar_webhook' }).where(eq(appointmentProposals.id, result.calendar.proposalId))
      }
    }
    return c.json(result)
  })

  app.post('/api/ui/undo', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as { family?: string; id?: string } | null
    if (!body?.family || !body.id) return c.json({ ok: false, error: 'bad_body' }, 400)
    const result = await undoApproval(db, who.user.tenantId, who.user.id, body.family, body.id)
    return c.json(result, result.ok ? 200 : 409)
  })

  app.post('/api/ui/release', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const gateway = await gatewayFor(db, who.user.tenantId)
    const handed = await releaseDue(db, gateway, new Date())
    return c.json({ ok: true, handed })
  })

  app.get('/api/ui/businesses', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const rows = await db.select().from(businesses).where(eq(businesses.tenantId, who.user.tenantId)).orderBy(asc(businesses.sortOrder))
    return c.json({ businesses: rows.map((row) => ({ id: row.id, slug: row.slug, name: row.name, kind: row.kind, epithet: row.epithet, deityName: row.deityName, glyph: row.glyph, hue: row.hue, config: row.config })) })
  })

  app.get('/api/ui/clients', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const business = await practiceBusiness(db, who.user.tenantId, c.req.query('business'))
    if (!business) return c.json({ clients: [] })
    return c.json({ business: { id: business.id, slug: business.slug, name: business.name, glyph: business.glyph, hue: business.hue, rates: business.config }, clients: await clientList(db, who.user.tenantId, business.id) })
  })

  app.post('/api/ui/clients', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
    const business = await practiceBusiness(db, who.user.tenantId, typeof body?.business === 'string' ? body.business : null)
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!business || !name || name.length > 120) return c.json({ ok: false, error: 'bad_body' }, 400)
    const clientId = id()
    await db.insert(clients).values({
      id: clientId, tenantId: who.user.tenantId, businessId: business.id, name,
      phone: toE164(typeof body?.phone === 'string' ? body.phone : ''),
      email: typeof body?.email === 'string' ? body.email.trim() : null,
      address: typeof body?.address === 'string' ? body.address.slice(0, 240) : null,
      clientType: body?.clientType === 'training' ? 'training' : 'recovery',
      billingMode: body?.billingMode === 'per_session' ? 'per_session' : 'package',
    })
    return c.json({ ok: true, id: clientId })
  })

  app.get('/api/ui/clients/:id', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const detail = await clientDetail(db, who.user.tenantId, c.req.param('id'))
    if (!detail) return c.json({ error: 'not_found' }, 404)
    return c.json(detail)
  })

  app.patch('/api/ui/clients/:id', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
    const existing = (await db.select().from(clients).where(and(eq(clients.id, c.req.param('id')), eq(clients.tenantId, who.user.tenantId))))[0]
    if (!existing || !body) return c.json({ ok: false, error: 'not_found' }, 404)
    await db.update(clients).set({
      name: typeof body.name === 'string' ? body.name.trim().slice(0, 120) : existing.name,
      phone: typeof body.phone === 'string' ? toE164(body.phone) : existing.phone,
      email: typeof body.email === 'string' ? body.email.trim() : existing.email,
      address: typeof body.address === 'string' ? body.address.slice(0, 240) : existing.address,
      status: body.status === 'inactive' ? 'inactive' : body.status === 'active' ? 'active' : existing.status,
      clientType: body.clientType === 'training' || body.clientType === 'recovery' ? body.clientType : existing.clientType,
      statusSummary: typeof body.statusSummary === 'string' ? body.statusSummary.slice(0, 280) : existing.statusSummary,
      updatedAt: new Date(),
    }).where(eq(clients.id, existing.id))
    return c.json({ ok: true })
  })

  app.post('/api/ui/clients/:id/notes', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as { body?: string } | null
    const note = body?.body?.trim() ?? ''
    if (!note || note.length > 2000 || containsContact(note)) return c.json({ ok: false, error: 'bad_text' }, 400)
    const existing = (await db.select().from(clients).where(and(eq(clients.id, c.req.param('id')), eq(clients.tenantId, who.user.tenantId))))[0]
    if (!existing) return c.json({ ok: false, error: 'not_found' }, 404)
    await db.insert(clientNotes).values({ id: id(), tenantId: who.user.tenantId, clientId: existing.id, body: note })
    return c.json({ ok: true })
  })

  app.post('/api/ui/packages', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
    const client = body?.clientId ? (await db.select().from(clients).where(and(eq(clients.id, String(body.clientId)), eq(clients.tenantId, who.user.tenantId))))[0] : null
    const purchased = Number(body?.sessionsPurchased)
    if (!client || !Number.isInteger(purchased) || purchased < 1) return c.json({ ok: false, error: 'bad_body' }, 400)
    await db.insert(packages).values({
      id: id(), tenantId: who.user.tenantId, businessId: client.businessId, clientId: client.id,
      sessionType: body?.sessionType === 'training' ? 'training' : 'recovery',
      sessionsPurchased: purchased, sessionsUsed: Number(body?.sessionsUsed) || 0,
      priceCents: Number(body?.priceCents) || null, travelFeeCents: Number(body?.travelFeeCents) || 0,
      purchasedOn: typeof body?.purchasedOn === 'string' ? body.purchasedOn : new Date().toISOString().slice(0, 10),
    })
    return c.json({ ok: true })
  })

  app.post('/api/ui/sessions', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
    const client = body?.clientId ? (await db.select().from(clients).where(and(eq(clients.id, String(body.clientId)), eq(clients.tenantId, who.user.tenantId))))[0] : null
    const start = typeof body?.startsAt === 'string' ? new Date(body.startsAt) : null
    if (!client || !start || Number.isNaN(start.getTime())) return c.json({ ok: false, error: 'bad_body' }, 400)
    await db.insert(practiceSessions).values({
      id: id(), tenantId: who.user.tenantId, businessId: client.businessId, clientId: client.id,
      startsAt: start, endsAt: typeof body?.endsAt === 'string' ? new Date(body.endsAt) : null,
      location: typeof body?.location === 'string' ? body.location.slice(0, 200) : client.address,
      sessionType: body?.sessionType === 'training' ? 'training' : 'recovery',
      status: body?.status === 'completed' ? 'completed' : 'scheduled',
      nonclinicalNote: typeof body?.note === 'string' && !containsContact(body.note) ? body.note.slice(0, 500) : null,
    })
    return c.json({ ok: true })
  })

  app.post('/api/ui/payments', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
    const client = body?.clientId ? (await db.select().from(clients).where(and(eq(clients.id, String(body.clientId)), eq(clients.tenantId, who.user.tenantId))))[0] : null
    const amount = Number(body?.amountCents)
    if (!client || !Number.isInteger(amount)) return c.json({ ok: false, error: 'bad_body' }, 400)
    await db.insert(payments).values({
      id: id(), tenantId: who.user.tenantId, businessId: client.businessId, clientId: client.id,
      label: typeof body?.label === 'string' ? body.label.slice(0, 80) : 'Balance',
      amountCents: amount, paidCents: Number(body?.paidCents) || 0,
    })
    return c.json({ ok: true })
  })

  app.get('/api/ui/calendar', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const from = new Date(c.req.query('from') ?? Date.now() - 7 * 86400000)
    const to = new Date(c.req.query('to') ?? Date.now() + 21 * 86400000)
    const sessions = await db.select().from(practiceSessions).where(and(eq(practiceSessions.tenantId, who.user.tenantId), gte(practiceSessions.startsAt, from), lte(practiceSessions.startsAt, to)))
    const proposals = await db.select().from(appointmentProposals).where(and(eq(appointmentProposals.tenantId, who.user.tenantId), eq(appointmentProposals.status, 'pending')))
    const names = new Map((await db.select().from(clients).where(eq(clients.tenantId, who.user.tenantId))).map((row) => [row.id, row.name]))
    return c.json({
      sessions: sessions.map((row) => ({ id: row.id, clientId: row.clientId, name: names.get(row.clientId) ?? 'Session', startsAt: row.startsAt.toISOString(), endsAt: row.endsAt?.toISOString() ?? null, location: row.location, sessionType: row.sessionType, status: row.status })),
      proposals: proposals.map((row) => ({ id: row.id, clientId: row.clientId, name: names.get(row.clientId) ?? 'Proposal', startAt: row.startAt.toISOString(), endAt: row.endAt?.toISOString() ?? null, location: row.location, sessionType: row.sessionType, status: row.status })),
    })
  })

  app.get('/api/ui/outreach', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const business = (await db.select().from(businesses).where(and(eq(businesses.tenantId, who.user.tenantId), eq(businesses.kind, 'outreach'))))[0]
    if (!business) return c.json({ leads: [], batches: [], blocked: [] })
    const leadRows = await db.select().from(leads).where(and(eq(leads.businessId, business.id), eq(leads.testMode, false)))
    const batches = await db.select().from(outreachBatches).where(and(eq(outreachBatches.businessId, business.id), eq(outreachBatches.testMode, false))).orderBy(desc(outreachBatches.createdAt))
    const drafts = await db.select().from(outreachDrafts).where(eq(outreachDrafts.tenantId, who.user.tenantId))
    const blocked = await db.select().from(blockedAddresses).where(eq(blockedAddresses.businessId, business.id))
    return c.json({
      business: { id: business.id, name: business.name, glyph: business.glyph, hue: business.hue, deityName: business.deityName },
      leads: leadRows.map((row) => ({ id: row.id, externalId: row.externalId, practiceName: row.practiceName, city: row.city, status: row.status, publicEmail: row.publicEmail, needsDecision: row.needsDecision, wasReopened: row.wasReopened })),
      batches: batches.slice(0, 12).map((batch) => ({
        id: batch.id, label: batch.label, status: batch.status, regions: batch.regions,
        drafts: drafts.filter((draft) => draft.batchId === batch.id).map((draft) => ({ id: draft.id, subject: draft.subject, status: draft.status, hash: draft.draftHash, failureReason: draft.failureReason, firstLine: draft.firstLine })),
      })),
      blocked: blocked.map((row) => ({ id: row.id, email: row.email, reason: row.reason })),
    })
  })

  app.post('/api/ui/leads/:id/reopen', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as { email?: string; reason?: string; sourceUrl?: string } | null
    const result = await reopenLead(db, who.user.tenantId, c.req.param('id'), body?.email ?? '', body?.reason ?? '', body?.sourceUrl ?? '', 'operator', new Date())
    return c.json(result, result.ok ? 200 : 400)
  })

  app.post('/api/ui/blocked', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as { businessId?: string; email?: string; reason?: string } | null
    const email = body?.email?.trim().toLowerCase() ?? ''
    if (!body?.businessId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ ok: false, error: 'bad_email' }, 400)
    await db.insert(blockedAddresses).values({ id: id(), tenantId: who.user.tenantId, businessId: body.businessId, email, reason: body.reason?.slice(0, 200) ?? null }).onConflictDoNothing()
    return c.json({ ok: true })
  })

  app.delete('/api/ui/blocked/:id', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    await db.delete(blockedAddresses).where(and(eq(blockedAddresses.id, c.req.param('id')), eq(blockedAddresses.tenantId, who.user.tenantId)))
    return c.json({ ok: true })
  })

  app.get('/api/ui/clinics', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const business = await outreachBusiness(db, who.user.tenantId)
    if (!business) return c.json({ clinics: [], commissions: null, shares: null, overview: null, partnerPayouts: null })
    return c.json({ business: { id: business.id, name: business.name }, ...(await clinicBoard(db, who.user.tenantId, business.id, new Date(), c.req.query('period'))) })
  })

  app.get('/api/ui/clinics/:id', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const detail = await clinicDetail(db, who.user.tenantId, c.req.param('id'))
    if (!detail) return c.json({ ok: false, error: 'not_found' }, 404)
    return c.json(detail)
  })

  app.patch('/api/ui/clinics/:id', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as { shareGroupId?: string | null; split50?: boolean } | null
    if (!body) return c.json({ ok: false, error: 'bad_body' }, 400)
    const result = await setClinicShare(db, who.user.tenantId, c.req.param('id'), body)
    if (!result.ok) return c.json(result, result.error === 'not_found' ? 404 : 400)
    const detail = await clinicDetail(db, who.user.tenantId, c.req.param('id'))
    return c.json(detail)
  })

  app.post('/api/ui/partner-payouts/:period', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const business = await outreachBusiness(db, who.user.tenantId)
    if (!business) return c.json({ ok: false, error: 'no_business' }, 404)
    const body = await c.req.json().catch(() => null) as { shareGroupId?: string; status?: string; amountCents?: number; note?: string | null } | null
    const result = await setPartnerPayout(db, who.user.tenantId, business.id, c.req.param('period'), body ?? {})
    if (!result.ok) return c.json(result, 400)
    const book = await clinicBook(db, who.user.tenantId, business.id)
    return c.json({ ok: true, partnerPayouts: book.partnerPayouts })
  })

  app.post('/api/ui/clinics/:id/touch', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const clinic = (await db.select().from(clinics).where(and(eq(clinics.id, c.req.param('id')), eq(clinics.tenantId, who.user.tenantId))))[0]
    const body = await c.req.json().catch(() => null) as { notes?: string; happenedOn?: string } | null
    if (!clinic) return c.json({ ok: false, error: 'not_found' }, 404)
    const happenedOn = body?.happenedOn ?? new Date().toISOString().slice(0, 10)
    await db.insert(clinicTouchpoints).values({ id: id(), tenantId: who.user.tenantId, clinicId: clinic.id, happenedOn, notes: body?.notes?.slice(0, 500) ?? '' })
    await db.update(clinics).set({ lastTouchAt: new Date(`${happenedOn}T12:00:00Z`) }).where(eq(clinics.id, clinic.id))
    return c.json({ ok: true })
  })

  app.get('/api/ui/weekly', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    return c.json(await weeklyPayload(db, who.user.tenantId, c.req.query('week') ?? null))
  })

  app.get('/api/ui/numbers', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    return c.json(await numbersPayload(db, who.user.tenantId, new Date(), c.req.query('period')))
  })
  app.get('/api/ui/trading', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    return c.json(await tradingPayload(db, who.user.tenantId))
  })
  app.get('/api/ui/nido', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    return c.json(await nidoPayload(db, who.user.tenantId))
  })
  app.get('/api/ui/bots', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    return c.json({ bots: await botCards(db, who.user.tenantId) })
  })

  app.get('/api/ui/watches/:watch', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const business = (await db.select().from(businesses).where(and(eq(businesses.tenantId, who.user.tenantId), eq(businesses.kind, 'outreach'))))[0]
    if (!business) return c.json({ brief: null, items: [] })
    return c.json(await watchPayload(db, who.user.tenantId, business.id, c.req.param('watch')))
  })

  app.patch('/api/ui/nido/items/:id', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as { status?: string } | null
    if (!body?.status || !['pending', 'done', 'waiting'].includes(body.status)) return c.json({ ok: false, error: 'bad_status' }, 400)
    await db.update(nidoItems).set({ status: body.status }).where(and(eq(nidoItems.id, c.req.param('id')), eq(nidoItems.tenantId, who.user.tenantId)))
    return c.json({ ok: true })
  })

  app.get('/api/ui/chat', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const rows = await db.select().from(bots).where(eq(bots.tenantId, who.user.tenantId)).orderBy(asc(bots.sortOrder))
    return c.json({ bots: rows.map((row) => ({ slug: row.slug, name: row.displayName, glyph: row.glyph, hue: row.hue, epithet: row.epithet })), messages: await listChat(db, who.user.tenantId, c.req.query('since') ?? undefined) })
  })

  app.post('/api/ui/chat', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as { to?: string; text?: string; clientMsgId?: string } | null
    if (!body?.to || !body.text || !body.clientMsgId) return c.json({ ok: false, error: 'bad_body' }, 400)
    const result = await postChat(db, { tenantId: who.user.tenantId, userId: who.user.id, to: body.to, text: body.text, clientMsgId: body.clientMsgId })
    return c.json(result, result.ok ? 200 : 400)
  })

  app.get('/api/ui/settings', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const tenant = (await db.select().from(tenants).where(eq(tenants.id, who.user.tenantId)))[0]
    const keys = await db.select().from(apiKeys).where(eq(apiKeys.tenantId, who.user.tenantId))
    const botRows = await db.select().from(bots).where(eq(bots.tenantId, who.user.tenantId))
    const biz = await db.select().from(businesses).where(eq(businesses.tenantId, who.user.tenantId))
    return c.json({
      tenant: { productName: tenant.productName, tagline: tenant.tagline, timezone: tenant.timezone, quietStart: tenant.quietStart, quietEnd: tenant.quietEnd, undoMs: tenant.undoMs },
      businesses: biz.map((row) => ({ id: row.id, slug: row.slug, name: row.name, kind: row.kind, epithet: row.epithet, deityName: row.deityName, glyph: row.glyph, hue: row.hue, config: row.config })),
      bots: botRows.map((row) => ({ id: row.id, slug: row.slug, name: row.displayName })),
      keys: keys.map((row) => ({ id: row.id, label: row.label, prefix: row.prefix, botId: row.botId, revoked: Boolean(row.revokedAt), createdAt: row.createdAt.toISOString() })),
      secrets: {
        sms_password: await secretIsSet(db, tenant.id, 'sms_password'),
        sms_signing_key: await secretIsSet(db, tenant.id, 'sms_signing_key'),
        hermes_webhook_url: await secretIsSet(db, tenant.id, 'hermes_webhook_url'),
        hermes_webhook_secret: await secretIsSet(db, tenant.id, 'hermes_webhook_secret'),
      },
      vapidPublic: readRuntimeEnv('VAPID_PUBLIC_KEY') ?? null,
      demo: isDemoBuild(),
    })
  })

  app.put('/api/ui/settings', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as { tenant?: Record<string, unknown>; secrets?: Record<string, string>; businesses?: { id: string; config?: Record<string, unknown>; name?: string; epithet?: string; deityName?: string; glyph?: string; hue?: number }[] } | null
    const secretWrite = Object.values(body?.secrets ?? {}).some((value) => typeof value === 'string' && value.trim())
    if (isDemoBuild() && secretWrite) return c.json({ ok: false, error: 'demo_readonly' }, 403)
    if (body?.tenant) {
      const patch: Partial<typeof tenants.$inferInsert> = {}
      if (typeof body.tenant.productName === 'string') patch.productName = body.tenant.productName.slice(0, 40)
      if (typeof body.tenant.tagline === 'string') patch.tagline = body.tenant.tagline.slice(0, 120)
      if (typeof body.tenant.timezone === 'string') patch.timezone = body.tenant.timezone.slice(0, 64)
      if (typeof body.tenant.quietStart === 'number') patch.quietStart = body.tenant.quietStart
      if (typeof body.tenant.quietEnd === 'number') patch.quietEnd = body.tenant.quietEnd
      if (typeof body.tenant.undoMs === 'number') patch.undoMs = Math.min(60000, Math.max(0, body.tenant.undoMs))
      await db.update(tenants).set(patch).where(eq(tenants.id, who.user.tenantId))
    }
    const allowed = new Set(['sms_username', 'sms_password', 'sms_signing_key', 'sms_base_url', 'hermes_webhook_url', 'hermes_webhook_secret'])
    for (const [name, value] of Object.entries(body?.secrets ?? {})) {
      if (allowed.has(name) && typeof value === 'string' && value.trim()) await putSecret(db, who.user.tenantId, name, value.trim())
    }
    for (const row of body?.businesses ?? []) {
      await db.update(businesses).set({
        ...(typeof row.name === 'string' ? { name: row.name.slice(0, 80) } : {}),
        ...(typeof row.epithet === 'string' ? { epithet: row.epithet.slice(0, 80) } : {}),
        ...(typeof row.deityName === 'string' ? { deityName: row.deityName.slice(0, 40) } : {}),
        ...(typeof row.glyph === 'string' ? { glyph: row.glyph.slice(0, 4) } : {}),
        ...(typeof row.hue === 'number' ? { hue: row.hue } : {}),
        ...(row.config ? { config: row.config as typeof businesses.$inferInsert.config } : {}),
      }).where(and(eq(businesses.id, row.id), eq(businesses.tenantId, who.user.tenantId)))
    }
    await audit(db, { tenantId: who.user.tenantId, actorType: 'user', actorId: who.user.id, action: 'settings.update', entityType: 'tenant', entityId: who.user.tenantId, meta: null })
    return c.json({ ok: true })
  })

  app.post('/api/ui/keys', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    if (isDemoBuild()) return c.json({ ok: false, error: 'demo_readonly' }, 403)
    const body = await c.req.json().catch(() => null) as { label?: string; botId?: string; scopes?: string[] } | null
    const minted = mintApiKey()
    const keyId = id()
    const bot = body?.botId ? (await db.select().from(bots).where(and(eq(bots.id, body.botId), eq(bots.tenantId, who.user.tenantId))))[0] : null
    await db.insert(apiKeys).values({
      id: keyId, tenantId: who.user.tenantId, botId: bot?.id ?? null, label: body?.label?.slice(0, 60) || bot?.displayName || 'Key',
      prefix: minted.prefix, hash: minted.hash, scopes: body?.scopes ?? (bot?.coordinator ? ['coordinator'] : ['ingest']),
      businessIds: bot?.businessId ? [bot.businessId] : null,
    })
    return c.json({ ok: true, id: keyId, prefix: minted.prefix, token: minted.token })
  })

  app.post('/api/ui/keys/:id/revoke', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    if (isDemoBuild()) return c.json({ ok: false, error: 'demo_readonly' }, 403)
    await db.update(apiKeys).set({ revokedAt: new Date() }).where(and(eq(apiKeys.id, c.req.param('id')), eq(apiKeys.tenantId, who.user.tenantId)))
    return c.json({ ok: true })
  })

  app.post('/api/ui/gateway/test', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const phone = who.user.phoneE164
    if (!phone) return c.json({ ok: false, error: 'no_phone' }, 400)
    const gateway = await gatewayFor(db, who.user.tenantId)
    return c.json(await sendOperatorTest(db, gateway, who.user.tenantId, phone, new Date()))
  })

  app.post('/api/ui/gateway/webhooks', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const gateway = await gatewayFor(db, who.user.tenantId)
    const apiBase = (readRuntimeEnv('API_PUBLIC_URL') || readRuntimeEnv('APP_URL') || '').replace(/\/$/, '')
    if (!apiBase || !gateway.registerWebhooks) return c.json({ ok: false, error: 'gateway_not_configured' }, 400)
    const result = await gateway.registerWebhooks(`${apiBase}/api/v1/sms/webhook`)
    await audit(db, { tenantId: who.user.tenantId, actorType: 'user', actorId: who.user.id, action: 'sms.webhooks', entityType: 'tenant', entityId: who.user.tenantId, meta: { registered: result.registered.length } })
    return c.json({ ok: true, registered: result.registered })
  })

  app.get('/api/ui/gateway', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const gateway = await gatewayFor(db, who.user.tenantId)
    const health = await gateway.health()
    const mode = gateway instanceof MemoryGateway ? 'stub' : 'cloud'
    const lastSeen = health.lastSeen ? new Date(health.lastSeen) : null
    await db.insert(gatewayStatus).values({
      tenantId: who.user.tenantId, mode, serverStatus: health.server, deviceStatus: health.device,
      lastSeen, detail: health.detail, checkedAt: new Date(),
    }).onConflictDoUpdate({
      target: gatewayStatus.tenantId,
      set: { mode, serverStatus: health.server, deviceStatus: health.device, lastSeen, detail: health.detail, checkedAt: new Date() },
    })
    return c.json({ mode, ...health })
  })

  app.post('/api/ui/import', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    const body = await c.req.json().catch(() => null) as { dryRun?: boolean; payload?: ImportPayload } | null
    if (!body?.payload) return c.json({ error: 'bad_body' }, 400)
    const result = await importWorkspace(db, who.user.tenantId, body.payload, body.dryRun !== false)
    return c.json(result, 'error' in result ? 400 : 200)
  })

  app.post('/api/ui/push', async (c) => {
    const db = await getDb()
    const who = await actor(db, c)
    if (isResponse(who)) return who
    if (isDemoBuild()) return c.json({ ok: false, error: 'demo_readonly' }, 403)
    const body = await c.req.json().catch(() => null) as { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | null
    if (!body?.endpoint || !body.keys?.p256dh || !body.keys.auth) return c.json({ ok: false, error: 'bad_body' }, 400)
    await db.insert(pushSubscriptions).values({
      id: id(), tenantId: who.user.tenantId, userId: who.user.id, endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth,
    }).onConflictDoNothing()
    return c.json({ ok: true })
  })

  }
