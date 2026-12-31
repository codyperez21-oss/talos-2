import { readFileSync } from 'node:fs'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { importWorkspace } from '../server/domain/import-data'
import { createApp } from '../server/http/app'
import { startMagicLink } from '../server/domain/auth'
import { businesses, clientNotes, clients, clinics, documents, packages, practiceSessions } from '../server/schema'
import { id } from '../server/lib'
import { makeWorld } from './helpers'

const sample = {
  businessSlug: 'practice',
  clients: [{ id: 'c-1', name: 'Ada Client', phone: '5555550199', billing_mode: 'package', client_type: 'recovery', notes: 'Prefers mornings' }],
  client_notes: [{ id: 'n-1', client_id: 'c-1', body: 'Gate code is with the front desk' }],
  packages: [{ id: 'p-1', client_id: 'c-1', session_type: 'recovery', sessions_purchased: 8, price_cents: 40000, purchased_on: '2026-12-01', renewal_status: 'active', notes: 'Winter' }],
  practice_sessions: [{ id: 's-1', client_id: 'c-1', package_id: 'p-1', starts_at: '2026-12-02T15:00:00.000Z', status: 'no_show', note: 'Weather', travel_fee_cents: 1500 }],
  payments: [{ id: 'pay-1', client_id: 'c-1', package_id: 'p-1', amount_cents: 40000, paid_cents: 40000, method: 'card', date: '2026-12-01' }],
  documents: [{ id: 'd-1', client_id: 'c-1', file_name: 'eval.pdf', mime: 'application/pdf', bucket: 'client-evaluations', content_base64: btoa('hello') }],
  clinics: [{ id: 'cl-1', name: 'Harbor Desk' }],
  clinic_touchpoints: [{ id: 't-1', clinic_id: 'cl-1', date: '2026-12-03', notes: 'Intro' }],
  leads: [{ id: 'lead-1', name: 'North Clinic', email: 'front@north.example' }],
  lead_events: [{ id: 'ev-1', lead_id: 'lead-1', event_type: 'note', summary: 'Called' }],
  blocked_addresses: [{ email: 'stop@north.example', reason: 'asked' }],
  nido_items: [{ id: 'ni-1', text: 'Form the entity', category: 'Legal' }],
  nido_log: [{ id: 'nl-1', date: '2026-12-04', notes: 'Counsel call', contact: 'Counsel' }],
  watch_items: [{ id: 'w-1', watch: 'recovery', title: 'New study', summary: 'Short' }],
  watch_briefs: [{ watch: 'recovery', week_of: '2026-12-01', brief_text: 'Quiet week' }],
  weekly_reports: [{ bot_slug: 'hermes', week_of: '2026-12-01', title: 'Week', summary: 'Steady', metrics: { Sessions: 3 } }],
}

