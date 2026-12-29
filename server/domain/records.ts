import { and, eq, sql } from 'drizzle-orm'
import type { Db } from '../db.ts'
import { id } from '../lib.ts'
import { auditLog, decisions, idCounters, tenantSecrets } from '../schema.ts'
import { decryptSecret, encryptSecret } from '../lib.ts'
import type { Principal } from './access.ts'
import { canBusiness } from './access.ts'

const RANGES = {
  weekly: 4_000_000_001,
  social: 5_000_000_001,
  rvltn: 6_000_000_001,
  outreach: 7_000_000_001,
} as const

export type DecisionRange = keyof typeof RANGES

const META_BAN = /phone|email|password|secret|token|address|^note$|^body$|^text$|draft_text|body_text|reply/i

export async function audit(db: Db, entry: {
  tenantId: string
  actorType: string
  actorId?: string | null
  action: string
  entityType?: string | null
  entityId?: string | null
  meta?: Record<string, string | number | boolean | null> | null
}): Promise<void> {
  if (entry.meta) {
    for (const key of Object.keys(entry.meta)) {
      if (META_BAN.test(key)) throw new Error('audit metadata was rejected')
    }
  }
  await db.insert(auditLog).values({
    id: id(),
    tenantId: entry.tenantId,
    actorType: entry.actorType,
    actorId: entry.actorId ?? null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    meta: entry.meta ?? null,
  })
}

export async function putSecret(db: Db, tenantId: string, name: string, value: string): Promise<void> {
  const ciphertext = encryptSecret(value)
  const updatedAt = new Date()
  await db.insert(tenantSecrets).values({ tenantId, name, ciphertext, updatedAt }).onConflictDoUpdate({
    target: [tenantSecrets.tenantId, tenantSecrets.name],
    set: { ciphertext, updatedAt },
  })
}

export async function getSecret(db: Db, tenantId: string, name: string): Promise<string | null> {
  const rows = await db.select().from(tenantSecrets).where(and(eq(tenantSecrets.tenantId, tenantId), eq(tenantSecrets.name, name)))
  if (!rows[0]) return null
  return decryptSecret(rows[0].ciphertext)
}

export async function secretIsSet(db: Db, tenantId: string, name: string): Promise<boolean> {
  const rows = await db.select({ name: tenantSecrets.name }).from(tenantSecrets).where(and(eq(tenantSecrets.tenantId, tenantId), eq(tenantSecrets.name, name)))
  return rows.length > 0
}

export function assertSafePayload(payload: Record<string, unknown>): void {
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        const folded = key.toLowerCase()
        if (folded.includes('phone') || folded.includes('email') || folded.includes('secret') || folded.includes('password')) {
          throw new Error(`decision payload contained ${key}`)
        }
        walk(child)
      }
    }
  }
  walk(payload)
}

export async function nextDecisionId(db: Db, range: DecisionRange): Promise<number> {
  const rows = await db.insert(idCounters).values({ name: range, value: RANGES[range] }).onConflictDoUpdate({
    target: idCounters.name,
    set: { value: sql`${idCounters.value} + 1` },
  }).returning({ value: idCounters.value })
  return rows[0].value
}

export async function recordDecision(db: Db, input: {
  range: DecisionRange
  tenantId: string
  businessId: string | null
  botSlug: string | null
  kind: string
  entityType: string
  entityId: string
  payload: Record<string, unknown>
  testMode?: boolean
}): Promise<number> {
  assertSafePayload(input.payload)
  const decisionId = await nextDecisionId(db, input.range)
  const payload = { ...input.payload, decision_id: decisionId }
  assertSafePayload(payload)
  await db.insert(decisions).values({
    id: decisionId,
    tenantId: input.tenantId,
    businessId: input.businessId,
    botSlug: input.botSlug,
    kind: input.kind,
    entityType: input.entityType,
    entityId: input.entityId,
    payload,
    status: 'open',
    testMode: input.testMode ?? false,
  })
  return decisionId
}

const ACK = new Set(['done', 'failed', 'in_progress', 'skipped'])

export function normalizeAckStatus(status: string): { status: string; legacy: boolean } | null {
  if (status === 'applied') return { status: 'done', legacy: true }
  if (status === 'ignored') return { status: 'skipped', legacy: true }
  if (ACK.has(status)) return { status, legacy: false }
  return null
}

export async function ackDecision(db: Db, principal: Principal, decisionId: number, rawStatus: string, note: string | null, now: Date): Promise<{ result: 'ok' | 'duplicate' | 'missing' | 'forbidden' | 'bad_status'; legacy: boolean }> {
  const mapped = normalizeAckStatus(rawStatus)
  if (!mapped) return { result: 'bad_status', legacy: false }
  const rows = await db.select().from(decisions).where(and(eq(decisions.tenantId, principal.tenantId), eq(decisions.id, decisionId)))
  const row = rows[0]
  if (!row) return { result: 'missing', legacy: mapped.legacy }
  if (row.businessId && !canBusiness(principal, row.businessId)) return { result: 'forbidden', legacy: mapped.legacy }
  if (row.status === 'acked') return { result: 'duplicate', legacy: mapped.legacy }
  if (row.status !== 'open' && row.status !== 'legacy_pending') return { result: 'missing', legacy: mapped.legacy }
  await db.update(decisions).set({
    status: 'acked',
    ackedAt: now,
    ackStatus: mapped.status,
    ackNote: note,
  }).where(and(eq(decisions.id, decisionId), eq(decisions.tenantId, principal.tenantId)))
  return { result: 'ok', legacy: mapped.legacy }
}

export async function openDecisions(db: Db, principal: Principal, now: Date) {
  const rows = await db.select().from(decisions).where(and(eq(decisions.tenantId, principal.tenantId), eq(decisions.status, 'open'), eq(decisions.testMode, false)))
  const visible = rows.filter((row) => row.status === 'open' && (!row.businessId || canBusiness(principal, row.businessId)))
  const fresh = visible.filter((row) => !row.pickedUpAt)
  if (fresh.length) {
    for (const row of fresh) {
      await db.update(decisions).set({ pickedUpAt: now }).where(and(eq(decisions.id, row.id), eq(decisions.status, 'open')))
    }
  }
  return visible
}
