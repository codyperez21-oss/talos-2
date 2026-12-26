import { readFileSync } from 'node:fs'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '../server/http/app'
import { reopenLead } from '../server/domain/ingest-outreach'
import { importPathCsv } from '../server/domain/path-import'
import { blockedAddresses, clinics, commissionOrderItems, commissionOrders, leadEvents, leads, outreachBatches, outreachDrafts } from '../server/schema'
import { id, sha256Hex } from '../server/lib'
import { makeWorld } from './helpers'

async function login(app: ReturnType<typeof createApp>) {
  process.env.DEV_LOGIN = '1'
  const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'devicedemo1' }
  const response = await app.request('/api/auth/dev', { method: 'POST', headers, body: JSON.stringify({ email: 'ada@example.com' }) })
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0]
  return { cookie, headers: { ...headers, cookie } }
}

describe('outreach and clinic desk', () => {
  it('ships one outreach clinics migration for the app and for Supabase', () => {
    const app = readFileSync('server/migrations/0005_outreach_clinics.sql', 'utf8')
    const remote = readFileSync('supabase/migrations/20261225230007_outreach_clinics.sql', 'utf8')
    expect(app).toBe(remote)
    expect(app).toContain('next_follow_up')
  })

  it('records a lead decision, reopens a bounce, and unblocks an address', async () => {
    const world = await makeWorld()
    try {
      const leadId = id()
      await world.db.insert(leads).values({
        id: leadId, tenantId: world.tenantId, businessId: world.outreachId, externalId: 'bounce-1',
        practiceName: 'Riverbend', status: 'bounced', publicEmail: 'old@riverbend.example', needsDecision: true,
      })
      const app = createApp(async () => world.db)
      const session = await login(app)
      const won = await app.request(`/api/ui/leads/${leadId}/action`, {
        method: 'POST', headers: session.headers, body: JSON.stringify({ action: 'won', note: 'Signed' }),
      })
      expect(won.status).toBe(200)
      const after = (await world.db.select().from(leads).where(eq(leads.id, leadId)))[0]
      expect(after?.status).toBe('won')
      expect(after?.needsDecision).toBe(false)
      const events = await world.db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId))
      expect(events.some((event) => event.eventType === 'decision' && event.summary === 'mark_won')).toBe(true)

      await world.db.update(leads).set({ status: 'bounced', publicEmail: 'old@riverbend.example' }).where(eq(leads.id, leadId))
      const reopened = await reopenLead(world.db, world.tenantId, leadId, 'new@riverbend.example', 'Listed on the contact page', 'https://riverbend.example/contact', 'operator', new Date())
      expect(reopened.ok).toBe(true)
      const blocked = await world.db.select().from(blockedAddresses).where(and(eq(blockedAddresses.tenantId, world.tenantId), eq(blockedAddresses.email, 'old@riverbend.example')))
      expect(blocked).toHaveLength(1)
      const removed = await app.request(`/api/ui/blocked/${blocked[0]!.id}`, { method: 'DELETE', headers: session.headers })
      expect(removed.status).toBe(200)
      expect(await world.db.select().from(blockedAddresses).where(eq(blockedAddresses.id, blocked[0]!.id))).toHaveLength(0)
    } finally {
      delete process.env.DEV_LOGIN
      await world.close()
    }
  })

  it('approves one draft and can send another back for redraft', async () => {
    const world = await makeWorld()
    try {
      const leadId = id()
      const batchId = id()
      const draftId = id()
      const text = 'A short note about a Thursday call.'
      await world.db.insert(leads).values({ id: leadId, tenantId: world.tenantId, businessId: world.outreachId, externalId: 'draft-1', practiceName: 'Elm', status: 'replied' })
      await world.db.insert(outreachBatches).values({ id: batchId, tenantId: world.tenantId, businessId: world.outreachId, batchKey: 'batch-1', label: 'Tuesday', status: 'pending' })
      await world.db.insert(outreachDrafts).values({ id: draftId, batchId, tenantId: world.tenantId, leadId, draftKey: 'd1', subject: 'Hello', draftText: text, draftHash: sha256Hex(text), status: 'pending' })
      const app = createApp(async () => world.db)
      const session = await login(app)
      const approved = await app.request(`/api/ui/leads/${leadId}/action`, {
        method: 'POST', headers: session.headers, body: JSON.stringify({ action: 'approve', draftId, seen: sha256Hex(text) }),
      })
      expect(approved.status).toBe(200)
      expect((await world.db.select().from(outreachDrafts).where(eq(outreachDrafts.id, draftId)))[0]?.status).toBe('approved')

      const other = id()
      const otherDraft = id()
      await world.db.insert(leads).values({ id: other, tenantId: world.tenantId, businessId: world.outreachId, externalId: 'draft-2', practiceName: 'North', status: 'cold' })
      await world.db.insert(outreachDrafts).values({ id: otherDraft, batchId, tenantId: world.tenantId, leadId: other, draftKey: 'd2', subject: 'Follow', draftText: text, draftHash: sha256Hex(text), status: 'pending' })
      const redraft = await app.request(`/api/ui/outreach/drafts/${otherDraft}/redraft`, {
        method: 'POST', headers: session.headers, body: JSON.stringify({ note: 'Shorter opening' }),
      })
      expect(redraft.status).toBe(200)
      expect((await world.db.select().from(outreachDrafts).where(eq(outreachDrafts.id, otherDraft)))[0]?.failureReason).toContain('REDRAFT:')
      const removed = await app.request(`/api/ui/outreach/drafts/${otherDraft}/remove`, { method: 'POST', headers: session.headers })
      expect(removed.status).toBe(200)
      expect((await world.db.select().from(outreachDrafts).where(eq(outreachDrafts.id, otherDraft)))[0]?.status).toBe('skipped')
    } finally {
      delete process.env.DEV_LOGIN
      await world.close()
    }
  })

  it('edits a clinic, logs a touchpoint, and imports a Path CSV twice without duplicates', async () => {
    const world = await makeWorld()
    try {
      const clinicId = id()
      await world.db.insert(clinics).values({ id: clinicId, tenantId: world.tenantId, businessId: world.outreachId, name: 'Lumen Physical', status: 'active', cadenceDays: 14 })
      const app = createApp(async () => world.db)
      const session = await login(app)
      const edited = await app.request(`/api/ui/clinics/${clinicId}`, {
        method: 'PATCH', headers: session.headers,
        body: JSON.stringify({ name: 'Lumen Physical', contactName: 'Front desk', phone: '9125550100', email: 'desk@lumen.example', address: 'Savannah', scopeOfPractice: 'Recovery referrals', cadenceDays: 10, status: 'active', relationshipSummary: 'Steady referrals.' }),
      })
      expect(edited.status).toBe(200)
      const detail = await edited.json() as { clinic: { contactName: string; cadenceDays: number; scopeOfPractice: string } }
      expect(detail.clinic.contactName).toBe('Front desk')
      expect(detail.clinic.cadenceDays).toBe(10)
      expect(detail.clinic.scopeOfPractice).toBe('Recovery referrals')

      const touched = await app.request(`/api/ui/clinics/${clinicId}/touch`, {
        method: 'POST', headers: session.headers,
        body: JSON.stringify({ kind: 'call', happenedOn: '2026-12-20', summary: 'Asked about Thursday.', nextFollowUp: '2026-12-28' }),
      })
      expect(touched.status).toBe(200)
      const again = await app.request(`/api/ui/clinics/${clinicId}`, { headers: { cookie: session.cookie, 'x-talos-request': '1' } })
      const body = await again.json() as { touchpoints: { kind: string; summary: string; nextFollowUp: string }[] }
      expect(body.touchpoints[0]?.kind).toBe('call')
      expect(body.touchpoints[0]?.nextFollowUp).toBe('2026-12-28')

      const csv = [
        'Order Number,Customer,Order Date,Commission Status,Order Total,Earned,Product,SKU,Qty,Line Total',
        'PATH-9,Lumen Physical,2026-12-18,pending,120.00,18.00,Recovery kit,RK-1,2,120.00',
      ].join('\n')
      const first = await importPathCsv(world.db, world.tenantId, world.outreachId, csv)
      const second = await importPathCsv(world.db, world.tenantId, world.outreachId, csv)
      expect(first.ok && second.ok).toBe(true)
      const orders = await world.db.select().from(commissionOrders).where(eq(commissionOrders.orderNumber, 'PATH-9'))
      const items = await world.db.select().from(commissionOrderItems).where(eq(commissionOrderItems.orderId, orders[0]!.id))
      expect(orders).toHaveLength(1)
      expect(orders[0]?.orderTotalCents).toBe(12000)
      expect(orders[0]?.clinicId).toBe(clinicId)
      expect(items).toHaveLength(1)
      expect(items[0]?.unitPriceCents).toBe(6000)
    } finally {
      delete process.env.DEV_LOGIN
      await world.close()
    }
  })
})