describe('practice desk', () => {
  it('ships one practice desk migration for the app and for Supabase', () => {
    const app = readFileSync('server/migrations/0004_practice_desk.sql', 'utf8')
    const remote = readFileSync('supabase/migrations/20261221230006_practice_desk.sql', 'utf8')
    expect(app).toBe(remote)
    expect(app).toContain('client-evaluations')
    expect(app).toContain('philosophy')
    expect(app).toContain("''nido''")
    expect(app).toContain('travel_fee_cents')
  })

  it('imports a Talos 1 workspace twice without duplicating rows', async () => {
    const world = await makeWorld()
    try {
      const ventureId = id()
      await world.db.insert(businesses).values({
        id: ventureId, tenantId: world.tenantId, slug: 'nido', name: 'Nido', kind: 'venture', deityName: 'Nido', glyph: 'N', hue: 20, sortOrder: 5,
      })
      const first = await importWorkspace(world.db, world.tenantId, sample, false)
      const second = await importWorkspace(world.db, world.tenantId, sample, false)
      expect(first).toMatchObject({ clients: 1, sessions: 1, packages: 1, clinics: 1, notes: 2, documents: 1, nidoItems: 1, weeklyReports: 1 })
      expect(second).toMatchObject({ clients: 1, sessions: 1, clinics: 1, notes: 1, documents: 1 })
      const imported = await world.db.select().from(clients).where(and(eq(clients.tenantId, world.tenantId), eq(clients.externalId, 'c-1')))
      expect(imported).toHaveLength(1)
      expect(imported[0].businessId).toBe(world.practiceId)
      expect(imported[0].billingMode).toBe('package')
      const clinic = await world.db.select().from(clinics).where(eq(clinics.externalId, 'cl-1'))
      expect(clinic).toHaveLength(1)
      expect(clinic[0].businessId).toBe(world.outreachId)
      expect(await world.db.select().from(clientNotes).where(eq(clientNotes.clientId, imported[0].id))).toHaveLength(2)
      expect(await world.db.select().from(documents).where(eq(documents.externalId, 'd-1'))).toHaveLength(1)
      const session = (await world.db.select().from(practiceSessions).where(eq(practiceSessions.externalId, 's-1')))[0]
      expect(session.status).toBe('no_show')
      expect(session.travelFeeCents).toBe(1500)
      const pack = (await world.db.select().from(packages).where(eq(packages.externalId, 'p-1')))[0]
      expect(pack.notes).toBe('Winter')
      expect(pack.businessId).toBe(world.practiceId)
    } finally {
      await world.close()
    }
  })

  it('creates a client, session, document, and approval draft from the desk', async () => {
    const world = await makeWorld()
    try {
      const app = createApp(async () => world.db)
      const started = await startMagicLink(world.db, 'ada@example.com')
      const headers = { 'content-type': 'application/json', 'x-talos-request': '1', 'x-talos-device': 'deskdevice01' }
      const consume = await app.request('/api/auth/magic/consume', { method: 'POST', headers, body: JSON.stringify({ token: started!.token }) })
      const cookie = (consume.headers.get('set-cookie') ?? '').split(';')[0]
      const authed = { ...headers, cookie }
      const created = await app.request('/api/ui/clients', { method: 'POST', headers: authed, body: JSON.stringify({ name: 'New Person', phone: '5555550188', billingMode: 'package', clientType: 'training', note: 'Starts in January' }) })
      expect(created.status).toBe(200)
      const clientId = ((await created.json()) as { id: string }).id
      const packed = await app.request('/api/ui/packages', { method: 'POST', headers: authed, body: JSON.stringify({ clientId, name: 'Winter', sessionType: 'training', sessionsPurchased: 4, priceCents: 20000, purchasedOn: '2026-12-01' }) })
      expect(packed.status).toBe(200)
      const logged = await app.request('/api/ui/sessions', { method: 'POST', headers: authed, body: JSON.stringify({ clientId, startsAt: '2026-12-21T15:00:00.000Z', status: 'completed', location: 'Studio', note: 'Easy hour' }) })
      expect(logged.status).toBe(200)
      const sessionId = ((await logged.json()) as { id: string }).id
      const detail = await app.request(`/api/ui/clients/${clientId}`, { headers: authed })
      const body = await detail.json() as { notes: { body: string }[]; packages: { sessionsUsed: number }[]; sessions: { status: string }[] }
      expect(body.notes[0].body).toBe('Starts in January')
      expect(body.packages[0].sessionsUsed).toBe(1)
      expect(body.sessions[0].status).toBe('completed')
      const changed = await app.request(`/api/ui/sessions/${sessionId}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ status: 'no_show', note: 'Did not arrive' }) })
      expect(changed.status).toBe(200)
      const after = await (await app.request(`/api/ui/clients/${clientId}`, { headers: authed })).json() as { packages: { sessionsUsed: number }[]; sessions: { status: string }[] }
      expect(after.sessions[0].status).toBe('no_show')
      expect(after.packages[0].sessionsUsed).toBe(0)
      const pdf = btoa('%PDF-1.1')
      const uploaded = await app.request('/api/ui/documents', { method: 'POST', headers: authed, body: JSON.stringify({ bucket: 'client-evaluations', ownerId: clientId, fileName: 'eval.pdf', mime: 'application/pdf', contentBase64: pdf }) })
      expect(uploaded.status).toBe(200)
      const documentId = ((await uploaded.json()) as { id: string }).id
      const file = await app.request(`/api/ui/documents/${documentId}/file`, { headers: authed })
      expect(((await file.json()) as { contentBase64: string }).contentBase64).toBe(pdf)
      expect((await app.request(`/api/ui/documents/${documentId}`, { method: 'DELETE', headers: authed })).status).toBe(200)
      const philosophy = await app.request('/api/ui/documents', { method: 'POST', headers: authed, body: JSON.stringify({ bucket: 'philosophy', category: 'training', fileName: 'training.txt', mime: 'text/plain', contentBase64: btoa('Train with intent') }) })
      expect(philosophy.status).toBe(200)
      const listed = await (await app.request('/api/ui/documents?bucket=philosophy&category=training', { headers: authed })).json() as { documents: { fileName: string }[] }
      expect(listed.documents.map((row) => row.fileName)).toContain('training.txt')
      const draft = await app.request(`/api/ui/clients/${clientId}/draft`, { method: 'POST', headers: authed, body: JSON.stringify({ text: 'See you Thursday.' }) })
      expect(draft.status).toBe(200)
      const queue = await (await app.request('/api/ui/approvals', { headers: authed })).json() as { cards: { detail: { draftText?: string } }[] }
      expect(queue.cards.some((card) => card.detail.draftText === 'See you Thursday.')).toBe(true)
      const week = await (await app.request('/api/ui/calendar?from=2026-12-20T00:00:00.000Z&to=2026-12-28T00:00:00.000Z', { headers: authed })).json() as { sessions: { id: string; note: string | null }[] }
      expect(week.sessions.find((row) => row.id === sessionId)?.note ?? null).toBeNull()
      const stored = (await world.db.select().from(practiceSessions).where(eq(practiceSessions.id, sessionId)))[0]
      expect(stored?.nonclinicalNote ?? null).toBeNull()
    } finally {
      await world.close()
    }
  })
})
