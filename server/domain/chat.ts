import { and, desc, eq } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { demoAutoreply, hmacHex, id, isDemoBuild } from '../lib.ts'
import { botMessages, bots } from '../schema.ts'
import { touchBot } from './access.ts'
import { getSecret } from './records.ts'

export async function postChat(db: Db, input: {
  tenantId: string
  userId: string
  to: string
  text: string
  clientMsgId: string
  fetchImpl?: typeof fetch
}, now = new Date()): Promise<{ ok: true; id: string; status: string; duplicate: boolean } | { ok: false; error: string }> {
  const trimmed = input.text.trim()
  if (!trimmed || trimmed.length > 1000) return { ok: false, error: 'bad_text' }
  const bot = (await db.select().from(bots).where(and(eq(bots.tenantId, input.tenantId), eq(bots.slug, input.to))))[0]
  if (!bot) return { ok: false, error: 'unknown_bot' }
  const existing = (await db.select().from(botMessages).where(and(eq(botMessages.tenantId, input.tenantId), eq(botMessages.clientMsgId, input.clientMsgId))))[0]
  if (existing) return { ok: true, id: existing.id, status: existing.status, duplicate: true }
  const messageId = id()
  await db.insert(botMessages).values({
    id: messageId, tenantId: input.tenantId, userId: input.userId, toBot: input.to, text: trimmed,
    status: 'queued', clientMsgId: input.clientMsgId, createdAt: now, updatedAt: now,
  })
  const url = await getSecret(db, input.tenantId, 'hermes_webhook_url')
  const secret = await getSecret(db, input.tenantId, 'hermes_webhook_secret')
  let webhookStatus = 'skipped'
  if (url && secret && !isDemoBuild()) {
    const body = JSON.stringify({ event: 'bot_message.created', id: messageId, to: input.to, created_at: now.toISOString() })
    const signature = `sha256=${hmacHex(secret, body)}`
    try {
      const response = await (input.fetchImpl ?? fetch)(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Talos-Signature': signature,
          'X-Hub-Signature-256': signature,
        },
        body,
        signal: AbortSignal.timeout(5000),
      })
      webhookStatus = response.ok ? 'ok' : 'error'
    } catch {
      webhookStatus = 'error'
    }
    await db.update(botMessages).set({ webhookStatus }).where(eq(botMessages.id, messageId))
  }
  if (demoAutoreply()) {
    await db.update(botMessages).set({
      status: 'done',
      reply: 'Received. I have it, and I will answer in the thread.',
      updatedAt: new Date(),
    }).where(eq(botMessages.id, messageId))
    await touchBot(db, input.tenantId, input.to, 'activity')
  }
  const stored = (await db.select().from(botMessages).where(eq(botMessages.id, messageId)))[0]
  return { ok: true, id: messageId, status: stored.status, duplicate: false }
}

export async function listChat(db: Db, tenantId: string, since?: string) {
  const rows = await db.select().from(botMessages).where(eq(botMessages.tenantId, tenantId)).orderBy(desc(botMessages.createdAt)).limit(80)
  const filtered = since ? rows.filter((row) => row.updatedAt.toISOString() > since) : rows
  return filtered.reverse().map((row) => ({
    id: row.id, to: row.toBot, text: row.text, status: row.status, reply: row.reply, note: row.note,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  }))
}
