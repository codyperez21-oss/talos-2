import { and, asc, eq, inArray } from 'drizzle-orm'
import type { Context } from 'hono'
import { Hono } from 'hono'
import type { Db } from '../db.ts'
import { sha256Hex } from '../lib.ts'
import type { Principal } from '../domain/access.ts'
import { hitLimit } from '../domain/auth.ts'
import { ingest } from '../domain/ingest.ts'
import { applySmsWebhook } from '../domain/sms.ts'
import { openDecisions } from '../domain/records.ts'
import { apiKeys, botMessages, bots, clients, leadEvents, leads, packages, practiceSessions, tenants } from '../schema.ts'
import { getSecret } from '../domain/records.ts'
import { parseAckBody } from '../domain/ingest-legacy.ts'
import { materializeClinicDecisions, presentOutreachDecision } from '../domain/legacy-outreach.ts'
import { recordNotesSubmitted } from '../domain/session-notes.ts'

async function principal(db: Db, c: Context): Promise<Principal | 'limited' | null> {
  const header = c.req.header('x-ingest-key') || c.req.header('authorization')?.replace(/^Bearer\s+/i, '') || ''
  if (!header.startsWith('talos_')) return null
  const limited = await hitLimit(db, `ingest:${sha256Hex(header).slice(0, 16)}`, 60, 60_000)
  if (!limited.ok) return 'limited'
  const row = (await db.select().from(apiKeys).where(eq(apiKeys.hash, sha256Hex(header))))[0]
  if (!row || row.revokedAt) return null
  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, row.id))
  const bot = row.botId ? (await db.select().from(bots).where(eq(bots.id, row.botId)))[0] : null
  return {
    keyId: row.id,
    tenantId: row.tenantId,
    botId: row.botId,
    botSlug: bot?.slug ?? null,
    scopes: row.scopes,
    businessIds: row.businessIds,
    coordinator: Boolean(bot?.coordinator) || row.scopes.includes('coordinator'),
  }
}

function mountBot(app: Hono, getDb: () => Promise<Db>, paths: { ingest: string; decisions: string; messages: string; clients: string }) {
  app.post(paths.ingest, async (c) => {
    const db = await getDb()
    const who = await principal(db, c)
    if (who === 'limited') return c.json({ error: 'rate_limited' }, 429)
    if (!who) return c.json({ error: 'unauthorized' }, 401)
    const body = await c.req.json().catch(() => null)
    const result = await ingest(db, who, body)
    if ('error' in result && !('accepted' in result)) return c.json({ error: result.error }, 400)
    return c.json(result)
  })

  app.get(paths.decisions, async (c) => {
    const db = await getDb()
    const who = await principal(db, c)
    if (who === 'limited') return c.json({ error: 'rate_limited' }, 429)
    if (!who) return c.json({ error: 'unauthorized' }, 401)
    const loaded = await openDecisions(db, who, new Date())
    await materializeClinicDecisions(db, who, loaded)
    const rows = await openDecisions(db, who, new Date())
    const leadIds = rows.filter((row) => row.entityType === 'lead' && row.entityId).map((row) => row.entityId as string)
    const leadRows = leadIds.length ? await db.select().from(leads).where(inArray(leads.id, leadIds)) : []
    const leadById = new Map(leadRows.map((row) => [row.id, row]))
    const draftKeys = rows.map((row) => typeof row.payload.draft_event_id === 'string' ? row.payload.draft_event_id : '').filter(Boolean)
    const draftRows = draftKeys.length ? await db.select().from(leadEvents).where(inArray(leadEvents.id, draftKeys)) : []
    const draftById = new Map(draftRows.map((row) => [row.id, row]))
    const item = (row: (typeof rows)[number]) => {
      const lead = row.entityType === 'lead' && row.entityId ? leadById.get(row.entityId) : undefined
      const draft = typeof row.payload.draft_event_id === 'string' ? draftById.get(row.payload.draft_event_id) : undefined
      return {
        ...row.payload,
        decision_id: row.id,
        kind: row.kind,
        decision: row.kind,
        external_id: lead?.externalId ?? row.payload.external_id ?? null,
        lead_external_id: lead?.externalId ?? row.payload.lead_external_id ?? null,
        draft_text: draft?.draftText ?? row.payload.draft_text ?? null,
        status: row.status,
      }
    }
    const outreachKinds = new Set(['send_followup', 'approve_outreach', 'hold', 'skip', 'mark_won', 'mark_lost', 'lead_decision', 'outreach_batch'])
    const presented: Record<string, unknown>[] = []
    for (const row of rows) {
      if (outreachKinds.has(row.kind) || row.id >= 7_000_000_001) {
        const outreachItem = await presentOutreachDecision(db, row)
        if (outreachItem) presented.push(outreachItem)
        continue
      }
      presented.push(item(row))
    }
    const weekly = presented.filter((row) => row.kind === 'weekly_decision' || (Number(row.decision_id) >= 4_000_000_001 && Number(row.decision_id) < 5_000_000_001))
    const social = presented.filter((row) => row.kind === 'social_decision' || (Number(row.decision_id) >= 5_000_000_001 && Number(row.decision_id) < 6_000_000_001))
    const rvltn = presented.filter((row) => String(row.kind).startsWith('approve_rvltn_') || row.kind === 'rvltn_text_result' || row.kind === 'rvltn_session_changed' || (Number(row.decision_id) >= 6_000_000_001 && Number(row.decision_id) < 7_000_000_001))
    const outreach = presented.filter((row) => outreachKinds.has(String(row.kind)) || Number(row.decision_id) >= 7_000_000_001)
    return c.json({
      weekly_decisions: weekly,
      weekly_action_decisions: weekly,
      social_decisions: social,
      rvltn_decisions: rvltn,
      outreach_decisions: outreach,
      decisions: presented,
    })
  })

  app.get(paths.messages, async (c) => {
    const db = await getDb()
    const who = await principal(db, c)
    if (who === 'limited') return c.json({ error: 'rate_limited' }, 429)
    if (!who) return c.json({ error: 'unauthorized' }, 401)
    const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') ?? 50) || 50))
    const to = c.req.query('to')
    const rows = await db.select().from(botMessages).where(and(eq(botMessages.tenantId, who.tenantId), eq(botMessages.status, 'queued'))).orderBy(asc(botMessages.createdAt))
    const visible = rows.filter((row) => {
      if (to && row.toBot !== to) return false
      if (who.coordinator) return true
      return who.botSlug != null && row.toBot === who.botSlug
    }).slice(0, limit)
    return c.json({
      messages: visible.map((row) => ({
        id: row.id, public_id: row.id, to: row.toBot, to_bot: row.toBot, text: row.text, body: row.text, status: row.status, client_msg_id: row.clientMsgId, created_at: row.createdAt.toISOString(),
      })),
    })
  })

  app.get(paths.clients, async (c) => {
    const db = await getDb()
    const who = await principal(db, c)
    if (who === 'limited') return c.json({ error: 'rate_limited' }, 429)
    if (!who) return c.json({ error: 'unauthorized' }, 401)
    const status = c.req.query('status')
    if (status && !['active', 'repeat', 'inactive'].includes(status)) return c.json({ error: 'bad_status' }, 400)
    const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') ?? 200) || 200))
    const businessIds = who.coordinator ? null : who.businessIds
    const all = await db.select().from(clients).where(eq(clients.tenantId, who.tenantId))
    const practiceOnly = all.filter((row) => businessIds == null ? who.coordinator : businessIds.includes(row.businessId))
    const packs = practiceOnly.length ? await db.select().from(packages).where(inArray(packages.clientId, practiceOnly.map((row) => row.id))) : []
    const sessions = practiceOnly.length ? await db.select().from(practiceSessions).where(inArray(practiceSessions.clientId, practiceOnly.map((row) => row.id))) : []
    const classified = practiceOnly.map((row) => {
      const activePack = packs.some((pack) => pack.clientId === row.id && pack.renewalStatus === 'active')
      const completed = sessions.some((session) => session.clientId === row.id && session.status === 'completed')
      const feed = row.status !== 'active' || (!activePack && !completed) ? 'inactive' : activePack ? 'active' : 'repeat'
      return { id: row.id, name: row.name, phone: row.phone, status: feed }
    }).filter((row) => !status || row.status === status).sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit)
    return c.json({ clients: classified })
  })
}

export function registerBotRoutes(app: Hono, getDb: () => Promise<Db>): void {
  mountBot(app, getDb, { ingest: '/api/v1/ingest', decisions: '/api/v1/decisions', messages: '/api/v1/bot-messages', clients: '/api/v1/clients' })
  mountBot(app, getDb, { ingest: '/api/v1/grok-ingest', decisions: '/api/v1/grok-decisions', messages: '/api/v1/grok-bot-messages', clients: '/api/v1/grok-rvltn-clients' })

  app.post('/api/v1/grok-ack', async (c) => {
    const db = await getDb()
    const who = await principal(db, c)
    if (who === 'limited') return c.json({ error: 'rate_limited' }, 429)
    if (!who) return c.json({ error: 'unauthorized' }, 401)
    const body = await c.req.json().catch(() => null)
    const parsed = parseAckBody(body)
    if ('error' in parsed) return c.json({ error: parsed.error }, 400)
    const result = await ingest(db, who, { request_id: parsed.requestId ?? undefined, events: parsed.events })
    if ('error' in result && !('accepted' in result)) return c.json({ error: result.error }, 400)
    return c.json(result)
  })

  app.post('/api/v1/sessions/:id/notes-submitted', async (c) => {
    const db = await getDb()
    const who = await principal(db, c)
    if (who === 'limited') return c.json({ error: 'rate_limited' }, 429)
    if (!who) return c.json({ error: 'unauthorized' }, 401)
    if (!who.coordinator) return c.json({ error: 'forbidden' }, 403)
    const body = await c.req.json().catch(() => null) as { focus_tag?: unknown } | null
    const result = await recordNotesSubmitted(db, who.tenantId, c.req.param('id'), body?.focus_tag ?? null)
    return c.json(result, result.ok ? 200 : result.error === 'not_found' ? 404 : 400)
  })

  app.post('/api/v1/sms/webhook', async (c) => {
    const db = await getDb()
    const raw = await c.req.text()
    const signature = c.req.header('x-signature') ?? null
    const timestamp = c.req.header('x-timestamp') ?? null
    const rows = await db.select().from(tenants)
    for (const tenant of rows) {
      const key = await getSecret(db, tenant.id, 'sms_signing_key')
      if (!key) continue
      const result = await applySmsWebhook(db, tenant.id, raw, signature, timestamp, key, new Date())
      if (result.ok) return c.json({ ok: true })
      if (result.error !== 'bad_signature' && result.error !== 'unsigned' && result.error !== 'stale_signature') return c.json({ ok: false, error: result.error }, 400)
    }
    return c.json({ ok: false, error: 'unauthorized' }, 401)
  })
}
